/* Telegram claim parsing. No DOM or app state in here, so it can be tested on its own.
   Input: messages from a Telegram Desktop export (JSON or HTML) or pasted "[time] name: text" history.
   Output: sale posts, the buyers who claimed each one in order, and ranked inventory matches. */
(function (root) {
  'use strict';

  /* ---------- Small helpers ---------- */
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  function flattenText(v) {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(flattenText).join('');
    if (v && typeof v === 'object') return flattenText(v.text ?? v.value ?? '');
    return '';
  }
  const idOf = v => {
    const m = String(v ?? '').match(/(\d+)$/);
    return m ? m[1] : String(v ?? '').trim();
  };

  /* ---------- Readers: turn exports into one ordered message list ---------- */
  // A reply with no words (a sticker, a photo of a payment, a voice note) is still a reply under your post, so it gets a label
  const mediaLabel = m => {
    const t = m.media_type;
    if (t === 'sticker') return `[sticker${m.sticker_emoji ? ' ' + m.sticker_emoji : ''}]`;
    if (t === 'voice_message') return '[voice message]';
    if (t === 'video_message') return '[video message]';
    if (t === 'video_file') return '[video]';
    if (t === 'audio_file') return '[audio]';
    if (t === 'animation') return '[gif]';
    if (m.photo) return '[photo]';
    if (m.file) return '[file]';
    return '';
  };

  function fromJson(payload) {
    const list = Array.isArray(payload && payload.messages) ? payload.messages
      : Array.isArray(payload && payload.chats && payload.chats.list)
        ? payload.chats.list.flatMap(c => (Array.isArray(c.messages) ? c.messages : [])) : [];
    return list
      .filter(m => m && (!m.type || m.type === 'message'))
      .map((m, i) => {
        const rt = m.reply_to_message || m.reply_to || {};
        const replyTo = idOf(m.reply_to_message_id ?? rt.message_id ?? rt.id ?? '');
        const words = flattenText(m.text || m.caption || '').trim();
        return {
          chat: String((payload && payload.id) ?? ''),
          id: idOf(m.id ?? m.message_id) || `j${i}`,
          replyTo,
          replyPreview: flattenText(rt.text || rt.caption || ''),
          date: String(m.date || ''),
          sender: String(m.from || m.actor || m.author || m.from_id || 'Unknown').trim(),
          text: words || (replyTo ? mediaLabel(m) : ''),
          photo: typeof m.photo === 'string' ? m.photo : '', // "photos/photo_12@....jpg" inside the export folder
          source: 'json',
        };
      })
      .filter(m => m.text);
  }

  function fromHtml(html) {
    if (typeof DOMParser === 'undefined') return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const textOf = n => {
      if (!n) return '';
      const c = n.cloneNode(true);
      c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
      return String(c.textContent || '').replace(/ /g, ' ').trim();
    };
    const out = [];
    let lastSender = '';
    doc.querySelectorAll('.message.default').forEach((node, i) => {
      const fromNode = node.querySelector('.from_name');
      const sender = textOf(fromNode) || lastSender || 'Unknown';
      if (fromNode) lastSender = sender;
      const reply = node.querySelector('.reply_to');
      let text = textOf(node.querySelector('.text'));
      if (!text) {
        const mw = reply && node.querySelector('.media_wrap');
        if (!mw) return;
        const label = mw.querySelector('.photo_wrap') ? 'photo' : [textOf(mw.querySelector('.title')), textOf(mw.querySelector('.status'))].filter(Boolean).join(' ').toLowerCase() || 'media';
        text = `[${label}]`;
      }
      const link = reply && reply.querySelector('a[href*="go_to_message"]');
      const href = (link && (link.getAttribute('href') || '')) || '';
      const onclick = (link && (link.getAttribute('onclick') || '')) || '';
      let preview = '';
      if (reply) {
        const c = reply.cloneNode(true);
        c.querySelectorAll('.from_name,.details,.date').forEach(x => x.remove());
        preview = textOf(c.querySelector('.text') || c);
      }
      const dateNode = node.querySelector('.date.details');
      out.push({
        id: idOf(node.id) || `h${i}`,
        replyTo: idOf((href.match(/go_to_message(\d+)/) || onclick.match(/GoToMessage\((\d+)\)/) || [])[1] || ''),
        replyPreview: preview,
        date: (dateNode && dateNode.getAttribute('title')) || textOf(dateNode),
        sender, text, source: 'html',
        photo: ((node.querySelector('a.photo_wrap') || {}).getAttribute && node.querySelector('a.photo_wrap').getAttribute('href')) || '',
      });
    });
    return out;
  }

  // "[2026-11-19 20:01] Jia Xuan: mine" with continuation lines
  function fromText(raw) {
    const header = /^\[([^\]]+)\]\s+(.+?):\s?(.*)$/;
    const out = [];
    let cur = null;
    String(raw || '').replace(/\r/g, '').split('\n').forEach(line => {
      const h = line.match(header);
      if (h) {
        if (cur) out.push(cur);
        cur = { date: h[1].trim(), sender: h[2].trim(), lines: [h[3] || ''] };
      } else if (cur) cur.lines.push(line);
    });
    if (cur) out.push(cur);
    return out.map((m, i) => ({
      id: `t${i + 1}`, replyTo: '', replyPreview: '', date: m.date, sender: m.sender,
      text: m.lines.join('\n').trim(), source: 'text',
    })).filter(m => m.text);
  }

  /* ---------- Sale posts ---------- */
  const KEYWORD_RES = [
    /(?:comment|type|say|reply(?:\s+with)?)\s+["“”'‘’«]([^"“”'‘’»\n]{1,40})["“”'‘’»]\s+(?:to|if you want to|and)\s+claim/i,
    /(?:comment|type|say)\s+([A-Za-z0-9]{2,20})\s+to\s+claim/i,
  ];
  const QTY_RES = [
    /\b(?:qty|quantity)\s*[:=|\-]?\s*(\d+)/i,
    /\bstock\s*[:=\-]?\s*(\d+)/i,
    /\b(\d+)\s*(?:x|pcs?|pieces?|available|left)\b/i,
    /\bx\s*(\d+)\b/i,
  ];
  const PRICE_RES = [/\bS\s*\$\s*([\d,]+(?:\.\d{1,2})?)/i, /\$\s*([\d,]+(?:\.\d{1,2})?)/, /\bSGD\s*([\d,]+(?:\.\d{1,2})?)/i];

  // Auction posts from the scanner: "SB: $2.00" is the starting bid, and the bot keeps "Current bid: $3.50 (Name)" on the
  // post as buyers comment. A comment that is only a number ("3", "$3.50", "bid 3") is a bid.
  const SB_RE = /^[ \t]*SB[ \t]*:[ \t]*(?:S?\$)?[ \t]*(\d+(?:\.\d{1,2})?)[ \t]*$/im;
  const CURRENT_RE = /^[ \t]*Current bid[ \t]*:[ \t]*(?:S?\$)?[ \t]*(\d+(?:\.\d{1,2})?)[ \t]*\((.+)\)[ \t]*$/im;
  // "SB" on its own bids the starting bid.
  const bidOf = (text, sb = 0) => {
    if (/^\s*(?:bid(?:ding)?\s*:?\s*)?(?:SB|starting\s+bid)\s*(?:pls|please)?\s*[!.]*\s*$/i.test(String(text || ''))) return sb;
    const m = /^\s*(?:bid(?:ding)?\s*:?\s*)?(?:S\s*\$|\$|SGD)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\$|SGD|dollars?)?\s*(?:pls|please)?\s*[!.]*\s*$/i.exec(String(text || ''));
    return m ? Number(m[1]) : null;
  };

  function parsePost(m) {
    const text = m.text;
    let keyword = null;
    for (const re of KEYWORD_RES) { const k = text.match(re); if (k) { keyword = k[1].trim(); break; } }
    const sb = keyword ? null : text.match(SB_RE);
    if (!keyword && !sb) return null;
    let qty = null;
    for (const re of QTY_RES) { const q = text.match(re); if (q && +q[1] >= 1) { qty = +q[1]; break; } }
    let price = 0;
    for (const re of PRICE_RES) { const p = text.match(re); if (p) { price = parseFloat(p[1].replace(/,/g, '')); break; } }
    if (sb) price = parseFloat(sb[1]);
    const top = sb ? text.match(CURRENT_RE) : null;
    const first = text.split('\n').map(l => l.trim()).find(Boolean) || 'Sale post';
    const title = first.replace(/\s*[|·•]\s*(?:qty|quantity|stock)\b.*$/i, '').replace(/\s*[|·•]\s*(?:S\s*)?\$.*$/i, '').trim() || first;
    return {
      ...(sb ? { auction: true, topBid: top ? { amount: parseFloat(top[1]), buyer: top[2].trim() } : null } : {}),
      id: m.id, chat: m.chat || '', order: m.order, title, qty: qty || 1, qtyAssumed: !qty, price, keyword: keyword || '', photo: m.photo || '',
      postedAt: m.date, sender: m.sender, claims: [], winners: [], late: [],
    };
  }

  // Ways a buyer says they want the card, other than the keyword on the post. norm() turns "I'll" into "i ll".
  const CLAIM_WORDS = /(^|\s)(claim|claims|claimed|claiming|claimm|claimimg|cliam|clam|calim|clain|chope|chopes|choped|choping|mine|dibs|reserve|reserved|taking|take it|take this|i take|want it|want this|i want it)(\s|$)/;
  const CLAIM_PHRASES = /(^|\s)(i ll|ill|i will|i d like to|i want to)\s+(take|buy|get|have)(\s|$)/;
  const CANCEL_WORDS = /(^|\s)(unclaim|cancel|cancelled|cancelling|not mine|nvm|never mind)(\s|$)/;

  const isClaimText = (text, keyword) => {
    const t = norm(text), k = norm(keyword);
    if (CANCEL_WORDS.test(t)) return false;
    if (k && (t === k || t.startsWith(k + ' ') || t.endsWith(' ' + k) || t.includes(' ' + k + ' '))) return true;
    return CLAIM_WORDS.test(t) || CLAIM_PHRASES.test(t);
  };

  // A buyer offering their own price: "Offer $3.5", "offer 3", "can do $3?", "$3 can?". Returns null when the comment is
  // not an offer, otherwise the price offered (0 when they said "offer" without a number).
  const MONEY_RE = /(?:S\s*\$|\$|SGD\s*)\s*(\d+(?:\.\d{1,2})?)/i;
  function offerOf(text) {
    const raw = String(text || '');
    if (CANCEL_WORDS.test(norm(raw))) return null;
    const word = raw.match(/\b(?:offer(?:ing|s|ed)?|counter\s*offer|bid(?:ding)?)\b/i);
    if (word) {
      const m = raw.match(MONEY_RE) || raw.slice(word.index + word[0].length).match(/(\d+(?:\.\d{1,2})?)/);
      return m ? parseFloat(m[1]) : 0;
    }
    const can = raw.match(/\b(?:can|could|how about|hows|how's)\b[^\n$\d]{0,30}(?:S\s*\$|\$|SGD\s*)\s*(\d+(?:\.\d{1,2})?)/i)
      || raw.match(/(?:S\s*\$|\$)\s*(\d+(?:\.\d{1,2})?)\s*(?:can|pls|please|\?)/i);
    return can ? parseFloat(can[1]) : null;
  }

  // "💫 Scraggy 051/072" -> "scraggy": the last word of a post's card name, to spot a card named inside a comment
  const lastNameWord = title => {
    const w = norm(title).split(' ').filter(x => /^[a-z]{4,}$/.test(x));
    return w.length ? w[w.length - 1] : '';
  };

  /* ---------- Link comments to posts and put claims in order ---------- */
  function analyse(messages, opts = {}) {
    const ignore = new Set((opts.ignore || []).map(norm).filter(Boolean));
    const msgs = messages.map((m, i) => ({ ...m, order: i }));
    const byId = new Map(msgs.map(m => [m.id, m]));
    const posts = [], postById = new Map(), warnings = [];

    msgs.forEach(m => { const p = parsePost(m); if (p) { posts.push(p); postById.set(m.id, p); } });
    // Sale posts from earlier imports, so a claim that arrives in a later export can still find its post
    (opts.known || []).forEach(k => {
      if (!k || !k.id || postById.has(String(k.id))) return;
      const p = { ...k, id: String(k.id), order: -1, claims: [], winners: [], late: [], remembered: true };
      posts.push(p); postById.set(p.id, p);
    });
    if (!posts.some(p => !p.remembered)) {
      warnings.push('No sale posts found. A post needs a line like Comment "mine" to claim, and ideally a quantity (Qty: 2) and a price (S$12).');
    }

    const chase = id => {
      const seen = new Set();
      let cur = id;
      for (let d = 0; cur && d < 12 && !seen.has(cur); d++) {
        seen.add(cur);
        if (postById.has(cur)) return postById.get(cur);
        const parent = byId.get(cur);
        cur = parent ? parent.replyTo : '';
      }
      return null;
    };
    const byPreview = m => {
      const pv = norm(m.replyPreview);
      if (!pv) return null;
      const hits = posts.filter(p => p.order < m.order && (norm(p.title).startsWith(pv) || pv.startsWith(norm(p.title)) || pv.includes(norm(p.title))));
      return hits.length ? hits[hits.length - 1] : null;
    };

    // The shop's own account, and its "Chat" twin that replies in the group, are never buyers
    const sellers = [...new Set(posts.map(p => norm(p.sender)).filter(Boolean))];
    const isSeller = key => ignore.has(key) || sellers.some(s => key === s || key.startsWith(s + ' '));

    // The last message of a reply chain that is in the file (the one at the top, or the last one before a message that is missing)
    const rootMsg = id => {
      const seen = new Set();
      let cur = id, last = null;
      for (let d = 0; cur && d < 12 && !seen.has(cur); d++) {
        seen.add(cur);
        const parent = byId.get(cur);
        if (!parent) break;
        last = parent; cur = parent.replyTo;
      }
      return last;
    };

    // Where a reply chain ends: a sale post, a message that is not a post, or a message that is not in the file at all
    const chainEnd = id => {
      const seen = new Set();
      let cur = id, last = id;
      for (let d = 0; cur && d < 12 && !seen.has(cur); d++) {
        seen.add(cur); last = cur;
        if (postById.has(cur)) return 'post';
        const parent = byId.get(cur);
        if (!parent) return 'missing';
        cur = parent.replyTo;
      }
      return last && !byId.has(last) ? 'missing' : 'other';
    };

    // The id a reply chain runs into that is not in this file (the sale post itself, when you only exported recent days)
    const missingId = id => {
      const seen = new Set();
      let cur = id;
      while (cur && byId.has(cur) && !seen.has(cur)) { seen.add(cur); cur = byId.get(cur).replyTo; }
      return cur && !byId.has(cur) ? cur : '';
    };

    let active = null;
    const missed = [], orphans = new Map();
    msgs.forEach(m => {
      if (postById.has(m.id)) { active = postById.get(m.id); return; }
      let post = null, mode = '';
      if (m.replyTo) { post = chase(m.replyTo); mode = 'reply'; }
      if (!post && m.replyPreview) { post = byPreview(m); mode = 'quote'; }
      if (!post && !m.replyTo && !m.replyPreview && m.source === 'text') { post = active; mode = 'nearest'; }
      const offer = offerOf(m.text);
      const claimy = offer !== null || isClaimText(m.text, '') || posts.some(p => isClaimText(m.text, p.keyword));
      if (!post) {
        // A reply that cannot be tied to a sale post is still reported when it sits under a message of yours (a card post with
        // no "comment mine" line, say) or under something that is not in this file. Chat between buyers is left out unless it
        // reads like a claim, and a line that is not a reply at all is just chat (like the shop's own announcements).
        if ((m.replyTo || m.replyPreview) && !isSeller(norm(m.sender))) {
          const reason = m.replyTo ? chainEnd(m.replyTo) : 'missing';
          const root = m.replyTo ? rootMsg(m.replyTo) : null;
          const underMine = !!root && isSeller(norm(root.sender));
          if (claimy || reason === 'missing' || underMine) {
            const entry = { id: m.id, chat: m.chat || '', buyer: m.sender, at: m.date, text: m.text, offer, claimy, reason, under: underMine ? String(root.text || '').replace(/\s+/g, ' ').slice(0, 70) : '' };
            const gone = reason === 'missing' && m.replyTo ? missingId(m.replyTo) : '';
            if (!gone) missed.push(entry);
            else { if (!orphans.has(gone)) orphans.set(gone, []); orphans.get(gone).push({ ...entry, order: m.order }); }
          }
        }
        return;
      }
      post.comments = post.comments || [];
      post.comments.push({ id: m.id, chat: m.chat || '', buyer: m.sender, at: m.date, text: m.text, order: m.order, mode, offer, claim: offer !== null || isClaimText(m.text, post.keyword) });
    });

    // "Can I claim this and the scraggy": a buyer who claims one card and names another post they had already asked about
    // claims that one too
    const mentions = [];
    posts.forEach(p => (p.comments || []).forEach(c => {
      if (!c.claim || c.offer !== null) return;
      const who = norm(c.buyer), t = ' ' + norm(c.text) + ' ';
      posts.forEach(q => {
        if (q === p || !q.comments) return;
        const mine = q.comments.filter(x => norm(x.buyer) === who);
        if (!mine.length || mine.some(x => x.claim) || !mine.some(x => x.order < c.order)) return;
        const w = lastNameWord(q.title);
        if (w && t.includes(' ' + w + ' ')) mentions.push({ q, c });
      });
    }));
    mentions.forEach(({ q, c }) => q.comments.push({ buyer: c.buyer, at: c.at, text: c.text, order: c.order, mode: 'mention', offer: null, claim: true }));

    // A claim or offer on a sale post that is not in this file is still a sale: it goes under a card you have not chosen
    // yet, one group for each missing post. Replies with no claim in them stay in the list to check.
    orphans.forEach((list, id) => {
      if (!list.some(x => x.claimy)) { missed.push(...list); return; }
      posts.push({
        id, chat: list[0].chat, order: -1, title: 'Card not known yet', unknown: true, qty: 0, qtyAssumed: false, price: 0, keyword: '', photo: '',
        postedAt: '', sender: '', claims: [], winners: [], late: [],
        comments: list.map(x => ({ id: x.id, chat: x.chat, buyer: x.buyer, at: x.at, text: x.text, order: x.order, mode: 'reply', offer: x.offer, claim: x.claimy })),
      });
    });

    posts.forEach(p => {
      // An auction with a current bid on the post: that bidder is the one sale, at their bid. The other bids are expected,
      // so they are not listed to check; anything else said under the post still is.
      if (p.topBid) {
        const { amount, buyer } = p.topBid;
        const matching = (p.comments || []).filter(c => bidOf(c.text, p.price) === amount).sort((a, b) => a.order - b.order);
        const win = matching.find(c => norm(c.buyer) === norm(buyer)) || matching[0];
        const name = win ? win.buyer : buyer;
        p.claims = [{ buyer: name, key: norm(name) || name, at: win ? win.at : '', text: win ? win.text : '', order: win ? win.order : p.order, mode: 'reply', offer: amount, auction: true }];
        p.winners = p.claims;
        p.late = [];
        p.flagged = (p.comments || []).filter(c => bidOf(c.text) === null && !isSeller(norm(c.buyer)));
        return;
      }
      const byBuyer = new Map();
      (p.comments || []).slice().sort((a, b) => a.order - b.order).forEach(c => {
        const key = norm(c.buyer);
        if (!c.claim || !key || isSeller(key)) return;
        const prev = byBuyer.get(key);
        if (!prev) {
          const claim = { buyer: c.buyer, key, at: c.at, text: c.text, order: c.order, mode: c.mode, offer: c.offer };
          byBuyer.set(key, claim); p.claims.push(claim);
        } else if (c.offer !== null) { prev.offer = c.offer || prev.offer; prev.text = c.text; }   // a newer offer replaces the earlier price
        else if (prev.offer !== null) { prev.offer = null; prev.text = c.text; }                    // claiming outright after an offer takes the listed price
      });
      p.claims.sort((a, b) => a.order - b.order);
      if (p.unknown) p.qty = p.claims.length;   // how many were for sale is not known, so nobody is turned away
      p.winners = p.claims.slice(0, p.qty);
      p.late = p.claims.slice(p.qty);
      p.flagged = (p.comments || []).filter(c => !c.claim && !isSeller(norm(c.buyer)));
      if (p.remembered || p.unknown) return;
      if (p.qtyAssumed) warnings.push(`${p.title}: no quantity found, so 1 was assumed.`);
      if (!p.claims.length) warnings.push(`${p.title}: no claims found.`);
      else if (p.claims.length < p.qty) warnings.push(`${p.title}: ${p.claims.length} of ${p.qty} claimed.`);
      if (!p.price) warnings.push(`${p.title}: no price found in the post. Check the price before importing.`);
    });

    const older = missed.filter(x => x.reason === 'missing').length;
    if (older) warnings.push(`${older} ${older === 1 ? 'reply is' : 'replies are'} on messages that are not in this export, so they could not be matched. Choose the earlier export file as well (you can pick several at once), or export from the day the sale was posted.`);
    return { posts, warnings, missed, messageCount: msgs.length };
  }

  /* ---------- Match a post title to inventory ---------- */
  const CODE_RE = /\b([A-Za-z]{2,4}\d{0,2}[A-Za-z]?)-(\d{1,3})\b/g;
  const codesIn = text => [...String(text || '').matchAll(CODE_RE)].map(m => `${m[1]}-${m[2]}`.toUpperCase());

  // englishOf(card) is optional: the card's name in English when it is saved in another language (a Japanese card named
  // ピカチュウ is "Pikachu" in a sale post). norm() drops every letter that is not a-z, so such a name would never match.
  function rankCards(title, cards, exclude, englishOf) {
    const t = norm(title), codes = codesIn(title), words = new Set(t.split(' ').filter(w => w.length > 2));
    const skip = exclude || new Set();
    const byName = nm => {
      const name = norm(nm);
      if (name && t === name) return 100;
      if (name.length >= 4 && t.includes(name)) return 80;
      if (t.length >= 4 && name.includes(t)) return 60;
      const shared = name.split(' ').filter(w => w.length > 2 && words.has(w)).length;
      return shared ? 10 + shared * 8 : 0;
    };
    return cards
      .filter(c => (c.status === 'listed' || c.status === 'unlisted') && !skip.has(c.id))
      .map(card => {
        let score = 0;
        if (codes.includes(String(card.code).toUpperCase())) score = 150;
        else {
          score = byName(card.name);
          const en = englishOf ? englishOf(card) : '';
          if (en) score = Math.max(score, byName(en));
        }
        return { card, score };
      })
      .filter(r => r.score > 0)
      .sort((a, b) => b.score - a.score || a.card.name.localeCompare(b.card.name));
  }

  // Several exports of the same chat overlap: keep each message once, and put them back in the order they were sent so
  // "first to claim" still means first (the order the files were chosen in says nothing about it)
  function mergeExports(all, several) {
    const seen = new Set();
    const out = all.filter(m => {
      if (!/^\d+$/.test(m.id)) return true;
      const k = `${m.chat}:${m.id}`;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    if (several && out.every(m => !Number.isNaN(Date.parse(m.date)))) {
      out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || (+a.id || 0) - (+b.id || 0));
    }
    return out;
  }

  /* ---------- Read files (browser) ---------- */
  async function readFiles(fileList) {
    const files = [...fileList].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!files.length) throw new Error('Choose a Telegram export file first.');
    const json = files.filter(f => /\.json$/i.test(f.name));
    if (json.length) {
      const all = [];
      for (const f of json) {
        let payload;
        try { payload = JSON.parse(await f.text()); } catch (e) { throw new Error(`${f.name} isn't valid JSON.`); }
        all.push(...fromJson(payload));
      }
      if (all.length) return mergeExports(all, json.length > 1);
    }
    const html = files.filter(f => /\.html?$/i.test(f.name));
    if (html.length) {
      const all = [];
      for (const f of html) all.push(...fromHtml(await f.text()));
      if (all.length) return all;
    }
    const text = [];
    for (const f of files.filter(f => /\.(txt|log)$/i.test(f.name))) text.push(await f.text());
    const msgs = fromText(text.join('\n'));
    if (msgs.length) return msgs;
    throw new Error('No messages found in those files. Use the JSON or HTML export from Telegram Desktop.');
  }

  const api = { norm, fromJson, fromHtml, fromText, parsePost, isClaimText, offerOf, bidOf, analyse, rankCards, codesIn, readFiles };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CrewTelegram = api;
})(typeof window !== 'undefined' ? window : globalThis);
