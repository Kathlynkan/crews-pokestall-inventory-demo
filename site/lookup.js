/* Card lookup from public card databases (no scraping, no API keys):
   - Pokémon: https://api.pokemontcg.io  (set, number, rarity, image, TCGplayer / Cardmarket prices)
   - One Piece: https://optcgapi.com     (set, card number, rarity, image, market price)
   Prices come back in US$ or EUR and are converted to S$ with a live rate (falls back to an estimate). */
(function (root) {
  'use strict';

  const PK_API = 'https://api.pokemontcg.io/v2/cards';
  // One Piece searches go through this site's /optcg (see functions/optcg): the card site's 'not found' answer cannot be
  // read by the browser directly. The local preview has no server functions, so it asks the card site itself.
  const OP_API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'https://optcgapi.com/api' : '/optcg';
  const OP_JP_IMG = 'https://www.onepiece-cardgame.com/images/cardlist/card';
  const OP_TC_IMG = 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card'; // official Traditional Chinese prints
  // Limitless TCG's picture store has English and Japanese One Piece prints and, unlike Bandai's sites, allows other websites to show them
  const OP_LIM = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece';
  // Bandai's sites forbid showing their pictures on other websites, so the live site hands them back through /img (see functions/img.js)
  const viaSite = u => (typeof location !== 'undefined' && location.protocol === 'https:' ? `${location.origin}/img?u=${encodeURIComponent(u)}` : u);
  const FX_API = 'https://api.frankfurter.dev/v1/latest?from=USD&to=SGD,EUR';
  const TCGDEX_BASE = 'https://api.tcgdex.net/v2';
  const tcgdex = lang => `${TCGDEX_BASE}/${lang}`;
  // Languages you can search in. TCGdex covers many Pokémon languages; One Piece pictures come from the official site.
  const LANGS = {
    pk: [['en', 'English'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ko', 'Korean']],
    op: [['en', 'English'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ko', 'Korean']],
  };
  // Anything else (typed under "Others") is not in any free database
  const NATIVE = ['en', 'ja', 'ko', 'zh', 'zh-tw', 'zh-cn'];
  const FALLBACK = { sgdPerUsd: 1.29, sgdPerEur: 1.5, live: false };

  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const round2 = n => Math.round(n * 100) / 100;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // Run fn over items with at most `n` requests in flight, keeping the order of the results.
  async function mapLimit(items, n, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return out;
  }

  /* ---------- Network ---------- */
  async function getJson(url, { timeout = 20000, retries = 1 } = {}) {
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
      try {
        const res = await fetch(url, ctl ? { signal: ctl.signal } : {});
        if (timer) clearTimeout(timer);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } catch (e) {
        if (timer) clearTimeout(timer);
        last = e;
        if (attempt < retries) await sleep(1000 * (attempt + 1));
      }
    }
    const err = new Error(last && last.name === 'AbortError'
      ? 'The card database took too long to answer. Try again in a moment.'
      : "Couldn't reach the card database. Check your connection and try again.");
    err.cause = last;
    throw err;
  }

  let ratesPromise = null;
  function rates() {
    if (!ratesPromise) {
      ratesPromise = getJson(FX_API, { timeout: 8000, retries: 0 }).then(d => {
        const sgd = d && d.rates && d.rates.SGD, eur = d && d.rates && d.rates.EUR;
        if (!(sgd > 0)) return FALLBACK;
        return { sgdPerUsd: sgd, sgdPerEur: eur > 0 ? sgd / eur : FALLBACK.sgdPerEur, live: true, date: d.date };
      }).catch(() => FALLBACK);
    }
    return ratesPromise;
  }

  /* ---------- Rarity: map database wording to the codes used in the app ---------- */
  function mapRarity(label) {
    const r = norm(label);
    if (!r) return 'R';
    // One Piece: DON!! cards, Leader, promo and treasure rares have their own badges
    if (/^don( card)?s?$/.test(r)) return 'DON';
    if (/^(l|leader)$/.test(r)) return 'L';
    if (/^(p|pr|promo|promotion)$/.test(r)) return 'Promo';
    if (/^(tr|treasure rare)$/.test(r)) return 'TR';
    if (/^sp( card)?$/.test(r)) return 'SP';
    // Pokémon: "Special Art Rare" (Japanese) is a special illustration rare; "Art Rare" is an illustration rare
    if (/special (illustration|art)|\bsir\b|\bsar\b/.test(r)) return 'SAR';
    if (/illustration|\bart rare\b|\bar\b/.test(r)) return 'AR';
    if (/hyper|secret|rainbow|gold|\bur\b|\bhr\b/.test(r)) return 'SEC';
    if (/ultra|vmax|vstar|full art|\bsr\b|super rare|triple rare/.test(r)) return 'SR';
    if (/double rare|holo.*\b(v|ex|gx)\b|\bex\b|\brr\b/.test(r)) return 'RR';
    if (/uncommon|\buc\b/.test(r)) return 'UC';
    if (/common|^c$/.test(r)) return 'C';
    if (/^(sec|sr|r|uc|c|sar|ar|rr)$/.test(r)) return r.toUpperCase();
    if (/\bpromo\b/.test(r)) return 'Promo';
    return 'R';
  }

  /* ---------- Normalisers (shared shape for both games) ---------- */
  function normalizeOnePiece(row, fx, lang = 'en') {
    const raw = String(row.card_name || '');
    const m = raw.match(/^(.*?)\s*\((?:[A-Za-z0-9]+-)?(\d+)\)\s*(.*)$/);
    const base = (m ? m[1] : raw).trim();
    const variant = m ? m[3].replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim() : '';
    const code = String(row.card_set_id || '').toUpperCase();
    const jp = lang === 'ja';
    const tc = lang === 'zh' || lang === 'zh-tw' || lang === 'zh-cn';
    const otherLang = lang !== 'en';
    const pic = row.card_image_id || code;
    const lim = l => (code ? `${OP_LIM}/${code.split('-')[0]}/${pic}_${l}.webp` : '');
    // optcgapi only has English-version prices, so a Japanese card gets the official Japanese picture and no price
    const usd = otherLang ? null : (Number(row.market_price) || Number(row.inventory_price) || null);
    return {
      game: 'op', setId: String(row.set_id || ''), source: jp ? 'optcgapi.com + limitlesstcg.com' : tc ? 'optcgapi.com + official Asia site' : 'optcgapi.com', lang,
      name: variant ? `${base} (${variant})` : base, baseName: base, variant,
      code, number: code.split('-')[1] || '', setCode: String(row.set_id || '').replace('-', ''), setName: row.set_name || '',
      rarityLabel: row.rarity || '', rarity: mapRarity(row.rarity),
      image: jp ? lim('JP') : tc ? viaSite(`${OP_TC_IMG}/${pic}.png`) : (row.card_image || lim('EN')),
      // used if the first picture does not load
      imageAlt: tc ? lim('EN') : jp ? viaSite(`${OP_JP_IMG}/${pic}.png`) : '',
      // every other place this picture may be, tried in order if the first does not load
      imageFallbacks: [...new Set([tc ? lim('EN') : jp ? viaSite(`${OP_JP_IMG}/${pic}.png`) : '', row.card_image, lim('EN'), lim('JP')].filter(Boolean))],
      priceUrl: '', priceUsd: usd,
      priceSgd: usd != null && fx ? round2(usd * fx.sgdPerUsd) : null,
      priceNote: jp ? 'No Japanese price here. Use the PriceCharting link.'
        : tc ? 'No price for this language. The picture is the official Traditional Chinese print. Use the PriceCharting link.'
        : otherLang ? 'No price for this language. The picture is the English print (same art). Use the PriceCharting link, or add your own photo.'
        : (usd != null ? 'Market price' : ''),
    };
  }

  const PK_VARIANTS = ['holofoil', 'reverseHolofoil', 'normal', '1stEditionHolofoil', '1stEditionNormal', 'unlimitedHolofoil', 'unlimitedNormal'];
  function pokemonPrice(card, fx) {
    const tp = card.tcgplayer && card.tcgplayer.prices;
    if (tp) {
      const keys = PK_VARIANTS.filter(k => tp[k]).concat(Object.keys(tp).filter(k => !PK_VARIANTS.includes(k)));
      for (const k of keys) {
        const p = tp[k] && (tp[k].market || tp[k].mid);
        if (p > 0) return { usd: p, sgd: fx ? round2(p * fx.sgdPerUsd) : null, note: `TCGplayer market, ${k.replace(/([A-Z])/g, ' $1').toLowerCase()}` };
      }
    }
    const cm = card.cardmarket && card.cardmarket.prices;
    const eur = cm && (cm.trendPrice || cm.averageSellPrice);
    if (eur > 0) return { usd: null, eur, sgd: fx ? round2(eur * fx.sgdPerEur) : null, note: 'Cardmarket trend price (EUR)' };
    return { usd: null, sgd: null, note: '' };
  }

  function normalizePokemon(card, fx) {
    const set = card.set || {};
    const setCode = set.ptcgoCode || String(set.id || '').toUpperCase();
    const price = pokemonPrice(card, fx);
    return {
      game: 'pk', source: 'pokemontcg.io', lang: 'en',
      name: card.name || '', baseName: card.name || '', variant: '',
      code: setCode && card.number ? `${setCode}-${card.number}` : String(card.id || '').toUpperCase(),
      number: String(card.number || ''), setCode, setName: set.name || '',
      rarityLabel: card.rarity || '', rarity: mapRarity(card.rarity),
      image: (card.images && (card.images.small || card.images.large)) || '', imageLarge: (card.images && card.images.large) || '',
      imageFallbacks: card.images && card.images.small && card.images.large ? [card.images.large] : [],
      priceUrl: (card.tcgplayer && card.tcgplayer.url) || (card.cardmarket && card.cardmarket.url) || '',
      priceUsd: price.usd, priceSgd: price.sgd, priceNote: price.note,
    };
  }

  /* ---------- TCGdex (Pokémon): pictures plus TCGplayer and Cardmarket prices ---------- */
  function tcgdexPrice(card, fx) {
    const p = card.pricing || {};
    const tp = p.tcgplayer;
    if (tp) {
      const keys = Object.keys(tp).filter(k => tp[k] && typeof tp[k] === 'object');
      const order = ['holofoil', 'normal', 'reverse-holofoil', '1st-edition-holofoil', '1st-edition-normal'];
      for (const k of order.filter(o => keys.includes(o)).concat(keys.filter(o => !order.includes(o)))) {
        const v = tp[k].marketPrice || tp[k].midPrice;
        if (v > 0) return { usd: v, sgd: fx ? round2(v * fx.sgdPerUsd) : null, note: `TCGplayer market, ${k.replace(/-/g, ' ')}`, url: tp[k].productId ? `https://www.tcgplayer.com/product/${tp[k].productId}` : '' };
      }
    }
    const cm = p.cardmarket;
    const eur = cm && (cm.trend || cm.avg);
    if (eur > 0) return { usd: null, sgd: fx ? round2(eur * fx.sgdPerEur) : null, note: 'Cardmarket trend price (EUR)', url: '' };
    return { usd: null, sgd: null, note: '', url: '' };
  }

  // TCGdex serves each picture in a few sizes and formats, and Limitless has most Japanese cards at a path made from the set and number
  function tcgdexFallbacks(card, lang, number) {
    const out = [];
    if (card.image) out.push(`${card.image}/low.png`, `${card.image}/high.webp`, `${card.image}/high.png`, `${card.image}/low.jpg`);
    const set = card.set && card.set.id;
    if (lang === 'ja' && set && /^\d+$/.test(number)) {
      const root = `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/${encodeURIComponent(set)}/${encodeURIComponent(set)}_${number}_R_JP`;
      out.push(`${root}_SM.png`, `${root}.png`);
    }
    return out;
  }

  function normalizeTcgdex(card, fx, abbrev, lang = 'en') {
    const set = card.set || {};
    const setCode = abbrev || (lang === 'en' ? String(set.id || '').toUpperCase() : String(set.id || ''));
    const number = String(card.localId || '').replace(/^0+(?=\d)/, '');
    const price = tcgdexPrice(card, fx);
    return {
      game: 'pk', source: 'tcgdex.net', lang,
      name: card.name || '', baseName: card.name || '', variant: '',
      code: setCode && number ? `${setCode}-${number}` : String(card.id || '').toUpperCase(),
      number, setCode, setName: set.name || '',
      rarityLabel: card.rarity || '', rarity: mapRarity(card.rarity),
      image: card.image ? `${card.image}/low.webp` : '', imageLarge: card.image ? `${card.image}/high.webp` : '',
      imageFallbacks: tcgdexFallbacks(card, lang, number),
      priceUrl: price.url, priceUsd: price.usd, priceSgd: price.sgd,
      priceNote: price.note || (lang !== 'en' ? 'No price for this language. Use the PriceCharting link.' : ''),
    };
  }

  const isAscii = t => /^[\x00-\x7F]+$/.test(String(t || ''));
  // "Charizard ex" -> "ex": Japanese, Chinese and Korean card names keep this ending in Latin letters
  const suffixOf = t => { const m = String(t || '').trim().toLowerCase().match(/\b(vmax|vstar|gx|ex|v)$/); return m ? m[1] : ''; };
  const stripSuffix = t => String(t || '').replace(/\s*\b(vmax|vstar|gx|ex|v)$/i, '').trim();

  // English name -> Pokédex number(s), so the same Pokémon can be found in any language
  const dexCache = new Map();
  async function dexIdsFor(q) {
    const name = stripSuffix(q) || q;
    const key = name.toLowerCase();
    if (dexCache.has(key)) return dexCache.get(key);
    let ids = [];
    try {
      const brief = (await getJson(`${TCGDEX_BASE}/en/cards?name=${encodeURIComponent(name)}`, { retries: 1 })) || [];
      const pick = brief.filter(b => b.image && !/\/tcgp\//.test(b.image))
        .sort((a, b) => (String(b.name).toLowerCase() === key) - (String(a.name).toLowerCase() === key)).slice(0, 3);
      const details = await mapLimit(pick, 3, b => getJson(`${TCGDEX_BASE}/en/cards/${b.id}`, { retries: 1 }).catch(() => null));
      ids = [...new Set(details.filter(Boolean).flatMap(d => d.dexId || []))];
    } catch (e) { /* fall back to a name search in the card's own language */ }
    dexCache.set(key, ids);
    return ids;
  }

  const abbrevCache = new Map();
  async function tcgdexAbbrev(setId, lang) {
    const key = `${lang}/${setId}`;
    if (abbrevCache.has(key)) return abbrevCache.get(key);
    let ab = '';
    try {
      const d = await getJson(`${tcgdex(lang)}/sets/${encodeURIComponent(setId)}`, { retries: 1 });
      ab = (d && d.abbreviation && (d.abbreviation.official || d.abbreviation.normal)) || '';
    } catch (e) { /* fall back to the set id */ }
    abbrevCache.set(key, ab);
    return ab;
  }

  async function searchTcgdex(query, limit, fx, lang = 'en') {
    const q = query.trim();
    const base = tcgdex(lang);
    let cards = [];
    if (looksLikeCode(q)) {
      const [setPart, numRaw] = splitCode(q);
      const nums = [...new Set([numRaw, numRaw.padStart(3, '0')])];
      const setForms = [...new Set([setPart, setPart.toLowerCase(), setPart.toUpperCase()])];
      let card = null;
      for (const sf of setForms) { for (const n of nums) { card = await getJson(`${base}/cards/${sf}-${n}`, { retries: 1 }); if (card) break; } if (card) break; }
      if (!card) {
        const sets = await getJson(`${base}/sets?abbreviation.official=${encodeURIComponent(setPart.toUpperCase())}`, { retries: 1 });
        const id = Array.isArray(sets) && sets[0] && sets[0].id;
        if (id) for (const n of nums) { card = await getJson(`${base}/cards/${id}-${n}`, { retries: 1 }); if (card) break; }
      }
      cards = card && !/\/tcgp\//.test(card.image || '') ? [card] : [];
    } else {
      let brief = [];
      // Typing an English name in another language: find the Pokédex number, then every print of it in that language
      if (lang !== 'en' && isAscii(q)) {
        const dex = await dexIdsFor(q);
        if (dex.length) {
          const lists = await mapLimit(dex.slice(0, 2), 2, d => getJson(`${base}/cards?dexId=eq:${d}`, { retries: 1 }).catch(() => null));
          brief = lists.filter(Array.isArray).flat();
          // The newest Japanese cards have no Pokédex number yet, so they are missing from that list. Search the
          // Japanese name too (the shortest one found), and keep a card only when the name stands alone: ニャース
          // brings in "アローラ ニャース" and "ニャースex", but a longer name like ミュウツー is not Mew.
          if (lang === 'ja' && brief.length) {
            const species = brief.map(b => String(b.name || '')).filter(Boolean).sort((a, b) => a.length - b.length)[0];
            const more = species ? await getJson(`${base}/cards?name=${encodeURIComponent(species)}`, { retries: 1 }).catch(() => null) : null;
            if (Array.isArray(more)) {
              const have = new Set(brief.map(b => b.id)), KATA = /[ァ-ヺー]/;
              brief = brief.concat(more.filter(b => {
                if (have.has(b.id)) return false;
                const at = String(b.name || '').indexOf(species);
                return at >= 0 && !KATA.test(b.name[at - 1] || '') && !KATA.test(b.name[at + species.length] || '');
              }));
            }
          }
          const suf = suffixOf(q);
          if (suf) brief = brief.filter(b => String(b.name).toLowerCase().includes(suf));
        }
      }
      if (!brief.length) brief = (await getJson(`${base}/cards?name=${encodeURIComponent(q)}`, { retries: 1 })) || [];
      const lc = q.toLowerCase();
      // Skip digital-only "TCG Pocket" cards: they have no real card price
      const ranked = brief.filter(b => !/\/tcgp\//.test(b.image || ''))
        .sort((a, b) => ((String(b.name).toLowerCase() === lc) - (String(a.name).toLowerCase() === lc)) || (!!b.image - !!a.image));
      // Cards with a picture come first; a few places are kept for the ones without (the newest cards), so they are not cut off
      // Most Japanese cards have no picture in this list, so the newest sets go first: a new card is the one most likely to be missing from the saved database
      const era = id => (/^(M\d|MC|MF)/i.test(id) ? 0 : /^SV/i.test(id) ? 1 : /^SM/i.test(id) ? 3 : /^S\d|^S[A-Z]/i.test(id) ? 2 : /^XY/i.test(id) ? 4 : /^BW/i.test(id) ? 5 : 6);
      const pick = lang === 'en' ? ranked.slice(0, Math.min(limit, 18))
        : [...ranked.filter(b => b.image).slice(0, 24), ...ranked.filter(b => !b.image).sort((x, y) => era(String(x.id)) - era(String(y.id))).slice(0, 48)];
      const details = await mapLimit(pick, 6, b => getJson(`${base}/cards/${b.id}`, { retries: 1 }).catch(() => null));
      cards = details.filter(Boolean);
    }
    const abbrevs = await mapLimit(cards, 4, c => tcgdexAbbrev((c.set && c.set.id) || '', lang));
    const out = cards.map((c, i) => normalizeTcgdex(c, fx, abbrevs[i], lang));
    if (lang === 'ja') await fillJapanesePictures(cards, out, base).catch(() => { /* pictures are a bonus */ });
    if (lang === 'ja' || lang === 'en') await fillFromTcgplayer(out, cards.map((c, i) => (lang === 'ja' ? (c.set && c.set.id) : out[i].setCode) || ''), lang === 'ja' ? 85 : 3).catch(() => { /* pictures are a bonus */ });
    return out;
  }

  /* ---------- Last resort for a missing picture: TCGplayer ----------
     Its catalogue (read through this site's /tcgcsv helper) has a picture for nearly every printed card. A card is matched by its
     set code and card number, so a picture is only used when both agree. */
  // One TCGplayer product per card number: when a number also has pattern prints ("(Poke Ball Pattern)", "(Mirror Holofoil)"), the plain print is the card
  const plainProduct = (list, n) => {
    const hits = list.filter(p => p.n === n);
    if (hits.length === 1) return hits[0];
    const plain = hits.filter(p => !/\)\s*$/.test(String(p.name || '')));
    return plain.length === 1 ? plain[0] : null;
  };
  async function fillFromTcgplayer(out, setIds, cat) {
    const need = out.map((o, i) => (o.image ? -1 : i)).filter(i => i >= 0);
    if (!need.length || typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return;
    const sets = [...new Set(need.map(i => setIds[i]).filter(Boolean))].slice(0, 6);
    await mapLimit(sets, 3, async set => {
      const list = await getJson(`${location.origin}/tcgcsv?cat=${cat}&set=${encodeURIComponent(set)}`, { retries: 1, timeout: 25000 }).catch(() => null);
      if (!Array.isArray(list) || !list.length) return;
      for (const i of need) {
        if (setIds[i] !== set || out[i].image) continue;
        const n = parseInt(out[i].number, 10);
        // the name must agree: two sets can share a set code
        const mine = window.CrewCatalog ? list.filter(p => window.CrewCatalog.sameCard(p.name, out[i].name)) : list;
        const hit = Number.isFinite(n) && String(n) === String(out[i].number) ? plainProduct(mine, n) : null;
        if (!hit) continue;
        out[i].image = `https://tcgplayer-cdn.tcgplayer.com/product/${hit.id}_200w.jpg`;
        out[i].imageLarge = `https://tcgplayer-cdn.tcgplayer.com/product/${hit.id}_in_1000x1000.jpg`;
        out[i].imageNote = 'Picture from TCGplayer';
      }
    });
  }

  /* ---------- Japanese Pokémon pictures TCGdex does not have ----------
     First Limitless TCG's picture store, then the official Japanese Pokémon Card site, which has every card. Its search is reached through /pkjp on this site.
     A card is matched by name and set: the set's cards with that name are lined up by card number on both
     sides, and only used when both sides have the same count, so a picture is never attached to the wrong card. */
  const PKJP = 'https://www.pokemon-card.com';
  // Limitless TCG keeps a scan of most Japanese cards at a path made from the set code and card number
  // (small file first: about 50 KB against several MB for the full scan). Check the picture really exists before using it.
  const LIMITLESS_JP = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc';
  const imageExists = url => new Promise(res => {
    const im = new Image(); const t = setTimeout(() => { im.src = ''; res(false); }, 8000);
    im.onload = () => { clearTimeout(t); res(true); }; im.onerror = () => { clearTimeout(t); res(false); };
    im.referrerPolicy = 'no-referrer'; im.src = url;
  });
  async function fillJapanesePictures(cards, out, base) {
    let need = out.map((o, i) => (o.image ? -1 : i)).filter(i => i >= 0);
    if (!need.length) return;
    await mapLimit(need, 6, async i => {
      const set = cards[i].set && cards[i].set.id, n = parseInt(String(cards[i].localId || '').replace(/\D/g, ''), 10);
      if (!set || !Number.isFinite(n)) return;
      const root = `${LIMITLESS_JP}/${encodeURIComponent(set)}/${encodeURIComponent(set)}_${n}_R_JP`;
      if (await imageExists(`${root}_SM.png`)) { out[i].image = `${root}_SM.png`; out[i].imageLarge = `${root}.png`; out[i].imageNote = 'Picture from limitlesstcg.com'; }
    });
    need = need.filter(i => !out[i].image);
    if (!need.length) return;
    // Still missing: ask the official Japanese Pokémon Card site (needs this site's /pkjp helper)
    if (typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return;
    const names = [...new Set(need.map(i => out[i].name))].slice(0, 4);
    const setOf = id => String(id || '').slice(0, String(id || '').lastIndexOf('-')).toLowerCase();
    const numOf = b => { const n = parseInt(b.localId, 10); return Number.isNaN(n) ? Infinity : n; };
    await mapLimit(names, 2, async name => {
      const [off, brief] = await Promise.all([
        getJson(`${location.origin}/pkjp?q=${encodeURIComponent(name)}`, { retries: 1, timeout: 25000 }).catch(() => null),
        getJson(`${base}/cards?name=${encodeURIComponent(name)}`, { retries: 1 }).catch(() => null),
      ]);
      if (!Array.isArray(off) || !Array.isArray(brief)) return;
      for (const i of need.filter(k => out[k].name === name)) {
        const sid = setOf(cards[i].id);
        const official = off.filter(o => o.set.toLowerCase() === sid).sort((a, b) => a.id - b.id);
        const ours = brief.filter(b => b.name === name && setOf(b.id) === sid).sort((a, b) => numOf(a) - numOf(b));
        if (!official.length || official.length !== ours.length) continue;
        const k = ours.findIndex(b => b.id === cards[i].id);
        if (k < 0) continue;
        out[i].image = out[i].imageLarge = PKJP + official[k].file;
        out[i].imageNote = 'Picture from pokemon-card.com';
      }
    });
  }

  /* ---------- Queries ---------- */
  const looksLikeCode = q => /^[A-Za-z]{1,5}\d{0,3}[A-Za-z]?[- ]\d{1,3}[A-Za-z]?$/.test(q.trim());
  const splitCode = q => { const m = q.trim().match(/^([A-Za-z0-9.]+)[- ](\d{1,3}[A-Za-z]?)$/); return m ? [m[1], m[2]] : null; };

  function pokemonQuery(query) {
    const code = looksLikeCode(query) && splitCode(query);
    if (code) {
      const set = code[0].replace(/[^A-Za-z0-9.]/g, ''), num = code[1].replace(/^0+(?=\d)/, '');
      return `(set.ptcgoCode:${set} OR set.id:${set.toLowerCase()}) number:${num}`;
    }
    const words = String(query).split(/\s+/).map(w => w.replace(/[^A-Za-z0-9'\-]/g, '')).filter(Boolean);
    return words.map(w => `name:${w}*`).join(' ');
  }

  const PK_FIELDS = 'id,name,number,rarity,images,set,tcgplayer,cardmarket';

  async function searchPokemon(query, limit, fx) {
    const q = pokemonQuery(query);
    if (!q) return [];
    const url = `${PK_API}?q=${encodeURIComponent(q)}&pageSize=${limit}&orderBy=-set.releaseDate&select=${PK_FIELDS}`;
    const data = await getJson(url, { timeout: 25000, retries: 3 });
    return ((data && data.data) || []).map(c => normalizePokemon(c, fx));
  }

  async function searchOnePiece(query, limit, fx, lang = 'en') {
    const q = query.trim();
    let rows = [];
    if (looksLikeCode(q)) {
      const [set, num] = splitCode(q);
      const id = encodeURIComponent(`${set}-${num.padStart(3, '0')}`.toUpperCase());
      rows = (await getJson(`${OP_API}/sets/card/${id}/`)) || (await getJson(`${OP_API}/decks/card/${id}/`)) || [];
    } else {
      const enc = encodeURIComponent(q);
      // The site answers "not found" (null here) when no card has that name, which is just no results. Only when
      // neither list could be read at all is it a connection problem.
      const FAILED = {};
      const [a, b] = await Promise.all([
        getJson(`${OP_API}/sets/filtered/?card_name=${enc}`).catch(() => FAILED),
        getJson(`${OP_API}/decks/filtered/?card_name=${enc}`).catch(() => FAILED),
      ]);
      if (a === FAILED && b === FAILED) throw new Error("Couldn't reach the card database. Check your connection and try again.");
      rows = [].concat(Array.isArray(a) ? a : [], Array.isArray(b) ? b : []);
    }
    return rows.slice(0, limit).map(r => normalizeOnePiece(r, fx, lang));
  }

  // source: 'ptcg' (pokemontcg.io, default) or 'tcgdex'. If pokemontcg.io does not answer, TCGdex is used instead.
  // Languages other than English always use TCGdex (Pokémon) or the official site pictures (One Piece).
  const foldText = t => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  // The online databases match a typed word anywhere inside a name, so "bomb" also brings Ribombee. Keep a card only when each typed
  // word starts a word in its name, set or code. Only English results are checked (other languages have native names), and a card code is not.
  async function search(game, query, opts = {}) {
    const out = await searchOnline(game, query, opts);
    const q = String(query || '').trim();
    const toks = looksLikeCode(q) ? [] : foldText(q).split(' ').filter(t => /^[a-z]+$/.test(t));
    if (!toks.length || !Array.isArray(out.results)) return out;
    const keep = r => {
      if (r.lang && r.lang !== 'en' && !r.englishPrint) return true;
      const text = ' ' + foldText([r.name, r.baseName, r.variant, r.setName, r.setCode, r.code].join(' '));
      return toks.every(t => text.includes(' ' + t));
    };
    const results = out.results.filter(keep);
    return { ...out, results, english: out.english === undefined ? out.english : Math.min(out.english, results.length) };
  }

  async function searchOnline(game, query, { limit = 24, source = 'ptcg', lang = 'en' } = {}) {
    const q = String(query || '').trim();
    const fx = await rates();
    if (!q) return { results: [], fx };
    // A language typed under "Others": use the English prints (same art) and save them under that language
    if (!NATIVE.includes(lang)) {
      const base = await search(game, q, { limit, source, lang: 'en' });
      base.results.forEach(r => {
        r.lang = lang; r.englishPrint = true; r.priceUsd = null; r.priceSgd = null;
        r.priceNote = 'English print (same art). No price for this language. Check the card number against your card.';
      });
      return { results: base.results, fx, english: base.results.length };
    }
    if (game === 'op') return { results: await searchOnePiece(q, limit, fx, lang), fx };
    if (lang !== 'en') {
      // "Chinese" looks in both Traditional and Simplified
      // Only cards printed in the language you picked: English prints are not added in, even when few cards are found
      const results = lang === 'zh'
        ? (await Promise.all(['zh-tw', 'zh-cn'].map(l => searchTcgdex(q, limit, fx, l).catch(() => [])))).flat()
        : await searchTcgdex(q, limit, fx, lang);
      return { results, fx, english: 0 };
    }
    if (source === 'tcgdex') return { results: await searchTcgdex(q, limit, fx, lang), fx };
    // pokemontcg.io sometimes answers with nothing at all, so an empty answer is tried on TCGdex too, not only an error
    let first = null;
    try {
      const results = await searchPokemon(q, limit, fx);
      if (results.length) return { results, fx };
    } catch (e) { first = e; }
    try {
      return { results: await searchTcgdex(q, limit, fx, 'en'), fx, fallback: 'tcgdex' };
    } catch (e2) { if (first) throw first; return { results: [], fx }; }
  }

  // Links to check a card's price on other sites. PriceCharting has no free data feed and blocks
  // automated requests, so it is a search link for you to open, not something the app reads.
  function priceLinks(c) {
    // PriceCharting only knows English names: a Japanese, Chinese or Korean Pokémon name is searched in English when it can be put that way
    const local = String(c.baseName || c.name || '').replace(/\s*\(.*?\)/g, '').trim();
    let english = '';
    try { english = root.CrewCatalog && root.CrewCatalog.englishName ? root.CrewCatalog.englishName(local) : ''; } catch (e) { /* keep the name as it is */ }
    const name = english || local;
    const langWord = { ja: 'japanese', ko: 'korean', zh: 'chinese', 'zh-tw': 'chinese', 'zh-cn': 'chinese', th: 'thai', id: 'indonesian' }[c.lang]
      || (String(c.lang || '').length > 3 && c.lang !== 'other' ? String(c.lang).toLowerCase() : '');
    const gameWord = c.gameWord || (c.game === 'op' ? 'one piece' : c.game === 'pk' ? 'pokemon' : '');
    // PriceCharting writes a card as "Marill #45" in a set like "Pokemon Obsidian Flames": searching that way lands on the card itself.
    // But one word it doesn't have (a set name of ours, or a number without its set) finds nothing, and it then shows a loose list of
    // other cards. So the set and number go in only when PriceCharting has the set, under its own name for it; otherwise the search is
    // by name alone, which lists every print of that card there to pick from.
    let pcSet = '';
    try { pcSet = c.game !== 'op' && root.CrewCatalog && root.CrewCatalog.pcSet ? root.CrewCatalog.pcSet(c) : ''; } catch (e) { /* search by name */ }
    const setWords = String(pcSet).replace(/%27/g, "'").replace(/^pokemon-(?:(?:japanese|chinese|korean)-)?/, '').replace(/-/g, ' ');
    const no = String(c.number || '').replace(/^0+(?=\d)/, '');
    // One Piece cards are named by their full code there ("OP05-119"), Pokémon by "#number"
    const which = c.game === 'op' && c.code ? String(c.code).toUpperCase() : setWords && no ? `#${no}` : '';
    // a name not in English letters is left out when the set and number find the card without it
    const q = [gameWord, langWord, setWords, setWords && which && !english && /[^\x20-\x7e]/.test(local) ? '' : name, which].filter(Boolean).join(' ');
    // the card's own PriceCharting page when its set and English name are known; otherwise the search above
    let direct = '';
    try { direct = root.CrewCatalog && root.CrewCatalog.pcLink ? root.CrewCatalog.pcLink(c) : ''; } catch (e) { /* use the search */ }
    const links = [{ label: 'PriceCharting', url: direct || `https://www.pricecharting.com/search-products?q=${encodeURIComponent(q)}&type=prices` }];
    if (/^https:\/\//i.test(c.priceUrl || '')) {
      links.push({ label: /tcgplayer/i.test(c.priceUrl) ? 'TCGplayer' : /cardmarket/i.test(c.priceUrl) ? 'Cardmarket' : 'Price page', url: c.priceUrl });
    }
    return links;
  }

  // Find one card by code (and check the name looks right) so prices and images can be refreshed.
  async function lookupCard(game, code, name, lang = 'en') {
    const { results } = await search(game, code, { limit: 12, lang });
    const want = norm(String(name).replace(/\s*\(.*?\)/g, ''));
    const wantVariant = norm((String(name).match(/\((.*?)\)/) || [])[1] || '');
    const named = results.filter(r => r.code.toUpperCase() === String(code).toUpperCase() || game === 'pk');
    const ok = named.filter(r => {
      const n = norm(r.baseName);
      return !want || n.includes(want) || want.includes(n);
    });
    // Same printing if the name says which (for example "Alternate Art"), otherwise the plain version
    return (wantVariant && ok.find(r => norm(r.variant).includes(wantVariant))) || ok.find(r => !r.variant) || ok[0] || null;
  }

  const api = { tcgdexFallbacks, norm, mapRarity, normalizeOnePiece, normalizePokemon, normalizeTcgdex, tcgdexPrice, pokemonPrice, pokemonQuery, looksLikeCode, splitCode, priceLinks, search, lookupCard, rates, LANGS, isAscii, suffixOf, stripSuffix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CrewLookup = api;
})(typeof window !== 'undefined' ? window : globalThis);
