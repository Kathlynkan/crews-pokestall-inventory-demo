/* Claims tab: import claims from a Telegram chat export or add a sale by hand (pick cards from inventory),
   review who won each card, then bill each buyer with one payment message. */
(() => {
  'use strict';
  const C = window.Crew, T = window.CrewTelegram;
  const { $, $$, esc, money, plural, sum, fdate, isoDaysAgo, tile, thumb, toast, copyText } = C;

  const KEY_BILL = 'crew-bill-v3'; // v3: wording is now stored per game
  const KEY_ME = 'crew-tg-me';
  const KEY_CANCEL = 'crew-claims-cancelled-v1';   // claims cancelled in the review, so they stay cancelled when the chat is imported again
  const KEY_POSTS = 'crew-tg-posts-v1';   // the sale posts from earlier imports (this device only)
  const KEY_OFFERS = 'crew-tg-offers-v1';   // your answer to each buyer's offer (accepted or declined), kept when the chat is imported again
  const KEY_DISMISS = 'crew-tg-dismissed-v1';   // replies you have looked at and dismissed

  /* ---------- Saved bits ---------- */
  const readJson = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (e) { return fallback; } };
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };

  let cancelled = new Set(readJson(KEY_CANCEL, []));
  let offerChoices = readJson(KEY_OFFERS, {}); if (!offerChoices || typeof offerChoices !== 'object' || Array.isArray(offerChoices)) offerChoices = {};
  let dismissed = new Set(readJson(KEY_DISMISS, []));
  // The dealing options and payment text is the same for every buyer:
  // friendly, short sections with a blank line between each.
  const DEAL_TEXT = `📦Please choose your preferred dealing method:

🌱 These are the meet up locations available:

📍Station A
📍Station B
📍Station C
📍Station D

✉️ Mail
+$2 for tracked SingPost mail. After payment has been made, do send us your name, mailing address and contact number! 🚚

💬 Hold
We can keep your cards for up to 3 months after your last purchase, so feel free to bundle up!

Once you've picked the dealing method, please PayNow / PayLah to the QR code above and send us a payment screenshot 📷 within 24 hours.`;
  // Earlier built-in wordings. A saved copy that still matches one exactly
  // was never edited, so it moves onto the new wording (see upgradePay); any
  // wording you changed yourself is kept as it is.
  const PREV_DEAL_TEXT = `How would you like to get your cards? 📦

🤝 Meet up
Station A · Station B · Station C · Station D

✉️ Mail
+$2 for tracked SingPost mail. After paying, send us your address and contact number.

💬 Hold
We can keep your cards for up to 3 months after your last purchase, so feel free to bundle up!

Once you've picked, PayNow / PayLah to the QR code above and send us a payment screenshot 📷 within 24 hours.`;
  const OLD_DEAL_TEXT = `Please choose your preferred way to deal from below! :

Meet ups
💫 Please choose your preferred location from the list below:

📍Station A
📍Station B
📍Station C
📍Station D

✉️ Mailing
💫 An additional $2 will be charged for tracked mailing from Singpost, after you have made payment, please provide your mailing address and contact number :D

💬 Card Hold
💫 We will be able to hold your cards for 3 months after your last purchase so don't hesitate to bundle up and meet up/mail all at once!

After you have chosen your preferred method to deal please paynow/paylah to the QR code above and send a payment screenshot 📷 to us within 24 hours`;

  // Opening and closing wording for each kind of buyer: only One Piece cards, only Pokémon cards, or both.
  const DEFAULT_SETS = {
    op: { intro: "Hi {buyer}! Here's the treasure you found 🏴‍☠️", end: "Thanks for supporting The Crew's Pokestall, see you again on the Grand Line! 🏴‍☠️" },
    pk: { intro: "Hi {buyer}! Here's what's in your Poké Ball today ⚡", end: "Thanks for supporting The Crew's Pokestall, see you again, trainer {buyer}! ⚡" },
    mix: { intro: "Hi {buyer}! Here's the treasure you found and the Pokémon you caught 🏴‍☠️⚡", end: "Thanks for supporting The Crew's Pokestall, see you again on the Grand Line, trainer! 🏴‍☠️⚡" },
  };
  // The previous built-in openings and closings (see OLD_DEAL_TEXT)
  const OLD_SETS = {
    op: { intro: "Hi {buyer}, here's the treasure that you found!", end: "Thank you for supporting The Crew's Pokestall and hope to see you again on the Grand Line! 🏴‍☠️" },
    pk: { intro: "Hi {buyer}! Here's what's in your pokeball today:", end: "Thank you for supporting The Crew's Pokestall and hope to see you again, trainer {buyer}! ⚡" },
    mix: { intro: "Hi {buyer}, here's the treasure that you found and thank you for catching our Pokémon!", end: "Thank you for supporting The Crew's Pokestall and hope to see you again on the Grand Line, Trainer! 🏴‍☠️⚡" },
  };
  const SET_NOTES = {
    op: 'Used for buyers whose cards are all One Piece.',
    pk: 'Used for buyers whose cards are all Pokémon.',
    mix: 'Used for buyers who claimed both One Piece and Pokémon cards (or other cards).',
  };
  const SET_LABELS = { op: 'One Piece wording', pk: 'Pokémon wording', mix: 'Both-games wording' };

  function loadBill() {
    const saved = readJson(KEY_BILL, null);
    const old = readJson('crew-bill-v2', null); // keep the dealing text if you already edited it
    const b = { pay: DEAL_TEXT, sets: {} };
    for (const k of Object.keys(DEFAULT_SETS)) b.sets[k] = { ...DEFAULT_SETS[k], ...((saved && saved.sets && saved.sets[k]) || {}) };
    const oldPk = { intro: 'Hi {buyer}, thank you for catching our Pokémon!', end: "Thank you for supporting The Crew's Pokestall and hope to see you again, Trainer! ⚡" };
    if (b.sets.pk.intro === oldPk.intro) b.sets.pk.intro = DEFAULT_SETS.pk.intro;
    if (b.sets.pk.end === oldPk.end) b.sets.pk.end = DEFAULT_SETS.pk.end;
    if (saved && typeof saved.pay === 'string') b.pay = saved.pay;
    else if (old && typeof old.pay === 'string') b.pay = old.pay;
    b.pay = b.pay.replace(/(paynow\/paylah to )(\[number\]|\+?\d[\d ]{6,})(?= and send)/i, '$1the QR code above');
    b.pay = upgradePay(b.pay);
    for (const k of Object.keys(OLD_SETS)) {
      if (b.sets[k].intro === OLD_SETS[k].intro) b.sets[k].intro = DEFAULT_SETS[k].intro;
      if (b.sets[k].end === OLD_SETS[k].end) b.sets[k].end = DEFAULT_SETS[k].end;
    }
    return b;
  }
  // Untouched copies of an earlier built-in dealing text move onto the new one
  function upgradePay(pay) {
    return [OLD_DEAL_TEXT, PREV_DEAL_TEXT].some(t => String(pay || '').trim() === t.trim()) ? DEAL_TEXT : pay;
  }
  let bill = loadBill();
  const defaultBill = () => ({ pay: DEAL_TEXT, sets: JSON.parse(JSON.stringify(DEFAULT_SETS)) });

  // The database sync reads and writes these. The bill wording is only sent once it differs from the built-in wording.
  C.syncAdapters.bill = {
    all: () => (JSON.stringify(bill) === JSON.stringify(defaultBill()) ? new Map() : new Map([['wording', bill]])),
    put(id, o) { if (o && o.sets) bill = { ...o, pay: upgradePay(o.pay) }; },
    del() { bill = defaultBill(); },
    after() { writeJson(KEY_BILL, bill); try { syncBillSet(); } catch (e) { /* the window is not open */ } },
  };
  let billSet = 'op'; // which wording the message window is editing
  const groupKind = g => {
    const games = new Set(g.cards.map(c => c.game));
    return games.size === 1 && games.has('op') ? 'op' : games.size === 1 && games.has('pk') ? 'pk' : 'mix';
  };

  let mode = 'telegram';   // 'telegram' | 'sale'
  let tg = null;           // result of the last Telegram analysis, with the user's choices
  let cart = [];           // the sale being built: [{ id, price }]
  let reviewView = 'card'; // review grouping: 'card' or 'buyer'
  let claimsView = 'buyer'; // open claims grouping: 'buyer' or 'card'
  let plusFor = '';        // the claimed card whose "+" sale form is open

  // A card saved in another language (Japanese Pokémon in bulk, for example) has its name in English too, so a sale post
  // titled "Pikachu" finds ピカチュウ. It comes from the card database on this device; '' when there is none.
  const enNames = new Map();
  function enName(c) {
    const raw = String(c.baseName || c.name || '');
    if (/^[\x20-\x7e]*$/.test(raw)) return '';
    if (enNames.has(raw)) return enNames.get(raw);
    const cat = window.CrewCatalog;
    const en = (cat && cat.englishName ? cat.englishName(raw.replace(/\s*\(.*?\)/g, '')) : '') || '';
    if (en) enNames.set(raw, en);
    return en;
  }
  const inStockCards = () => C.cards.filter(c => c.status === 'listed' || c.status === 'unlisted');
  const rowKey = (post, key) => `${post.id}|${post.postedAt}|${key}`;
  // A reply is remembered as dismissed by its Telegram message number. Pasted text has no stable numbers, so it is never remembered.
  const flagKey = (chat, id) => (/^\d+$/.test(String(id)) ? `${chat || ''}:${id}` : '');
  const awaiting = r => r.decision === 'undecided' && !r.cancelled;           // an offer you have not answered yet
  const liveRows = p => p.rows.filter(r => !r.cancelled && r.decision !== 'declined');
  // The price came with the offer. An offer of 0 means no price was typed, except in an auction, where S$0 is a real winning bid.
  const hasOffer = r => r.offer > 0 || (!!r.auction && r.offer != null);
  // What a line is registered at: the card's own price fills in for a missing one, but an accepted auction win keeps its S$0
  const linePrice = (r, card) => Number(r.price) || (r.auction && r.decision === 'accepted' ? 0 : card.price);
  // A buyer's own price is only a proposal until you accept it: the line waits for Accept or Decline, and your answer is kept.
  // "fresh" is for a line made just now from a buyer who missed out, where an old "declined" no longer applies.
  function offerState(r, listed, fresh) {
    if (r.offer == null) return r;
    const saved = offerChoices[r.id];
    r.decision = saved === 'accepted' || (saved === 'declined' && !fresh) ? saved : 'undecided';
    r.price = r.decision === 'accepted' && hasOffer(r) ? r.offer : listed;
    return r;
  }
  // A post that is not in the file has no card until you choose one
  const hasTitle = p => !p.unknown || !!p.named;
  const sameCard = (a, b) => a.game === b.game && String(a.code).toUpperCase() === String(b.code).toUpperCase()
    && (a.lang || 'en') === (b.lang || 'en') && String(a.name).trim().toLowerCase() === String(b.name).trim().toLowerCase();
  const bestCard = (p, used) => (hasTitle(p) ? (T.rankCards(p.title, C.cards, used, enName)[0] || {}).card || null : null);
  function rememberPost(p) {
    const keep = new Map(readJson(KEY_POSTS, []).map(k => [`${k.chat || ''}:${k.id}`, k]));
    keep.set(`${p.chat || ''}:${p.id}`, { id: p.id, chat: p.chat || '', title: p.title, qty: Math.max(1, p.rows.length), qtyAssumed: false, price: p.price, keyword: '', postedAt: '', sender: '' });
    writeJson(KEY_POSTS, [...keep.values()].slice(-600));
  }
  // You chose the card for a post that was not in the file: name the group after it, give its other buyers another copy,
  // and remember it so the next import puts claims on that post under this card by itself
  function nameUnknown(p, card) {
    if (!p.unknown || !card) return;
    p.named = true;
    p.title = `${card.name} ${card.code}`;
    if (card.price > 0) p.price = card.price;
    p.rows.forEach(r => {
      if (r.cardId || r.cancelled || r.added || r.decision === 'declined') return;
      const taken = pickedIds();
      const spare = inStockCards().find(c => sameCard(c, card) && !taken.has(c.id));
      if (!spare) return;
      r.cardId = spare.id; r.include = true;
      if (r.decision !== 'accepted') r.price = p.price || spare.price;
    });
    rememberPost(p);
  }
  function saveOfferChoice(r, v) {
    if (v) offerChoices[r.id] = v; else delete offerChoices[r.id];
    writeJson(KEY_OFFERS, offerChoices);
  }

  /* =====================================================================
     Telegram import
     ===================================================================== */
  function buildReview(messages) {
    const me = $('#tgMe').value.trim();
    try { localStorage.setItem(KEY_ME, me); } catch (e) { /* ignore */ }
    // Sale posts seen in earlier imports are remembered, so a later export (just the new days) can still match claims
    // that reply to an older post
    const chats = new Set(messages.map(m => m.chat || ''));
    const stored = readJson(KEY_POSTS, []).filter(k => chats.has(k.chat || ''));
    const res = T.analyse(messages, { ignore: me ? [me] : [], known: stored });
    const fresh = res.posts.filter(p => !p.remembered && !p.unknown).map(p => ({ id: p.id, chat: p.chat || '', title: p.title, qty: p.qty, qtyAssumed: p.qtyAssumed, price: p.price, keyword: p.keyword, postedAt: p.postedAt, sender: p.sender }));
    if (fresh.length) {
      const keep = new Map(readJson(KEY_POSTS, []).map(k => [`${k.chat || ''}:${k.id}`, k]));
      fresh.forEach(k => keep.set(`${k.chat}:${k.id}`, k));
      writeJson(KEY_POSTS, [...keep.values()].sort((a, b) => String(a.postedAt).localeCompare(String(b.postedAt))).slice(-600));
    }
    const used = new Set();
    const posts = res.posts.map(post => {
      const rows = post.winners.map(w => {
        const id = rowKey(post, w.key);
        const declined = w.offer != null && offerChoices[id] === 'declined';
        let pick = null;
        if (!cancelled.has(id) && !declined) {
          const card = bestCard(post, used);
          if (card) { pick = { card }; used.add(card.id); }
        }
        const listed = post.price || (pick ? pick.card.price : 0);
        // an offer waits for your answer: its price is only used once you accept it
        return offerState({
          id, buyer: w.buyer, at: w.at, text: w.text, offer: w.offer, cancelled: cancelled.has(id),
          cardId: pick ? pick.card.id : '', price: listed, include: !!pick, auction: !!w.auction,
        }, listed);
      });
      return { ...post, rows };
    });
    // Every reply from someone who is not you that was not clearly a claim or an offer, for you to look at
    const flags = [];
    const seenFlag = new Set();
    const addFlag = f => {
      const key = flagKey(f.chat, f.id);
      if ((key && dismissed.has(key)) || seenFlag.has(`${f.pi}|${f.id}`)) return;
      seenFlag.add(`${f.pi}|${f.id}`);
      flags.push({ ...f, key });
    };
    posts.forEach((p, pi) => (p.flagged || []).forEach(c => addFlag({ pi, id: c.id, chat: c.chat, buyer: c.buyer, at: c.at, text: c.text, post: p.title, order: c.order })));
    (res.missed || []).forEach(x => addFlag({ pi: -1, id: x.id, chat: x.chat, buyer: x.buyer, at: x.at, text: x.text, reason: x.reason, under: x.under, order: 1e9 }));
    flags.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    tg = { posts, flags, warnings: [...res.warnings], missed: res.missed || [], messageCount: res.messageCount };
    mode = 'telegram';
    setMode('telegram');
    renderReview();
  }

  // The photos inside a Telegram export folder, by file name, so each sale post can show its own picture
  let photoFiles = new Map();
  const baseOf = p => String(p || '').split(/[\\/]/).pop().toLowerCase();
  function downsizeFile(file, maxSide = 480, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        resolve(cv.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable image')); };
      img.src = url;
    });
  }
  async function loadPostPhotos() {
    const cur = tg;
    if (!cur || !photoFiles.size) return;
    const todo = cur.posts.filter(p => p.photo && (p.comments || []).length && photoFiles.has(baseOf(p.photo)));
    let next = 0, timer = null;
    const soon = () => { if (!timer) timer = setTimeout(() => { timer = null; if (tg === cur) renderReview(); }, 350); };
    const worker = async () => {
      while (next < todo.length) {
        const p = todo[next++];
        try { p.image = await downsizeFile(photoFiles.get(baseOf(p.photo))); soon(); } catch (e) { /* no picture for this one */ }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  async function readChosenFiles(files) {
    const list = [...files];
    const names = list.filter(f => /\.(json|html?|txt|log)$/i.test(f.name)).map(f => f.name).join(', ');
    photoFiles = new Map(list.filter(f => /\.(jpe?g|png|webp)$/i.test(f.name)).map(f => [f.name.toLowerCase(), f]));
    try {
      const msgs = await T.readFiles(list);
      $('#tgFileName').textContent = names;
      buildReview(msgs);
      loadPostPhotos();
    } catch (e) {
      toast(e.message || "Couldn't read that file.");
    }
  }

  /* ---------- Rendering the review ---------- */
  function cardOptions(post, row) {
    const ranked = T.rankCards(post.title, C.cards, undefined, enName);
    const ids = new Set(ranked.map(r => r.card.id));
    const label = c => `${esc(c.name)} · ${esc(c.code)} · ${money(c.price)}`;
    const opt = c => `<option value="${c.id}" ${row.cardId === c.id ? 'selected' : ''}>${label(c)}</option>`;
    const others = inStockCards().filter(c => !ids.has(c.id));
    return `<option value="">Choose a card…</option>` +
      (ranked.length ? `<optgroup label="Best matches">${ranked.slice(0, 8).map(r => opt(r.card)).join('')}</optgroup>` : '') +
      (others.length ? `<optgroup label="Other cards in stock">${others.slice(0, 80).map(opt).join('')}</optgroup>` : '');
  }

  // "2026-11-19T20:01:00" -> "19 Nov, 8:01 pm"; anything that is not a date is left as it is
  const when = t => {
    const d = new Date(String(t || '').replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? String(t || '') : d.toLocaleString('en-SG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };
  // Which buyer's group a sale row belongs to in the by-buyer view. A card added for a buyer joins that buyer's group.
  const groupKeyOf = r => (r.manual && !r.forBuyer ? `manual-${r.id}` : T.norm(r.buyer));
  const NO_SPARE = title => `No spare copy of ${title} in stock. Add copies first: open the card in Inventory, press Edit, then Add copies.`;
  const pickedIds = () => { const ids = new Set(); tg.posts.forEach(p => p.rows.forEach(r => { if (r.cardId) ids.add(r.cardId); })); return ids; };

  // A spare copy of the post's card: one still in stock, or else one more copy added to inventory now (+1)
  function spareCardFor(p) {
    const pick = bestCard(p, pickedIds());
    if (pick) return pick;
    const src = p.rows.map(r => C.cards.find(c => c.id === r.cardId)).find(Boolean);
    if (!src) return null;
    const copy = { ...src, id: `c${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, status: 'listed', watch: false, addedAt: isoDaysAgo(0) };
    ['buyer', 'claimedAt', 'claimPrice', 'bundle', 'soldAt', 'soldPrice', 'soldWas', 'tgTitle'].forEach(k => delete copy[k]);
    C.addCards([copy]); C.save();
    toast(`Added one more ${src.name} to inventory`);
    return copy;
  }

  // "+" on a buyer who missed out: sell them a spare copy straight away
  function sellExtra(pi, li) {
    const p = tg.posts[pi], l = p.late[li];
    const card = spareCardFor(p);
    if (!card) return openInvDialog(pi, -1);
    p.late.splice(li, 1);
    const listed = p.price || card.price;
    p.rows.push(offerState({ id: rowKey(p, l.key), buyer: l.buyer, at: l.at, text: l.text, offer: l.offer, cardId: card.id, price: listed, include: true, extra: true }, listed, true));
    renderReview();
    toast(l.offer != null ? `Added ${l.buyer}'s offer. Accept or decline it.` : `Added a sale to ${l.buyer}`);
  }

  // "Add a card" on a buyer: they want a card that was not in any sale post. A new line is added to their first post,
  // under their name, and the inventory search opens to pick the card.
  function addCardForBuyer(gkey) {
    let hit = null;
    tg.posts.forEach((p, pi) => {
      if (hit) return;
      const r = p.rows.find(x => groupKeyOf(x) === gkey), l = p.late.find(x => T.norm(x.buyer) === gkey);
      if (r || l) hit = { p, pi, buyer: (r || l).buyer };
    });
    if (!hit) return;
    hit.p.rows.push({ id: `added|${hit.p.id}|${Date.now()}`, manual: true, forBuyer: true, added: true, buyer: hit.buyer, at: '', text: '', cardId: '', price: 0, include: false, extra: true });
    renderReview();
    const ri = hit.p.rows.length - 1;
    const btn = $(`#claimReviewBody .crow[data-post="${hit.pi}"][data-row="${ri}"] [data-pickopen]`);
    if (btn) { btn.scrollIntoView({ block: 'center' }); openPick(btn); }
  }

  // A flagged reply, looked at: forget it for good (this device remembers the Telegram message, so it does not come back)
  function dismissFlag(i, say) {
    const f = tg.flags[i];
    if (!f) return;
    if (f.key) { dismissed.add(f.key); writeJson(KEY_DISMISS, [...dismissed].slice(-3000)); }
    tg.flags.splice(i, 1);
    renderReview();
    if (say !== false) toast(`Dismissed ${f.buyer}'s reply`);
  }
  const hasClaimBy = (p, buyer) => { const k = T.norm(buyer); return p.rows.some(r => !r.manual && T.norm(r.buyer) === k) || p.late.some(l => T.norm(l.buyer) === k); };
  // "Add as claim" on a flagged reply: they did want it, they just did not say so with a keyword
  function claimFromFlag(i) {
    const f = tg.flags[i];
    if (!f || f.pi < 0) return;
    const p = tg.posts[f.pi];
    if (hasClaimBy(p, f.buyer)) return toast(`${f.buyer} already has a claim on this card.`);
    const pick = bestCard(p, pickedIds());
    const over = !p.unknown && liveRows(p).length >= p.qty;
    p.rows.push({ id: rowKey(p, T.norm(f.buyer)), buyer: f.buyer, at: f.at, text: f.text, offer: null, cardId: pick ? pick.id : '', price: p.price || (pick ? pick.price : 0), include: !!pick, extra: over });
    dismissFlag(i, false);
    toast(`Added ${f.buyer} to ${p.title}`);
  }

  // "+" on a card: sell to the next buyer who missed out, or add a blank sale to type a buyer into
  function addSale(pi) {
    const p = tg.posts[pi];
    if (p.late.length) return sellExtra(pi, 0);
    const card = spareCardFor(p);
    if (!card) return openInvDialog(pi, -1);
    p.rows.push({ id: `manual|${p.id}|${Date.now()}`, manual: true, buyer: '', at: '', text: '', cardId: card.id, price: p.price || card.price, include: true, extra: true });
    renderReview();
    const inputs = $$('#claimReviewBody .buyer-in');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }

  // The card for a claim is chosen from a searchable list of your inventory, with each card's picture
  const pickBtn = card => `<button type="button" class="cardpick-btn" data-pickopen aria-haspopup="listbox" aria-label="${card ? 'Change the card' : 'Search your inventory'}">${card
    ? `<span class="pmini">${thumb(card)}</span><span class="who"><b>${esc(card.name)}</b><span>${cardInfo(card)}</span></span>`
    : '<span class="ph">Search your inventory…</span>'}<span class="caret" aria-hidden="true">\u25be</span></button>`;
  let pickCtx = null, pickOpenedAt = 0;
  function pickCandidates(q) {
    const p = tg.posts[pickCtx.pi], row = p.rows[pickCtx.ri];
    const used = new Set();
    tg.posts.forEach(pp => pp.rows.forEach(r => { if (r !== row && r.cardId) used.add(r.cardId); }));
    let list = inStockCards().filter(c => !used.has(c.id));
    const cur = row.cardId && C.cards.find(c => c.id === row.cardId);
    if (cur && !list.includes(cur)) list.unshift(cur);
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (toks.length) list = list.filter(c => { const h = `${c.name} ${enName(c)} ${c.code} ${c.setName || ''} ${c.rarity || ''}`.toLowerCase(); return toks.every(t => h.includes(t)); });
    else {
      const ranked = row.added || !hasTitle(p) ? [] : T.rankCards(p.title, list, undefined, enName).map(x => x.card), seen = new Set(ranked.map(c => c.id));
      list = ranked.concat(list.filter(c => !seen.has(c.id)).sort((a, b) => a.name.localeCompare(b.name)));
    }
    const groups = new Map();
    list.forEach(c => { const k = saleKey(c); if (!groups.has(k)) groups.set(k, { card: c, n: 0 }); groups.get(k).n++; });
    return [...groups.values()];
  }
  function renderPick() {
    const q = $('#pickQ').value.trim(), all = pickCandidates(q), cur = pickCtx && tg.posts[pickCtx.pi].rows[pickCtx.ri].cardId;
    $('#pickList').innerHTML = (cur ? '<li><button type="button" class="pickitem clear" data-pickclear>No card</button></li>' : '')
      + all.slice(0, 60).map(({ card: c, n }) => `<li><button type="button" class="pickitem ${c.id === cur ? 'on' : ''}" data-pickid="${c.id}">${thumb(c)}
        <span class="who"><b>${esc(c.name)}${n > 1 ? `<span class="cnt">${n} in stock</span>` : ''}</b><span>${cardInfo(c)} · ${money(c.price)}</span></span></button></li>`).join('')
      + (all.length > 60 ? `<li class="sale-empty">${all.length - 60} more. Type to narrow the list.</li>` : '')
      || '<li class="sale-empty">No cards in your inventory match that.</li>';
  }
  function openPick(btn) {
    const li = btn.closest('.crow');
    pickCtx = { pi: +li.dataset.post, ri: +li.dataset.row };
    const pop = $('#pickPop'), r = btn.getBoundingClientRect(), w = Math.max(r.width, 400);
    $('#pickQ').value = ''; renderPick(); pop.hidden = false;
    const h = Math.min(pop.offsetHeight || 420, 460);
    let top = r.bottom + 6;
    if (r.bottom + h + 12 > innerHeight && r.top > h) top = r.top - h - 6;
    Object.assign(pop.style, { width: w + 'px', left: Math.max(12, Math.min(r.left, innerWidth - w - 12)) + 'px', top: Math.max(12, top) + 'px' });
    pickOpenedAt = Date.now();
    $('#pickQ').focus({ preventScroll: true });
  }
  const closePick = () => { $('#pickPop').hidden = true; pickCtx = null; };
  function choosePick(id) {
    if (!pickCtx || !tg) return;
    const p = tg.posts[pickCtx.pi], row = p.rows[pickCtx.ri];
    row.cardId = id || ''; row.include = !!id; row.touched = true;
    const card = C.cards.find(c => c.id === id);
    if (card && (!p.price || row.added) && row.decision !== 'accepted') row.price = card.price;
    if (card && !row.added) nameUnknown(p, card);
    closePick(); renderReview();
  }

  // Other copies of the same card still in stock that no other claim has taken (they can differ in condition, notes or price).
  // Interchangeable copies (same condition, notes and price) are one choice. Returns the choices, each a list of copies.
  function copyChoices(card, row) {
    const taken = new Set();
    tg.posts.forEach(pp => pp.rows.forEach(x => { if (x !== row && x.cardId) taken.add(x.cardId); }));
    const same = c => c.game === card.game && String(c.code).toUpperCase() === String(card.code).toUpperCase()
      && (c.lang || 'en') === (card.lang || 'en') && String(c.name).trim().toLowerCase() === String(card.name).trim().toLowerCase();
    const groups = new Map();
    inStockCards().filter(c => same(c) && (c.id === card.id || !taken.has(c.id))).forEach(c => {
      const k = [c.cond, c.price, String(c.notes || '').trim().toLowerCase()].join('|');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    });
    return [...groups.values()];
  }
  // "Which copy?" box, shown only when the card has copies that differ (for example one with damage)
  function copyPickHtml(card, row) {
    const choices = copyChoices(card, row);
    if (choices.length < 2) return '';
    const opts = choices.map(g => {
      const mine = g.find(c => c.id === card.id), c = mine || g[0];
      const note = String(c.notes || '').trim();
      const label = `${c.cond}${note ? ' · ' + note.slice(0, 28) : ''} · ${money(c.price)}${g.length > 1 ? ` · ${g.length} in stock` : ''}`;
      return `<option value="${c.id}" ${mine ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
    return `<label class="copy-pick"><span class="sr">Which copy of ${esc(card.name)} was sold</span><select data-copy aria-label="Which copy of ${esc(card.name)} was sold">${opts}</select></label>`;
  }

  // "1 claimed, 3 left in stock": how many of this post's card are claimed in this review, and how many copies of that
  // card stay in inventory once they are registered. Nothing is said about stock until a card has been chosen.
  function claimedText(p) {
    const n = liveRows(p).length;
    const row = p.rows.find(r => r.cardId && C.cards.find(c => c.id === r.cardId));
    const src = row && C.cards.find(c => c.id === row.cardId);
    if (!src) return `${n} claimed`;
    const same = c => c.game === src.game && String(c.code).toUpperCase() === String(src.code).toUpperCase()
      && (c.lang || 'en') === (src.lang || 'en') && String(c.name).trim().toLowerCase() === String(src.name).trim().toLowerCase();
    const taken = new Set();
    tg.posts.forEach(pp => pp.rows.forEach(r => { if (r.cardId && r.include) taken.add(r.cardId); }));
    const left = inStockCards().filter(c => same(c) && !taken.has(c.id)).length;
    return `${n} claimed, ${left} left in stock`;
  }

  // A buyer who named their own price instead of claiming outright: "Offer S$3.5 (listed S$4.5)"
  const offerText = (p, r) => (r.offer == null ? '' : r.auction ? `Top bid ${money(r.offer)}${r.decision === 'accepted' ? ' accepted' : ''}${p.price ? ` (started at ${money(p.price)})` : ''}` : r.offer > 0 ? `Offer ${money(r.offer)}${r.decision === 'accepted' ? ' accepted' : ''}${p.price ? ` (listed ${money(p.price)})` : ''}` : `Offer, no price given${r.decision === 'accepted' ? ' · accepted' : ''}`);

  // An offer you have not answered shows Accept and Decline instead of a price. Once accepted, the offered price is filled in
  // (you can still change it). A buyer who just claimed has the plain price box as before.
  function priceCell(r) {
    const input = `<label class="price"><span class="sr">Price</span>S$<input type="number" data-price min="0" step="0.01" value="${r.price}"></label>`;
    if (r.decision === 'undecided') {
      return `<span class="pricecell decide"><button type="button" class="btn btn-primary btn-sm" data-accept>${hasOffer(r) ? `Accept ${esc(money(r.offer))}` : 'Accept'}</button><button type="button" class="btn btn-line btn-sm" data-decline>Decline</button></span>`;
    }
    return input;
  }

  // Accept, decline, or take the answer back. Declining frees the card for the next buyer and leaves this line out of the import.
  function decideOffer(post, row, to) {
    const was = row.decision;
    if (to === 'declined') { row.prevCard = row.cardId; row.cardId = ''; row.include = false; row.touched = false; }
    else if (was === 'declined') {
      const free = row.prevCard && !pickedIds().has(row.prevCard) && C.cards.find(c => c.id === row.prevCard && (c.status === 'listed' || c.status === 'unlisted'));
      const pick = free || bestCard(post, pickedIds());
      row.cardId = pick ? pick.id : ''; row.include = !!pick;
    }
    const card = C.cards.find(c => c.id === row.cardId);
    const listed = post.price || (card ? card.price : 0);
    row.decision = to;
    row.price = to === 'accepted' && hasOffer(row) ? row.offer : listed;
    saveOfferChoice(row, to === 'undecided' ? '' : to);
    renderReview();
    if (to === 'declined') toast(`Declined ${row.buyer}'s offer`);
  }

  function rowHtml(p, pi, r, ri, showTitle) {
    if (r.decision === 'declined') {
      return `<li class="crow cancelled" data-post="${pi}" data-row="${ri}"><span class="who"><b>${esc(showTitle ? p.title : r.buyer)}</b><span>${esc(showTitle ? r.buyer + ' · ' : '')}${r.offer > 0 ? `offer ${esc(money(r.offer))}` : 'offer'} declined · left out of the import</span></span>
        <button type="button" class="btn btn-line btn-sm" data-undecline>Undo</button></li>`;
    }
    if (r.cancelled) {
      return `<li class="crow cancelled" data-post="${pi}" data-row="${ri}"><span class="who"><b>${esc(showTitle ? p.title : r.buyer)}</b><span>${esc(showTitle ? r.buyer + ' · ' : '')}claim cancelled · left out of the import</span></span>
        <button type="button" class="btn btn-line btn-sm" data-uncancel>Undo</button></li>`;
    }
    // By card the buyer is the line; by buyer the buyer is already the header, so the line is the card
    const who = r.manual && !r.forBuyer
      ? `<input class="buyer-in" data-buyer placeholder="Buyer's Telegram name" value="${esc(r.buyer)}" aria-label="Buyer for the extra sale">`
      : r.added ? `<b>${esc(showTitle ? 'Extra card' : r.buyer)}</b>`
      : `<b>${esc(showTitle ? p.title : r.buyer)}</b>`;
    const sub = [showTitle && !r.added && !r.manual ? claimedText(p) : '', offerText(p, r), r.added ? 'extra card' : r.extra && !r.manual ? 'extra stock' : '', when(r.at), r.text ? `“${r.text.slice(0, 40)}”` : ''].filter(Boolean).map(esc).join(' · ');
    const card = r.cardId ? C.cards.find(c => c.id === r.cardId) : null;
    const pic = card ? `<span class="cpic">${thumb(card)}</span>`
      : p.image && !r.added ? `<span class="cpic"><img class="postpic" src="${esc(p.image)}" alt="Photo from the sale post"></span>`
      : '<span class="cpic missing" title="No card chosen yet">?</span>';
    const skipped = !r.include && !!card;
    let rest;
    if (!card && r.added) rest = `<div class="pickcell">${pickBtn(null)}</div>
        ${priceCell(r)}`;
    else if (!card) rest = `<div class="pickcell">${pickBtn(null)}<div class="notin-row"><span class="flag">${hasTitle(p) ? 'Not in your inventory' : 'Choose the card'}</span><button type="button" class="linkbtn" data-addinv>Add to inventory</button></div></div>
        ${priceCell(r)}`;
    else rest = `<div class="pickcell">${pickBtn(card)}${copyPickHtml(card, r)}</div>
        ${priceCell(r)}`;
    return `<li class="crow ${skipped ? 'skipped' : ''} ${!card && !r.added ? 'unmapped' : ''} ${awaiting(r) ? 'awaiting' : ''}" data-post="${pi}" data-row="${ri}">
      ${pic}
      <span class="who">${who}<span>${sub}${skipped ? ' · skipped' : ''}</span>${r.decision === 'accepted' ? '<button type="button" class="linkbtn" data-reoffer>Answer again</button>' : ''}</span>
      ${rest}
      ${!card && !r.added ? '<button type="button" class="icon-btn skip" data-cancelclaim title="Cancel this claim, for example when the card is no longer in stock" aria-label="Cancel this claim">\u2715</button>' : ''}
      ${r.added ? '<button type="button" class="icon-btn skip" data-removeadded title="Remove this card" aria-label="Remove this card">\u2715</button>' : ''}
      ${card && !r.added ? `<button type="button" class="icon-btn skip" data-skip title="${skipped ? 'Include this claim again' : 'Skip this claim'}" aria-label="${skipped ? 'Include this claim again' : 'Skip this claim'}">${skipped ? '\u21ba' : '\u2715'}</button>` : ''}
    </li>`;
  }

  function lateHtml(p, pi, l, li, showTitle) {
    const sub = [when(l.at), l.offer > 0 ? `offered ${money(l.offer)}` : '', 'missed out'].filter(Boolean).map(esc).join(' · ');
    return `<li class="crow late" data-post="${pi}" data-late="${li}"><span class="who"><b>${esc(showTitle ? p.title : l.buyer)}</b><span>${sub}</span></span>
      <button type="button" class="btn btn-line plus" data-sell title="Sell to ${esc(l.buyer)} from extra stock" aria-label="Sell ${esc(p.title)} to ${esc(l.buyer)} from extra stock">+</button></li>`;
  }

  function reviewByCard(vis) {
    return vis.map(({ p, pi }) => {
      const n = liveRows(p).length, open = (tg.flags || []).filter(f => f.pi === pi).length;
      const notes = !p.rows.length && !p.late.length
        ? `<li class="crow note"><span class="who"><span>${open ? `${plural(open, 'reply', 'replies')} to check above.` : 'No claims on this post.'}</span></span></li>` : '';
      return `<article class="post" data-post="${pi}">
        <header>
          <div><h4>${esc(p.title)}</h4>
          <span class="sub">${p.unknown
            ? (p.named ? 'This post was not in the file. It is remembered for next time.' : 'The sale post is not in this file. Choose the card below, once, and it is remembered.')
            : `${p.auction ? 'Auction · ' : ''}Qty ${p.qty}${p.qtyAssumed ? ' (assumed)' : ''} · ${p.auction ? 'starting bid ' : ''}${p.price || p.auction ? money(p.price) : 'no price'}${p.keyword ? ` · comment “${esc(p.keyword)}”` : ''}${p.postedAt ? ' · ' + esc(when(p.postedAt)) : ''}${p.remembered ? ' · post from an earlier import' : ''}`}</span></div>
          <div class="plus-wrap">
            <span class="status ${n >= p.qty ? 's-listed' : n ? 's-claimed' : 's-unlisted'}">${claimedText(p)}</span>
            ${hasTitle(p) ? `<button type="button" class="btn btn-line plus" data-addsale title="Add another sale from extra stock" aria-label="Add another sale of ${esc(p.title)} from extra stock">+</button>` : ''}
          </div>
        </header>
        <ul class="claimrows">
          ${p.rows.map((r, ri) => rowHtml(p, pi, r, ri, false)).join('')}
          ${p.late.map((l, li) => lateHtml(p, pi, l, li, false)).join('')}
          ${notes}
        </ul>
      </article>`;
    }).join('');
  }

  function reviewByBuyer(vis) {
    const groups = new Map();
    const add = (key, label, item) => { if (!groups.has(key)) groups.set(key, { label, items: [] }); groups.get(key).items.push(item); };
    vis.forEach(({ p, pi }) => {
      p.rows.forEach((r, ri) => add(groupKeyOf(r), r.manual && !r.forBuyer ? (r.buyer || 'New sale') : r.buyer, { kind: 'row', p, pi, r, ri }));
      p.late.forEach((l, li) => add(T.norm(l.buyer), l.buyer, { kind: 'late', p, pi, l, li }));
    });
    return [...groups.entries()].map(([gkey, g]) => {
      const rows = g.items.filter(i => i.kind === 'row');
      const billable = rows.filter(i => i.r.include && i.r.cardId && !awaiting(i.r)).length;
      return `<article class="bgroup" data-gkey="${esc(gkey)}">
        <header><h4>${esc(g.label)}</h4><span class="bg-actions">${gkey.startsWith('manual-') ? '' : '<button type="button" class="btn btn-line btn-sm" data-addcard title="Add another card from your inventory for this buyer">Add a card</button>'}${rows.length
          ? `<button type="button" class="btn btn-line btn-sm" data-donebuyer title="Register this buyer's claims and take them off the list">Done</button><button type="button" class="btn btn-primary btn-sm" data-billbuyer ${billable ? '' : 'disabled'} title="${billable ? 'Make a bill you can copy and paste' : 'Choose their cards first'}">Bill buyer</button>`
          : '<span class="sub">missed out on everything</span>'}</span></header>
        <ul class="claimrows">${g.items.map(i => (i.kind === 'row' ? rowHtml(i.p, i.pi, i.r, i.ri, true) : lateHtml(i.p, i.pi, i.l, i.li, true))).join('')}</ul>
      </article>`;
    }).join('');
  }

  // One reply to check: who, where, what they said, and what you can do with it
  function flagHtml(f, i) {
    const where = f.pi >= 0 ? (hasTitle(tg.posts[f.pi]) ? `on ${tg.posts[f.pi].title}` : 'on a sale post that is not in this file') : f.reason === 'missing' ? 'on a message that is not in this file' : f.under ? `under “${f.under}”` : 'under a message of yours that is not a sale post';
    const can = f.pi >= 0 && !hasClaimBy(tg.posts[f.pi], f.buyer);
    return `<li class="flag-item" data-flag="${i}"><span class="who"><b>${esc(f.buyer)}</b><span>${esc(where)}${f.at ? ' · ' + esc(when(f.at)) : ''}</span><q>${esc(String(f.text).slice(0, 300))}</q></span>
      <span class="flag-actions">${can ? '<button type="button" class="btn btn-primary btn-sm" data-flagclaim>Add as claim</button>' : ''}<button type="button" class="btn btn-line btn-sm" data-flagdismiss>Dismiss</button></span></li>`;
  }

  function renderTelegramReview() {
    const all = tg.posts.map((p, pi) => ({ p, pi }));
    // Only sale posts that people actually commented on
    // the ones that still need a card come first
    const vis = all.filter(({ p }) => (p.comments || []).length).sort((a, b) => Number(hasTitle(a.p)) - Number(hasTitle(b.p)));
    const hidden = all.length - vis.length;
    const claims = sum(vis, ({ p }) => p.claims.length), ready = sum(all, ({ p }) => p.rows.filter(r => r.include && !awaiting(r)).length);
    const waiting = sum(all, ({ p }) => p.rows.filter(awaiting).length), flags = tg.flags || [];
    const noCard = r => !r.cardId && !r.added && !r.cancelled && r.decision !== 'declined';
    const missing = sum(vis, ({ p }) => (hasTitle(p) ? p.rows.filter(noCard).length : 0));
    const unchosen = sum(vis, ({ p }) => (hasTitle(p) ? 0 : p.rows.filter(noCard).length));
    const offers = sum(vis, ({ p }) => p.claims.filter(c => c.offer != null).length);
    const body = !vis.length
      ? '<div class="empty small"><p><strong>No sale posts have comments.</strong></p></div>'
      : (reviewView === 'buyer' ? reviewByBuyer(vis) : reviewByCard(vis));
    // Every reply from someone who is not you that was not clearly a claim or an offer, so nothing is dropped without you seeing it
    const older = flags.filter(f => f.reason === 'missing');
    const flagBlock = flags.length ? `<section class="review-flags" aria-label="Replies to check">
        <header><h4>${plural(flags.length, 'reply', 'replies')} to check</h4>
        <p>Anyone who replied under your post gets listed here, even when they did not say claim or offer. Add them as a claim if they want the card, or dismiss the reply.${older.length ? ` ${plural(older.length, 'reply is', 'replies are')} on a message that is not in this file: choose the earlier export too (you can pick several files at once).` : ''}</p></header>
        <ul class="flaglist">${flags.map(flagHtml).join('')}</ul>
      </section>` : '';
    return `
      <div class="review-sum"><b>${plural(vis.length, 'sale post', 'sale posts')} with comments</b> · ${plural(claims, 'claim', 'claims')}${offers ? ` (${plural(offers, 'offer', 'offers')})` : ''} from ${plural(tg.messageCount, 'message', 'messages')} · <b>${ready}</b> ready to import${missing ? ` · <b class="flagtxt">${plural(missing, 'card is', 'cards are')} not in your inventory</b>` : ''}${unchosen ? ` · <b class="flagtxt">${plural(unchosen, 'sale needs', 'sales need')} the card chosen</b>` : ''}${waiting ? ` · <b class="flagtxt">${plural(waiting, 'offer needs', 'offers need')} your answer</b>` : ''}${flags.length ? ` · <b class="flagtxt">${plural(flags.length, 'reply', 'replies')} to check</b>` : ''}</div>
      ${flagBlock}
      <div class="posts">${body}</div>
      <div class="row-actions end">
        <button type="button" class="btn btn-ghost" id="reviewClear">Clear</button>
        <button type="button" class="btn btn-primary" id="reviewImport">Done</button>
      </div>`;
  }

  // The bill for one buyer, made from the review before anything is registered
  function billFromReview(gkey) {
    const cards = []; let buyer = '';
    tg.posts.forEach(p => p.rows.forEach(r => {
      const k = groupKeyOf(r);
      if (k !== gkey || !r.include || !r.cardId || awaiting(r)) return;
      const card = C.cards.find(c => c.id === r.cardId);
      if (!card) return;
      buyer = buyer || r.buyer || 'Buyer';
      cards.push({ ...card, claimPrice: linePrice(r, card) });
    }));
    if (!cards.length) return toast(tg.posts.some(p => p.rows.some(r => groupKeyOf(r) === gkey && awaiting(r))) ? 'Accept or decline their offer first.' : 'Choose their cards first.');
    openBill(buyer, [{ buyer, cards }]);
  }

  // Claims with no card yet pick one up as soon as it exists in inventory (for example right after "Add to inventory")
  function remapUnmatched() {
    if (!tg) return;
    const used = pickedIds();
    tg.posts.forEach(p => p.rows.forEach(r => {
      if (r.cardId || r.touched || r.manual || r.cancelled || r.decision === 'declined') return;
      const pick = bestCard(p, used);
      if (!pick) return;
      r.cardId = pick.id; used.add(pick.id);
      if (!p.price && r.decision !== 'accepted') r.price = pick.price;
      r.include = true;
    }));
  }

  /* ---------- Add a missing card to inventory (a pop-up, so the review stays put) ---------- */
  let inv = null; // { pi, ri, photo, image }
  let invResults = [], invToken = 0;
  const NATIVE_LANGS = ['en', 'ja', 'zh', 'ko'];

  function openInvDialog(pi, ri) {
    const p = tg.posts[pi], r = ri >= 0 ? p.rows[ri] : null;
    const lang = /\b(jap|jp|japanese)\b/i.test(p.title) ? 'ja' : /\b(kor|kr|korean)\b/i.test(p.title) ? 'ko' : /\b(chi|cn|chinese)\b/i.test(p.title) ? 'zh' : 'en';
    const code = (T.codesIn(p.title) || [])[0] || '';
    const game = /^(OP|ST|EB|PRB)\d/i.test(code) ? 'op' : 'pk';
    const words = (hasTitle(p) ? p.title : '').replace(/\b(jap|jp|japanese|eng|en|english|kor|kr|korean|chi|cn|chinese)\b/ig, ' ').replace(code, ' ').replace(/\s+/g, ' ').trim();
    const first = words.split(' ')[0] || words;
    inv = { pi, ri, photo: p.image || '', image: '' };
    $('#invName').value = first; $('#invCode').value = code; $('#invGame').value = game; $('#invLang').value = lang;
    $('#invRarity').value = ''; $('#invCond').value = 'NM'; $('#invSet').value = ''; $('#invCost').value = '';
    $('#invPrice').value = Number((r && r.price) || p.price) || ''; $('#invQty').value = 1;
    $('#invQ').value = first;
    $('#invPhoto').innerHTML = inv.photo ? `<img src="${esc(inv.photo)}" alt="Photo from the sale post">` : '';
    $('#invTitle').textContent = hasTitle(p) ? `Add to inventory: ${p.title}` : 'Add to inventory';
    $('#invDlg').showModal();
    $('#invPrice').focus();
    invSuggest();
  }

  async function invSuggest() {
    const q = $('#invQ').value.trim(), box = $('#invSuggest'), game = $('#invGame').value, lang = $('#invLang').value;
    const token = ++invToken;
    invResults = [];
    if (!q || game === 'ot') { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="sub">Searching the card database…</p>';
    let res = [];
    try {
      const Cat = window.CrewCatalog, L = window.CrewLookup, lg = NATIVE_LANGS.includes(lang) ? lang : 'en';
      if (Cat && await Cat.has()) res = (await Cat.search(game, q, { lang: lg, limit: 18 })).results || [];
      if (!res.length && L) res = (await L.search(game, q, { lang: lg, limit: 12 })).results || [];
    } catch (e) { res = []; }
    if (token !== invToken) return;
    invResults = res.slice(0, 18);
    box.innerHTML = invResults.map((r, i) => `<button type="button" class="sug" data-sug="${i}">
      ${r.image && C.safeUrl(r.image) ? `<img src="${esc(C.safeUrl(r.image))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="noimg"></span>'}
      <span><b>${esc(r.name)}</b><small>${esc(r.code)}${r.rarityLabel ? ' · ' + esc(r.rarityLabel) : ''}</small><small>${esc(r.setName || '')}</small></span></button>`).join('')
      || '<p class="sub">No match.</p>';
  }

  function submitInv(e) {
    e.preventDefault();
    const name = $('#invName').value.trim(), price = parseFloat($('#invPrice').value);
    if (!name) return toast('Type the card name first.');
    if (!(price >= 0)) return toast('Enter the listed price.');
    const qty = Math.max(1, Math.min(200, parseInt($('#invQty').value, 10) || 1));
    const costRaw = $('#invCost').value.trim();
    const code = $('#invCode').value.trim().toUpperCase() || `CUSTOM-${String(Date.now()).slice(-5)}`;
    const image = inv.photo || inv.image || '';
    const made = [];
    for (let i = 0; i < qty; i++) {
      const c = { id: `c${Date.now()}_${i}`, code, name, game: $('#invGame').value, lang: $('#invLang').value, rarity: ($('#invRarity').value.trim() || 'R').toUpperCase().slice(0, 12),
        cond: $('#invCond').value, cost: costRaw === '' ? null : Math.max(0, parseFloat(costRaw) || 0), price, market: inv.market || 0,
        status: 'listed', watch: false, addedAt: isoDaysAgo(0) };
      if (image) c.image = image;
      if ($('#invSet').value.trim()) c.setName = $('#invSet').value.trim();
      if (inv.priceUrl) c.priceUrl = inv.priceUrl;
      made.push(c);
    }
    C.addCards(made); C.save();
    // the claim that asked for it takes the new card
    const p = tg && tg.posts[inv.pi];
    if (p) {
      if (inv.ri >= 0 && p.rows[inv.ri]) { const row = p.rows[inv.ri]; row.cardId = made[0].id; row.include = true; row.touched = true; if (!row.price && row.decision !== 'undecided' && !(row.auction && row.decision === 'accepted')) row.price = price; if (!row.added) nameUnknown(p, made[0]); }
      else p.rows.push({ id: `manual|${p.id}|${Date.now()}`, manual: true, buyer: '', at: '', text: '', cardId: made[0].id, price: p.price || price, include: true, extra: true });
    }
    $('#invDlg').close();
    C.render();
    toast(qty > 1 ? `${qty} copies of ${name} added to inventory` : `${name} added to inventory`);
  }

  function renderReview() {
    remapUnmatched();
    const box = $('#claimReview');
    const content = mode === 'telegram' && tg ? renderTelegramReview() : '';
    box.hidden = !content;
    $('#reviewView').hidden = mode !== 'telegram';
    $$('#reviewView [data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === reviewView));
    $('#claimReviewBody').innerHTML = content;
  }

  /* ---------- Applying an import ---------- */
  // Registers the claims in the review. With a buyer's group key it registers just that buyer (their Done button) and takes
  // them off the review; without one it registers everything and closes the review.
  function importTelegram(confirmed = false, gkey = null, flagsChecked = false) {
    const mine = r => !gkey || groupKeyOf(r) === gkey;
    // An offer is not registered until you have accepted or declined it
    const wait = [];
    tg.posts.forEach((p, pi) => p.rows.forEach((r, ri) => { if (mine(r) && awaiting(r)) wait.push({ pi, ri, r }); }));
    if (wait.length) {
      toast(`Accept or decline ${wait[0].r.buyer}'s offer first${wait.length > 1 ? ` (${wait.length - 1} more waiting)` : ''}.`);
      const el = $(`#claimReviewBody .crow[data-post="${wait[0].pi}"][data-row="${wait[0].ri}"]`);
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    // Closing the whole import with replies still unchecked: ask first
    if (!gkey && !flagsChecked && (tg.flags || []).length) {
      C.ask({ title: 'Leave replies unchecked?', message: `${plural(tg.flags.length, 'reply has', 'replies have')} not been added or dismissed. ${tg.flags.length === 1 ? 'It' : 'They'} will show up again the next time you import this chat.`, ok: 'Import anyway', danger: false }).then(yes => { if (yes) importTelegram(confirmed, gkey, true); });
      return;
    }
    const picks = [];
    tg.posts.forEach(p => p.rows.forEach(r => { if (r.include && mine(r)) picks.push({ post: p, row: r }); }));
    const left = sum(tg.posts, p => p.rows.filter(r => mine(r) && !r.cardId && !r.added && !r.cancelled && r.decision !== 'declined').length);
    // With no sale post to take the price from, a card that has no price of its own must not go through as S$0
    const free = picks.find(({ post, row }) => post.unknown && !(Number(row.price) > 0));
    if (free) return toast(`Type the price for ${free.row.buyer}'s card first.`);
    const again = () => importTelegram(true, gkey, true);
    // Take this buyer's lines off the review, or close the review when it was the whole import
    const closeOut = () => {
      if (!gkey) { tg = null; return renderReview(); }
      tg.posts.forEach(p => { p.rows = p.rows.filter(r => !mine(r)); p.late = p.late.filter(l => T.norm(l.buyer) !== gkey); });
      if (!tg.posts.some(p => p.rows.length || p.late.length) && !(tg.flags || []).length) tg = null;
      renderReview();
    };
    if (!picks.length) {
      if (left && !confirmed) {
        C.ask({ title: gkey ? 'Close this buyer?' : 'Close this import?', message: `${plural(left, 'claim has', 'claims have')} no card chosen, so nothing will be registered.`, ok: 'Close it', danger: false }).then(yes => { if (yes) again(); });
        return;
      }
      return closeOut();
    }
    if (left && !confirmed) {
      C.ask({ title: 'Register the rest?', message: `${plural(left, 'claim has', 'claims have')} no card chosen and will be left out.`, ok: 'Register the rest', danger: false }).then(yes => { if (yes) again(); });
      return;
    }
    const seen = new Set();
    for (const { row } of picks) {
      if (!String(row.buyer || '').trim()) return toast('Type a buyer name for the new sale first.');
      if (!row.cardId) return toast(`Choose a card for ${row.buyer} first.`);
      if (seen.has(row.cardId)) return toast('Two claims use the same card. Pick a different card for one of them.');
      const c = C.cards.find(x => x.id === row.cardId);
      if (!c || (c.status !== 'listed' && c.status !== 'unlisted')) return toast(`${row.buyer}'s card is not in stock any more (another buyer may have it). Pick a different card.`);
      seen.add(row.cardId);
    }
    // Registering a claim puts the card in Pending payment (status "claimed"): it leaves the inventory list and waits there
    // until you confirm the buyer has paid, which moves it to Sold
    picks.forEach(({ post, row }) => {
      const card = C.cards.find(c => c.id === row.cardId);
      const day = /^\d{4}-\d{2}-\d{2}/.test(String(row.at || '')) ? String(row.at).slice(0, 10) : isoDaysAgo(0);
      card.status = 'claimed'; card.buyer = row.buyer; card.claimedAt = day;
      card.claimPrice = linePrice(row, card); if (!row.added) card.tgTitle = post.title;
      delete card.soldAt; delete card.soldPrice; delete card.soldWas;
    });
    if (window.CrewSync) window.CrewSync.touch();
    const who = picks[0].row.buyer;
    C.save(); C.render();
    closeOut();
    // Either Done opens Pending payment; after a buyer's Done the other buyers stay in the review for when you come back
    toast(gkey ? `${plural(picks.length, 'card', 'cards')} for ${who} moved to Pending payment.` : `${plural(picks.length, 'card', 'cards')} moved to Pending payment.`);
    C.go('claims-open');
  }

  /* =====================================================================
     Open claims + billing buyers
     ===================================================================== */
  function groups() {
    const map = {};
    C.cards.filter(c => c.status === 'claimed').forEach(c => (map[c.buyer || 'unknown'] ||= { buyer: c.buyer || 'unknown', cards: [] }).cards.push(c));
    return Object.values(map).sort((a, b) => sum(b.cards, C.claimValue) - sum(a.cards, C.claimValue));
  }

  function buildMessage(group) {
    const w = bill.sets[groupKind(group)];
    const lines = [String(w.intro || '').replaceAll('{buyer}', group.buyer).trim(), ''];
    // One line per card: "• Crocodile (OP14-079) — $0.70". Always two
    // decimals, and the card code only once, even when it is also typed into
    // the name ("Crocodile - OP14-079").
    const price = n => '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
    // Buyers read English: a card saved with a Japanese name is billed in English, keeping any "(Parallel)" ending
    const billName = c => {
      const raw = String(c.name || ''), en = enName(c);
      return en ? en + (raw.match(/\s*\([^)]*\)\s*$/) || [''])[0] : raw;
    };
    const nameOnly = c => {
      const code = String(c.code || '').trim(), name = billName(c);
      if (!code) return name;
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return name.replace(new RegExp(`\\s*(?:[-–—·]\\s*${escaped}|\\(\\s*${escaped}\\s*\\))\\s*$`, 'i'), '').trim() || name;
    };
    const label = c => `• ${nameOnly(c)}${c.code ? ` (${c.code})` : ''}`;
    const bundles = new Map();
    group.cards.forEach(c => { if (c.bundle) bundles.set(c.bundle, (bundles.get(c.bundle) || []).concat(c)); });
    const bundled = [...bundles.values()].filter(list => list.length > 1);
    const inBundle = new Set(bundled.flat());
    group.cards.filter(c => !inBundle.has(c)).forEach(c => lines.push(`${label(c)} — ${price(C.claimValue(c))}`));
    bundled.forEach(list => lines.push('', `Bundle of ${list.length} cards — ${price(sum(list, C.claimValue))}`, ...list.map(label)));
    lines.push('', `Total: ${price(sum(group.cards, C.claimValue))} 💰`);
    if (String(bill.pay || '').trim()) lines.push('', String(bill.pay).trim());
    if (String(w.end || '').trim()) lines.push('', String(w.end).replaceAll('{buyer}', group.buyer).trim());
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/S\$/g, () => '$').trim();
  }

  function renderKpis() {
    const claimed = C.cards.filter(c => c.status === 'claimed');
    const waiting = sum(claimed, C.claimValue);
    $('#claimKpis').innerHTML =
      tile('tone-blue', 'receipt', claimed.length, 'Pending payment', claimed.length ? 'waiting for payment' : 'nothing waiting') +
      tile('tone-cream', 'bag', money(waiting), 'To collect', 'at claim prices');
  }

  const plusRow = c => `<li class="plus-row"><input data-plus-buyer placeholder="Who is buying another ${esc(c.name)}?" aria-label="Buyer for the extra sale">
    <button type="button" class="btn btn-primary btn-sm" data-plus-ok="${c.id}">Add sale</button><button type="button" class="btn btn-ghost btn-sm" data-plus-cancel>Cancel</button></li>`;
  const editIcon = c => C.editBtn(c);
  const plusBtn = c => `<button type="button" class="btn btn-line btn-sm plus" data-plus="${c.id}" title="Add another sale of this card from extra stock" aria-label="Add another sale of ${esc(c.name)} from extra stock">+</button>`;

  function cardGroups() {
    const map = {};
    C.cards.filter(c => c.status === 'claimed').forEach(c => { (map[`${c.code}|${c.name}`] ||= { first: c, cards: [] }).cards.push(c); });
    return Object.values(map).sort((a, b) => b.cards.length - a.cards.length || a.first.name.localeCompare(b.first.name));
  }

  function renderGroups() {
    const gs = groups();
    const claimed = sum(gs, g => g.cards.length);
    $('#claimsSub').textContent = claimed ? `${plural(claimed, 'card', 'cards')} · ${money(sum(gs, g => sum(g.cards, C.claimValue)))}` : '';
    $('#btnBillAll').disabled = !gs.length;
    $$('#claimsView [data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === claimsView));
    const empty = `<div class="empty"><p><strong>Nothing pending payment.</strong></p></div>`;
    if (claimsView === 'card') {
      $('#claimGroups').innerHTML = cardGroups().map(g => `
        <article class="box group">
          <header><div class="cardhead">${thumb(g.first)}<div><h3>${esc(g.first.name)}</h3><span class="sub">${esc(g.first.code)} · ${plural(g.cards.length, 'claim', 'claims')}</span></div></div>
            <b class="total">${money(sum(g.cards, C.claimValue))}</b></header>
          <ul>${g.cards.map(c => `<li><span class="gi"><b>${esc(c.buyer || 'unknown')}</b><span>${c.claimedAt ? fdate(c.claimedAt) : ''}</span></span><span class="gp">${money(C.claimValue(c))}</span>
            ${editIcon(c)}<button type="button" class="btn btn-line btn-sm" data-paidone="${c.id}">Paid</button><button type="button" class="btn btn-ghost btn-sm" data-release="${c.id}">Release</button></li>${plusFor === c.id ? plusRow(c) : ''}`).join('')}</ul>
          <footer>${plusBtn(g.cards[g.cards.length - 1])}</footer>
        </article>`).join('') || empty;
      return;
    }
    $('#claimGroups').innerHTML = gs.map(g => `
      <article class="box group" data-buyer="${esc(g.buyer)}">
        <header><div><h3>${esc(g.buyer)}</h3><span class="sub">${plural(g.cards.length, 'card', 'cards')}</span></div><b class="total">${money(sum(g.cards, C.claimValue))}</b></header>
        <ul>${g.cards.map(c => `<li>${thumb(c)}<span class="gi"><b>${esc(c.name)}</b><span>${esc(c.code)} · ${esc(c.cond)}</span></span><span class="gp">${money(C.claimValue(c))}</span>
          ${editIcon(c)}${plusBtn(c)}<button type="button" class="btn btn-line btn-sm" data-paidone="${c.id}">Paid</button><button type="button" class="btn btn-ghost btn-sm" data-release="${c.id}">Release</button></li>${plusFor === c.id ? plusRow(c) : ''}`).join('')}</ul>
        <footer>${g.buyer !== 'unknown' ? `<button type="button" class="btn btn-line btn-sm" data-moresale="${esc(g.buyer)}" aria-label="Add sale for ${esc(g.buyer)}">Add sale</button>` : ''}<button type="button" class="btn btn-line btn-sm" data-message="${esc(g.buyer)}">Bill buyer</button>
        <button type="button" class="btn btn-primary btn-sm" data-paid="${esc(g.buyer)}">Mark all as paid</button></footer>
      </article>`).join('') || empty;
  }

  // "+" on a claimed card: sell another copy from extra stock to someone else
  function addExtraClaim(cardId, name) {
    const src = C.cards.find(c => c.id === cardId);
    const buyer = String(name || '').trim();
    if (!src) return;
    if (!buyer) return toast('Type who is buying it first.');
    let spare = C.cards.find(c => c.id !== src.id && c.code === src.code && c.name === src.name && (c.status === 'listed' || c.status === 'unlisted'));
    if (!spare) {
      spare = { ...src, id: `c${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, status: 'listed', watch: false, addedAt: isoDaysAgo(0) };
      ['buyer', 'claimedAt', 'claimPrice', 'bundle', 'soldAt', 'soldPrice', 'soldWas', 'tgTitle'].forEach(k => delete spare[k]);
      C.addCards([spare]);
    }
    spare.status = 'claimed'; spare.buyer = buyer; spare.claimedAt = isoDaysAgo(0); spare.claimPrice = C.claimValue(src);
    if (src.tgTitle) spare.tgTitle = src.tgTitle;
    plusFor = '';
    C.save(); C.render();
    toast(`Added a sale: ${spare.name} to ${buyer}`);
  }

  /* ---------- Bill dialog ---------- */
  // The PayNow QR picture goes out as its own message before the bill text (a text message cannot carry a picture). The wording says "QR code above".
  // It is copied as a PNG so it pastes straight into Telegram; where the browser cannot copy pictures it is saved instead.
  let qrBlob = null; // made once, so the copy happens right when the button is pressed
  async function qrPng() {
    if (qrBlob) return qrBlob;
    const img = new Image();
    img.src = 'demo-qr.svg';
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    return new Promise((ok, no) => cv.toBlob(b => (b ? ok(qrBlob = b) : no(new Error('no picture'))), 'image/png'));
  }
  async function copyQrPicture(btn) {
    btn.disabled = true;
    try {
      let copied = false;
      if (navigator.clipboard && window.ClipboardItem) {
        // Give up after 3 seconds (a browser that is waiting on a permission) and save the picture instead
        const wait = new Promise((ok, no) => setTimeout(() => no(new Error('slow')), 3000));
        try { await Promise.race([navigator.clipboard.write([new ClipboardItem({ 'image/png': qrPng() })]), wait]); copied = true; } catch (err) { /* save it instead */ }
      }
      if (copied) toast('QR picture copied. Paste it into the chat.');
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await qrPng()); a.download = 'crews-pokestall-paynow.png';
        document.body.appendChild(a); a.click(); a.remove();
        toast('QR picture saved. Attach it in the chat.');
      }
    } catch (err) { toast('Could not get the picture. Press and hold it to save it.'); }
    btn.disabled = false;
  }

  let billOverride = null; // bills made from the Telegram review (before the sale is registered)
  function openBill(onlyBuyer, custom) {
    billOverride = custom || null;
    const gs = custom || groups().filter(g => !onlyBuyer || g.buyer === onlyBuyer);
    if (!gs.length) return toast('Nothing pending payment to bill.');
    $('#billTitle').textContent = gs.length === 1 ? `Bill for ${gs[0].buyer}` : 'Bill buyers';
    billSet = groupKind(gs[0]);
    syncBillSet();
    $('#billList').innerHTML = gs.map(g => `
      <section class="bill-card" data-buyer="${esc(g.buyer)}">
        <div class="box-head"><div><h3>${esc(g.buyer)}</h3><span class="sub">${plural(g.cards.length, 'card', 'cards')} · ${money(sum(g.cards, C.claimValue)).replace('S$', '$')} · ${SET_LABELS[groupKind(g)]}</span></div>
          <div class="bill-actions">
            ${/^@[A-Za-z0-9_]{4,}$/.test(g.buyer) ? `<a class="btn btn-ghost btn-sm" href="https://t.me/${encodeURIComponent(g.buyer.slice(1))}" target="_blank" rel="noopener">Open chat</a>` : ''}
            <button type="button" class="btn btn-line btn-sm" data-copy>Copy</button>
          </div></div>
        <textarea rows="${Math.min(34, 26 + g.cards.length)}" aria-label="Bill for ${esc(g.buyer)}">${esc(buildMessage(g))}</textarea>
        <div class="bill-qr"><img src="demo-qr.svg" width="44" height="44" alt="PayNow QR code" loading="lazy">
          <span class="sub">PayNow QR picture. Send it first, then the bill.</span>
          <button type="button" class="btn btn-line btn-sm" data-copyqr>Copy picture</button></div>
      </section>`).join('');
    $('#billCopyAll').textContent = gs.length === 1 ? 'Copy bill' : 'Copy all bills';
    $('#billDlg').dataset.only = onlyBuyer || '';
    $('#billDlg').showModal();
    qrPng().catch(() => {}); // get the picture ready
  }

  // Show the wording for the game that is selected at the top of the message window
  function syncBillSet() {
    $$('#billSets [data-set]').forEach(b => b.setAttribute('aria-selected', b.dataset.set === billSet));
    $('#billIntro').value = bill.sets[billSet].intro;
    $('#billEnd').value = bill.sets[billSet].end;
    $('#billPay').value = bill.pay;
  }

  function regenerateMessages() {
    const only = $('#billDlg').dataset.only;
    const gs = billOverride || groups().filter(g => !only || g.buyer === only);
    $$('#billList .bill-card').forEach(card => {
      const g = gs.find(x => x.buyer === card.dataset.buyer);
      if (g) $('textarea', card).value = buildMessage(g);
    });
  }

  function refreshBill() {
    bill.sets[billSet] = { intro: $('#billIntro').value, end: $('#billEnd').value };
    bill.pay = $('#billPay').value;
    writeJson(KEY_BILL, bill);
    if (window.CrewSync) window.CrewSync.touch();
    regenerateMessages();
  }

  /* ---------- Drag and drop ---------- */
  // Collect the files from a drop, including whole folders (a Telegram export is a folder)
  async function filesFromDrop(dt) {
    const entries = [...(dt.items || [])].filter(i => i.kind === 'file').map(i => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
    if (!entries.length) return [...(dt.files || [])];
    const out = [];
    const walk = async entry => {
      if (entry.isFile) await new Promise(res => entry.file(f => { out.push(f); res(); }, res));
      else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise(res => reader.readEntries(res, () => res([])));
          for (const e of batch) await walk(e);
        } while (batch.length);
      }
    };
    for (const e of entries) await walk(e);
    return out;
  }

  function setupDrop() {
    const zone = $('#tgDrop');
    const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const clear = () => { document.body.classList.remove('dragging-files'); zone.classList.remove('is-over'); };
    document.addEventListener('dragover', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      document.body.classList.add('dragging-files');
      zone.classList.toggle('is-over', !!(e.target.closest && e.target.closest('#tgDrop')));
    });
    document.addEventListener('dragleave', e => { if (e.relatedTarget === null) clear(); });
    document.addEventListener('drop', async e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      clear();
      if (document.querySelector('dialog[open]')) return; // not while a window is open
      const all = (await filesFromDrop(e.dataTransfer)).filter(f => /\.(json|html?|txt|log|jpe?g|png|webp)$/i.test(f.name));
      if (!all.some(f => /\.(json|html?|txt|log)$/i.test(f.name))) return toast('Drop a Telegram export file (result.json or messages.html) or the export folder.');
      C.go('claims');
      readChosenFiles(all);
    });
  }

  /* =====================================================================
     Add sale: pick cards from inventory, name the buyer, join any cards already on hold
     ===================================================================== */
  const saleKey = c => `${c.code}|${c.name}|${c.cond}|${c.lang || 'en'}|${c.price}`;
  const cardInfo = c => `${esc(c.code)} · ${esc(c.cond)}${C.FINISH_SHORT[c.finish] ? ' · ' + C.FINISH_SHORT[c.finish] : ''}${c.lang && c.lang !== 'en' ? ' · ' + esc(C.LANG_SHORT[c.lang] || c.lang) : ''}`;
  const heldBy = name => {
    const n = T.norm(name);
    return n ? C.cards.filter(c => c.status === 'claimed' && T.norm(c.buyer) === n) : [];
  };

  let bundle = null; // one price for every card in the sale (new and on hold), when the total is typed over
  let bundleHeld = ''; // the cards on hold that the typed total covers, so it never carries over to another buyer's
  const idsOf = list => list.map(c => c.id).join(' ');
  // "Add sale" under a buyer on Pending payment: the sale page with their name filled in
  function saleFor(buyer) {
    const drafted = T.norm($('#saleBuyer').value);
    if (drafted && drafted !== T.norm(buyer)) { cart = []; bundle = null; }
    C.openCardForm();
    setAddMode('sale');
    $('#saleBuyer').value = buyer; $('#saleSearch').value = '';
    renderSale();
    $('#saleSearch').focus();
  }
  // a total split evenly to the cent
  const splitTotal = (total, n) => {
    const cents = Math.round(total * 100), each = Math.floor(cents / n), over = cents - each * n;
    return Array.from({ length: n }, (_, i) => (each + (i < over ? 1 : 0)) / 100);
  };
  C.splitTotal = splitTotal; // Collection uses the same split for a typed total

  function renderSale() {
    if (!$('#saleResults')) return;
    // drop anything that is no longer in stock
    cart = cart.filter(x => { const c = C.cards.find(k => k.id === x.id); return c && (c.status === 'listed' || c.status === 'unlisted'); });
    const inCart = new Set(cart.map(x => x.id));
    const q = $('#saleSearch').value.trim().toLowerCase();
    const groups = new Map();
    inStockCards().filter(c => !inCart.has(c.id)).forEach(c => {
      if (!C.findsCard(c, q)) return;
      const k = saleKey(c);
      if (!groups.has(k)) groups.set(k, { key: k, card: c, n: 0 });
      groups.get(k).n++;
    });
    const list = [...groups.values()].sort((a, b) => a.card.name.localeCompare(b.card.name));
    $('#saleResults').innerHTML = list.slice(0, 40).map(g => `<li class="sale-item">${thumb(g.card)}
      <span class="who"><b>${esc(g.card.name)}${g.n > 1 ? `<span class="cnt">${g.n} in stock</span>` : ''}</b><span>${cardInfo(g.card)}</span></span>
      <span class="gp">${money(g.card.price)}</span>
      <button type="button" class="btn btn-line btn-sm" data-sale-add="${esc(g.key)}" aria-label="Add ${esc(g.card.name)} to the sale">Add</button></li>`).join('')
      + (list.length > 40 ? `<li class="sale-empty">${list.length - 40} more. Type to narrow the list.</li>` : '')
      || `<li class="sale-empty">${q ? 'No cards in stock match that.' : 'No cards in stock.'}</li>`;

    const buyer = $('#saleBuyer').value;
    const held = heldBy(buyer);
    const cartCards = cart.map(x => ({ x, c: C.cards.find(k => k.id === x.id) }));
    const count = held.length + cartCards.length; // shares go to the cards on hold first, then the new ones
    if (bundle != null && (bundleHeld !== idsOf(held) || !count || Math.round(bundle * 100) < count)) bundle = null;
    const shares = bundle != null ? splitTotal(bundle, count) : null;
    const total = shares ? bundle : sum(cartCards, ({ x }) => Number(x.price) || 0) + sum(held, C.claimValue);
    const newHtml = cartCards.length
      ? cartCards.map(({ x, c }, i) => `<li class="sale-item">${thumb(c)}
          <span class="who"><b>${esc(c.name)}</b><span>${cardInfo(c)}</span></span>
          ${shares ? `<span class="gp">${money(shares[held.length + i])}</span>` : `<label class="price"><span class="sr">Price</span>S$<input type="number" min="0" step="0.01" value="${x.price}" data-sale-price="${c.id}"></label>`}
          <button type="button" class="icon-btn" data-sale-remove="${c.id}" aria-label="Remove ${esc(c.name)} from the sale" title="Remove">${C.icon('close')}</button></li>`).join('')
      : '<li class="sale-empty">No cards picked yet. Add cards from the list.</li>';
    const heldHtml = held.length
      ? `<p class="sale-sub">Already on hold for ${esc(held[0].buyer)}</p><ul class="sale-list">${held.map((c, i) => `<li class="sale-item held">${thumb(c)}
          <span class="who"><b>${esc(c.name)}</b><span>${cardInfo(c)} · on hold</span></span><span class="gp">${money(shares ? shares[i] : C.claimValue(c))}</span><span></span></li>`).join('')}</ul>` : '';
    const totalLabel = held.length ? `Total ${cartCards.length ? 'with' : 'for'} ${plural(held.length, 'card', 'cards')} on hold` : 'Total';
    $('#saleCart').innerHTML = `<div class="sale-list-box">
      <p class="sale-sub">In this sale${cartCards.length ? ` (${plural(cartCards.length, 'card', 'cards')})` : ''}</p>
      <ul class="sale-list">${newHtml}</ul>${heldHtml}
      ${count ? `<label class="sale-total"><span>${totalLabel}</span><span class="price">S$<input type="number" id="saleTotal" min="0" step="0.01" inputmode="decimal" value="${total.toFixed(2)}"></span></label>
      <p class="sale-note">${shares ? 'Bundle price, split evenly across the cards. <button type="button" class="link-btn" data-sale-unbundle>Use card prices</button>' : 'For a bundle deal, type your price over the total.'}</p>`
        : `<div class="sale-total"><span>Total</span><span>${money(0)}</span></div>`}</div>`;

    $('#saleBuyers').innerHTML = [...new Set(C.cards.filter(c => c.buyer).map(c => c.buyer))].map(b => `<option value="${esc(b)}">`).join('');
    saleButtons(!cart.length && bundle != null);
  }

  // with no new cards, the buttons save a new total for the cards already on hold
  function saleButtons(totalOnly) {
    $('#saleAdd').disabled = $('#saleBill').disabled = !cart.length && !totalOnly;
    $('#saleAdd').textContent = totalOnly ? 'Save total' : 'Add sale';
    $('#saleBill').textContent = totalOnly ? 'Save total and bill buyer' : 'Add sale and bill buyer';
  }

  function submitSale(thenBill) {
    const typed = $('#saleBuyer').value.trim();
    if (!typed) { toast('Type the buyer name first.'); $('#saleBuyer').focus(); return; }
    const heldCards = heldBy(typed);
    if (bundle != null && bundleHeld !== idsOf(heldCards)) bundle = null;
    const totalOnly = !cart.length && bundle != null && heldCards.length > 0;
    if (!cart.length && !totalOnly) return toast('Add at least one card to the sale first.');
    const buyer = heldCards.length ? heldCards[0].buyer : typed; // keep the spelling already used, so the cards stay together
    const picked = cart.map(x => ({ x, c: C.cards.find(k => k.id === x.id) })).filter(({ c }) => c && (c.status === 'listed' || c.status === 'unlisted'));
    if (!picked.length && !totalOnly) return toast('Those cards are no longer in stock.');
    const count = heldCards.length + picked.length;
    const shares = bundle != null ? splitTotal(bundle, count) : null;
    const bundleId = shares && count > 1 ? `bd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : '';
    const total = shares ? bundle : sum(picked, ({ x }) => Number(x.price) || 0) + sum(heldCards, C.claimValue);
    const setPrice = (c, p) => {
      if (shares || p !== c.price) c.claimPrice = p; else delete c.claimPrice;
      if (bundleId) c.bundle = bundleId; else delete c.bundle;
    };
    if (shares) heldCards.forEach((c, i) => setPrice(c, shares[i])); // the typed total covers what was on hold too
    picked.forEach(({ x, c }, i) => {
      c.status = 'claimed'; c.buyer = buyer; c.claimedAt = isoDaysAgo(0);
      setPrice(c, shares ? shares[heldCards.length + i] : Number(x.price) || 0);
    });
    cart = []; bundle = null; $('#saleBuyer').value = ''; $('#saleSearch').value = '';
    C.save(); C.render();
    toast(totalOnly ? `Total for ${buyer} is now ${money(total)}`
      : `Sale added for ${buyer}: ${plural(picked.length, 'card', 'cards')}${heldCards.length ? ` plus ${heldCards.length} on hold` : ''}, ${money(total)} in all`);
    C.go('claims-open');
    if (thenBill) openBill(buyer);
  }

  function wireSale() {
    $('#saleSearch').addEventListener('input', renderSale);
    $('#saleBuyer').addEventListener('input', renderSale);
    $('#saleResults').addEventListener('click', e => {
      const b = e.target.closest('[data-sale-add]');
      if (!b) return;
      const taken = new Set(cart.map(x => x.id));
      const card = inStockCards().find(c => saleKey(c) === b.dataset.saleAdd && !taken.has(c.id));
      if (card) { cart.push({ id: card.id, price: card.price }); renderSale(); }
    });
    $('#saleCart').addEventListener('click', e => {
      if (e.target.closest('[data-sale-unbundle]')) { bundle = null; renderSale(); return; }
      const r = e.target.closest('[data-sale-remove]');
      if (r) { cart = cart.filter(x => x.id !== r.dataset.saleRemove); renderSale(); }
    });
    // wake the buttons while the total is still being typed, so one click saves it
    $('#saleCart').addEventListener('input', e => { if (e.target.id === 'saleTotal' && !cart.length) saleButtons(parseFloat(e.target.value) > 0); });
    $('#saleCart').addEventListener('change', e => {
      if (e.target.id === 'saleTotal') {
        const typed = e.target.value.trim(), v = Math.round(parseFloat(typed) * 100) / 100;
        const held = heldBy($('#saleBuyer').value);
        if (!typed) bundle = null;
        else if (v > 0 && Math.round(v * 100) >= held.length + cart.length) { bundle = v; bundleHeld = idsOf(held); }
        else toast('Type a total above S$0.');
        renderSale();
        return;
      }
      const p = e.target.closest('[data-sale-price]');
      if (!p) return;
      const x = cart.find(k => k.id === p.dataset.salePrice);
      if (x) x.price = Math.max(0, parseFloat(p.value) || 0);
      renderSale();
    });
    $('#saleClear').addEventListener('click', () => { cart = []; bundle = null; $('#saleBuyer').value = ''; $('#saleSearch').value = ''; renderSale(); });
    $('#saleAdd').addEventListener('click', () => submitSale(false));
    $('#saleBill').addEventListener('click', () => submitSale(true));
  }

  /* ---------- Mode switch ---------- */
  function setMode(m) {
    mode = m;
    renderReview();
  }

  // The Add card page has two tabs: add a card, or add a sale
  function setAddMode(m) {
    const form = $('#addForm');
    form.hidden = m !== 'card';
    $('#salePage').hidden = m !== 'sale';
    // The sale page belongs to Sold, the card page to Inventory: light up the matching tab in the menu
    $$('.rail-btn').forEach(b => { if (b.dataset.view === (m === 'sale' ? 'sold' : 'inventory')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (m === 'sale') {
      $('#pageTitle').textContent = 'Add a sale';
      renderSale();
      $('#saleBuyer').focus();
    } else {
      $('#pageTitle').textContent = form.dataset.title || 'Add a card';
    }
  }

  /* =====================================================================
     Wiring
     ===================================================================== */
  function init() {
    try { $('#tgMe').value = localStorage.getItem(KEY_ME) || ''; } catch (e) { /* ignore */ }

    C.setAddMode = setAddMode;
    $('#pickQ').addEventListener('input', renderPick);
    $('#pickQ').addEventListener('keydown', e => {
      if (e.key === 'Escape') closePick();
      if (e.key === 'Enter') { e.preventDefault(); const first = $('#pickList [data-pickid]'); if (first) choosePick(first.dataset.pickid); }
    });
    $('#pickList').addEventListener('click', e => {
      const b = e.target.closest('[data-pickid], [data-pickclear]');
      if (b) choosePick(b.dataset.pickid || '');
    });
    window.addEventListener('scroll', e => { if ($('#pickPop').hidden || Date.now() - pickOpenedAt < 500) return; const t = e.target; if (t && t.closest && t.closest('#pickPop')) return; closePick(); }, true);
    document.addEventListener('mousedown', e => { if (!$('#pickPop').hidden && !e.target.closest('#pickPop, [data-pickopen]')) closePick(); });
    // Card pictures zoom from app.js (any picture in the app)
    $('#invForm').addEventListener('submit', submitInv);
    $('#invDlg').addEventListener('click', e => { if (e.target.closest('[data-inv-close]') || e.target === $('#invDlg')) $('#invDlg').close(); });
    ['#invQ', '#invGame', '#invLang'].forEach(s => $(s).addEventListener(s === '#invQ' ? 'input' : 'change', () => { clearTimeout(invSuggest.t); invSuggest.t = setTimeout(invSuggest, 250); }));
    $('#invSuggest').addEventListener('click', e => {
      const b = e.target.closest('[data-sug]');
      if (!b || !inv) return;
      const r = invResults[+b.dataset.sug];
      $('#invName').value = r.name; $('#invCode').value = r.code || ''; $('#invGame').value = r.game || $('#invGame').value;
      if (NATIVE_LANGS.includes(r.lang)) $('#invLang').value = r.lang;
      $('#invRarity').value = r.rarity || ''; $('#invSet').value = r.setName || '';
      inv.image = C.safeUrl(r.image) || ''; inv.market = r.priceSgd || 0; inv.priceUrl = r.priceUrl || '';
      if (!inv.photo) $('#invPhoto').innerHTML = inv.image ? `<img src="${esc(inv.image)}" alt="" referrerpolicy="no-referrer">` : $('#invPhoto').innerHTML;
      $$('#invSuggest .sug').forEach(x => x.classList.toggle('on', x === b));
    });
    // the "Pending payment" item under Claims in the left bar
    $('#sub-claims').addEventListener('click', e => { if (e.target.closest('[data-claims="open"]')) C.go('claims-open'); });
    document.addEventListener('crew:view', e => $$('#sub-claims [data-claims]').forEach(b => b.setAttribute('aria-pressed', String(e.detail === 'claims-open'))));
    $('#saleCancel').addEventListener('click', () => { const x = $('#addForm .page-foot [data-close]'); if (x) x.click(); });
    wireSale();
    $('#tgFiles').addEventListener('change', e => { if (e.target.files.length) readChosenFiles(e.target.files); e.target.value = ''; });
    // Review area (delegated: it is re-rendered often)
    const body = $('#claimReviewBody');
    body.addEventListener('click', e => {
      const sell = e.target.closest('[data-sell]'), add = e.target.closest('[data-addsale]');
      if (sell) { const li = sell.closest('.crow'); return sellExtra(+li.dataset.post, +li.dataset.late); }
      if (add) return addSale(+add.closest('.post').dataset.post);
      const ac = e.target.closest('[data-addcard]');
      if (ac) return addCardForBuyer(ac.closest('.bgroup').dataset.gkey);
      const ra = e.target.closest('[data-removeadded]');
      if (ra) { const li = ra.closest('.crow[data-row]'); tg.posts[+li.dataset.post].rows.splice(+li.dataset.row, 1); return renderReview(); }
      const cc = e.target.closest('[data-cancelclaim]'), uc = e.target.closest('[data-uncancel]');
      if (cc || uc) {
        const li = (cc || uc).closest('.crow[data-row]'), row = tg.posts[+li.dataset.post].rows[+li.dataset.row];
        row.cancelled = !!cc; if (cc) { row.include = false; cancelled.add(row.id); } else cancelled.delete(row.id);
        writeJson(KEY_CANCEL, [...cancelled]);
        if (uc) { // bring back the card match it would have had
          const pick = T.rankCards(tg.posts[+li.dataset.post].title, C.cards, pickedIds(), enName)[0];
          if (pick) { row.cardId = pick.card.id; row.include = true; row.price = linePrice(row, pick.card); }
        }
        renderReview();
        return;
      }
      const fc = e.target.closest('[data-flagclaim]'), fd = e.target.closest('[data-flagdismiss]');
      if (fc || fd) { const i = +(fc || fd).closest('[data-flag]').dataset.flag; return fc ? claimFromFlag(i) : dismissFlag(i); }
      const acc = e.target.closest('[data-accept]'), dec = e.target.closest('[data-decline]'), again = e.target.closest('[data-reoffer], [data-undecline]');
      if (acc || dec || again) {
        const li = e.target.closest('.crow[data-row]'), post = tg.posts[+li.dataset.post], row = post.rows[+li.dataset.row];
        return decideOffer(post, row, acc ? 'accepted' : dec ? 'declined' : 'undecided');
      }
      const po = e.target.closest('[data-pickopen]');
      if (po) return openPick(po);
      const db = e.target.closest('[data-donebuyer]');
      if (db) return importTelegram(false, db.closest('.bgroup').dataset.gkey);
      const bb = e.target.closest('[data-billbuyer]');
      if (bb) return billFromReview(bb.closest('.bgroup').dataset.gkey);
      const skip = e.target.closest('[data-skip]'), inv = e.target.closest('[data-addinv]');
      if (skip || inv) {
        const li = e.target.closest('.crow[data-row]');
        const post = tg.posts[+li.dataset.post], row = post.rows[+li.dataset.row];
        if (inv) return openInvDialog(+li.dataset.post, +li.dataset.row);
        row.include = !row.include; renderReview(); return;
      }
      if (e.target.closest('#reviewImport')) importTelegram();
      else if (e.target.closest('#reviewClear')) {
        C.ask({ title: 'Are you sure you want to clear this import?', message: 'The claims you were reviewing will be thrown away. You can import the chat again.', ok: 'Clear it' }).then(yes => { if (yes) { tg = null; renderReview(); } });
      }
    });
    body.addEventListener('change', e => {
      const li = e.target.closest('.crow[data-row]');
      if (!li || !tg) return;
      const post = tg.posts[+li.dataset.post], row = post.rows[+li.dataset.row];
      if (e.target.matches('[data-buyer]')) row.buyer = e.target.value.trim();
      if (e.target.matches('[data-card]')) {
        row.cardId = e.target.value; row.include = !!row.cardId; row.touched = true;
        const card = C.cards.find(c => c.id === row.cardId);
        if (card && !post.price && row.decision !== 'accepted') row.price = card.price;
      }
      if (e.target.matches('[data-copy]')) {
        row.cardId = e.target.value; row.include = true; row.touched = true;
        const card = C.cards.find(c => c.id === row.cardId);
        if (card && (!post.price || row.added) && row.decision !== 'accepted') row.price = card.price;
      }
      if (e.target.matches('[data-price]')) {
        row.price = parseFloat(e.target.value) || 0;
        if (post.unknown && post.named && row.price > 0 && !row.offer) {
          post.price = row.price;
          post.rows.forEach(r => { if (!(r.price > 0)) r.price = row.price; });
          rememberPost(post);
        }
      }
      renderReview();
    });

    // Open claims
    $('#reviewView').addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (b) { reviewView = b.dataset.view; renderReview(); }
    });
    $('#claimsView').addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (b) { claimsView = b.dataset.view; plusFor = ''; renderGroups(); }
    });
    $('#btnBillAll').addEventListener('click', () => openBill(''));
    $('#claimGroups').addEventListener('click', e => {
      const rel = e.target.closest('[data-release]'), msg = e.target.closest('[data-message]'), paid = e.target.closest('[data-paid]'), paidOne = e.target.closest('[data-paidone]');
      const plus = e.target.closest('[data-plus]'), plusOk = e.target.closest('[data-plus-ok]'), plusCancel = e.target.closest('[data-plus-cancel]');
      const more = e.target.closest('[data-moresale]');
      if (more) saleFor(more.dataset.moresale);
      else if (plus) {
        plusFor = plusFor === plus.dataset.plus ? '' : plus.dataset.plus;
        renderGroups();
        const input = $('#claimGroups [data-plus-buyer]');
        if (input) input.focus();
      } else if (plusOk) addExtraClaim(plusOk.dataset.plusOk, $('#claimGroups [data-plus-buyer]').value);
      else if (plusCancel) { plusFor = ''; renderGroups(); }
      else if (rel) {
        const c = C.cards.find(x => x.id === rel.dataset.release);
        c.status = 'listed'; delete c.buyer; delete c.claimedAt; delete c.claimPrice; delete c.bundle; delete c.tgTitle;
        C.save(); C.render(); toast(`${c.name} released`);
      } else if (paidOne) {
        const c = C.cards.find(x => x.id === paidOne.dataset.paidone);
        if (!c) return;
        c.soldPrice = C.claimValue(c); c.status = 'sold'; c.soldAt = isoDaysAgo(0);
        C.save(); C.render(); toast(`${c.name} marked as paid · ${money(c.soldPrice)}`);
      } else if (msg) openBill(msg.dataset.message);
      else if (paid) {
        const list = C.cards.filter(c => c.status === 'claimed' && (c.buyer || 'unknown') === paid.dataset.paid);
        list.forEach(c => { c.soldPrice = C.claimValue(c); c.status = 'sold'; c.soldAt = isoDaysAgo(0); });
        C.save(); C.render(); toast(`${plural(list.length, 'card', 'cards')} marked as paid · ${money(sum(list, c => c.soldPrice))}`);
      }
    });

    $('#claimGroups').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('[data-plus-buyer]')) { e.preventDefault(); addExtraClaim(plusFor, e.target.value); }
      else if (e.key === 'Escape' && e.target.matches('[data-plus-buyer]')) { plusFor = ''; renderGroups(); }
    });
    setupDrop();

    // Message dialog
    const dlg = $('#billDlg');
    dlg.addEventListener('click', async e => {
      if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
      const qr = e.target.closest('[data-copyqr]');
      if (qr) return copyQrPicture(qr);
      const copy = e.target.closest('[data-copy]');
      if (copy) {
        try { await copyText($('textarea', copy.closest('.bill-card')).value); toast('Bill copied'); dlg.close(); }
        catch (err) { toast('Copy failed. Select the text and copy it yourself.'); }
      }
    });
    ['#billIntro', '#billPay', '#billEnd'].forEach(s => $(s).addEventListener('input', refreshBill));
    $('#billCopyAll').addEventListener('click', async () => {
      const all = $$('#billList textarea').map(t => t.value.trim()).filter(Boolean).join('\n\n——————\n\n');
      try { await copyText(all); toast('Bills copied'); $('#billDlg').close(); } catch (err) { toast('Copy failed. Select the text and copy it yourself.'); }
    });
    $('#billSets').addEventListener('click', e => {
      const b = e.target.closest('[data-set]');
      if (!b) return;
      billSet = b.dataset.set;
      syncBillSet();
    });
    $('#billReset').addEventListener('click', () => {
      bill = { pay: DEAL_TEXT, sets: JSON.parse(JSON.stringify(DEFAULT_SETS)) };
      writeJson(KEY_BILL, bill);
      if (window.CrewSync) window.CrewSync.touch();
      syncBillSet(); regenerateMessages();
      toast('Wording reset');
    });
  }

  C.views.push({
    key: 'claims',
    init,
    render() { renderKpis(); renderGroups(); renderReview(); renderSale(); },
    reset() { try { localStorage.removeItem('crew-claims-imported-v1'); localStorage.removeItem(KEY_POSTS); localStorage.removeItem(KEY_CANCEL); cancelled = new Set(); localStorage.removeItem(KEY_OFFERS); offerChoices = {}; localStorage.removeItem(KEY_DISMISS); dismissed = new Set(); } catch (e) { /* ignore */ } tg = null; cart = []; },
  });
})();
