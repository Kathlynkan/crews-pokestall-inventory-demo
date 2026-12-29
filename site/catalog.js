/* A copy of the card databases kept on this device, so Look up can search instantly and offline.
   - Pokémon (English, Japanese, Chinese, Korean): TCGdex lists every card in one request per language
   - One Piece: optcgapi.com lists every card in two requests
   - Pokémon names in every language: PokeAPI's species name table, so "Pikachu" also finds ピカチュウ
   Only the words and picture links are saved (about 30 MB). Pictures stay online and your browser keeps the ones it has shown.
   Prices are never saved: they change daily, so Look up still fetches them live and adds them to the saved results. */
(function (root) {
  'use strict';
  const TC = 'https://api.tcgdex.net/v2';
  const OPAPI = 'https://optcgapi.com/api';
  const SPECIES = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv';
  const LIMITLESS_ROOT = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com';
  const LIMITLESS_JP = `${LIMITLESS_ROOT}/tpc`;
  const PK_LANGS = ['en', 'ja', 'zh-tw', 'zh-cn', 'ko'];
  const LANG_NAME = { en: 'English', ja: 'Japanese', 'zh-tw': 'Traditional Chinese', 'zh-cn': 'Simplified Chinese', ko: 'Korean' };
  const DB_NAME = 'crew-catalog', STORE = 'cards', META = 'meta';
  const L = () => root.CrewLookup;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- storage ---------- */
  function openDb() {
    return new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('This browser cannot save the card database.'));
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore(STORE, { keyPath: 'k' }); d.createObjectStore(META, { keyPath: 'k' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

  let metaCache; // undefined = not read yet, null = nothing saved
  async function getMeta() {
    if (metaCache !== undefined) return metaCache;
    try { const db = await openDb(); metaCache = (await reqP(db.transaction(META).objectStore(META).get('meta'))) || null; db.close(); }
    catch (e) { metaCache = null; }
    return metaCache;
  }

  /* ---------- download ---------- */
  async function fetchJson(url, { timeout = 60000, tries = 3, init = {} } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
      try {
        const res = await fetch(url, { signal: ctl.signal, ...init });
        clearTimeout(t);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } catch (e) { clearTimeout(t); last = e; if (i < tries - 1) await sleep(1200 * (i + 1)); }
    }
    throw last || new Error('Request failed');
  }
  async function mapLimit(items, n, fn) {
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  }

  // pokemon_species_id,local_language_id,name,genus   (1 and 11 Japanese, 3 Korean, 4 Traditional Chinese, 9 English, 12 Simplified Chinese)
  function parseSpecies(text) {
    const map = new Map();
    for (const line of text.split('\n')) {
      const m = line.match(/^(\d+),(\d+),("(?:[^"]|"")*"|[^,]*),/);
      if (!m) continue;
      const id = +m[1], lang = +m[2], name = m[3].replace(/^"|"$/g, '').replace(/""/g, '"');
      if (![1, 11, 3, 4, 9, 12].includes(lang) || !name) continue;
      const s = map.get(id) || { en: '', ja: [], ko: [], tw: [], cn: [] };
      if (lang === 9) s.en = name; else if (lang === 3) s.ko.push(name); else if (lang === 4) s.tw.push(name); else if (lang === 12) s.cn.push(name); else s.ja.push(name);
      map.set(id, s);
    }
    return [...map.values()].filter(s => s.en);
  }

  async function pokemonLang(lang, from, to, progress, out) {
    const at = f => from + (to - from) * f, name = LANG_NAME[lang];
    progress(at(0), `Pokémon ${name}: downloading the card list…`);
    const cards = await fetchJson(`${TC}/${lang}/cards`, { timeout: 240000, tries: 3 });
    if (!Array.isArray(cards) || !cards.length) throw new Error(`The Pokémon ${name} list came back empty.`);
    const sets = (await fetchJson(`${TC}/${lang}/sets`, { tries: 3 })) || [];
    const setName = new Map(sets.map(s => [s.id, s.name]));
    progress(at(0.4), `Pokémon ${name}: set codes…`);
    const abbr = new Map();
    let doneSets = 0;
    await mapLimit(sets, 6, async s => {
      const d = await fetchJson(`${TC}/${lang}/sets/${encodeURIComponent(s.id)}`, { tries: 2 }).catch(() => null);
      abbr.set(s.id, (d && d.abbreviation && (d.abbreviation.official || d.abbreviation.normal)) || '');
      progress(at(0.4 + 0.3 * (++doneSets / sets.length)), `Pokémon ${name}: set codes (${doneSets} of ${sets.length})…`);
    });
    progress(at(0.7), `Pokémon ${name}: rarities…`);
    const rar = new Map();
    const list = (await fetchJson(`${TC}/${lang}/rarities`, { tries: 2 }).catch(() => [])) || [];
    await mapLimit(list.filter(r => r && r !== 'None'), 4, async r => {
      const b = await fetchJson(`${TC}/${lang}/cards?rarity=${encodeURIComponent('eq:' + r)}`, { timeout: 120000, tries: 2 }).catch(() => null);
      (b || []).forEach(c => rar.set(c.id, r));
    });
    for (const c of cards) {
      if (c.image && /\/tcgp\//.test(c.image)) continue; // digital-only Pocket cards have no real card price
      const local = String(c.localId || '');
      const setId = c.id.endsWith('-' + local) ? c.id.slice(0, c.id.length - local.length - 1) : c.id.split('-')[0];
      out.push({ k: `pk|${lang}|${c.id}`, g: 'pk', l: lang, id: c.id, n: c.name || '', no: local, s: setId, sa: abbr.get(setId) || '', sn: setName.get(setId) || '', im: c.image || '', r: rar.get(c.id) || '' });
    }
  }

  async function onePiece(out) {
    const [a, b, d] = await Promise.all([fetchJson(`${OPAPI}/allSetCards/`, { timeout: 120000 }), fetchJson(`${OPAPI}/allSTCards/`, { timeout: 120000 }).catch(() => null), fetchJson(`${OPAPI}/allDonCards/`, { timeout: 120000 }).catch(() => null)]);
    // DON!! cards have no card code, so each gets one made from its number: DON-184
    const dons = (Array.isArray(d) ? d : []).map(r => { const num = String(r.card_image_id || '').match(/(\d+)$/); return num && r.card_name ? { ...r, rarity: r.rarity || 'DON!!', card_set_id: `DON-${num[1].padStart(3, '0')}`, set_name: r.set_name || 'DON!! cards', set_id: r.set_id || 'DON-OTHER' } : null; }).filter(Boolean);
    const rows = [].concat(Array.isArray(a) ? a : [], Array.isArray(b) ? b : [], dons);
    if (!rows.length) throw new Error('empty');
    rows.forEach((r, i) => out.push({ k: `op|${i}`, g: 'op', row: {
      card_name: r.card_name, card_set_id: r.card_set_id, card_image_id: r.card_image_id, card_image: r.card_image, rarity: r.rarity,
      set_name: r.set_name, set_id: r.set_id, market_price: r.market_price, inventory_price: r.inventory_price } }));
    return rows.length;
  }

  let running = false;
  async function save(out, species, metaFields, setsMeta) {
    const db = await openDb();
    const tx = db.transaction([STORE, META], 'readwrite');
    const st = tx.objectStore(STORE);
    st.clear();
    for (const rec of out) st.put(rec);
    const meta = { k: 'meta', ...metaFields };
    tx.objectStore(META).put(meta);
    tx.objectStore(META).put({ k: 'species', list: species });
    if (setsMeta) tx.objectStore(META).put({ k: 'sets', pk: setsMeta });
    await txDone(tx);
    db.close();
    metaCache = meta; idx = null; setsCache = undefined;
    loadPc();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* optional */ }
  }

  // The snapshot that ships with the site (catalog/, built by scripts/build-catalog.mjs). Fetched once, then kept on this device.
  async function installSnapshot(man, progress = () => {}) {
    const get = async (name, f) => { const d = await fetchJson(`catalog/${name}.json?v=${man.v}`, { timeout: 120000, tries: 3 }); if (!d) throw new Error(`catalog/${name}.json is missing`); progress(f, 'Getting the card database ready…'); return d; };
    const out = [], counts = {}, setsMeta = {};
    let f = 5;
    for (const l of PK_LANGS) {
      const d = await get(`pk-${l}`, f += 14);
      setsMeta[l] = d.sets;
      for (const r of d.rows) {
        const info = d.sets[r[3]] || ['', ''];
        out.push({ k: `pk|${l}|${r[0]}`, g: 'pk', l, id: r[0], n: r[1], no: r[2], s: r[3], sa: info[0], sn: info[1], im: r[4], r: r[5], p: r[6] || 0 });
      }
      counts[l] = d.rows.length;
    }
    let op = [];
    try { op = await get('op', 90); } catch (e) { /* Pokémon still works without it */ }
    op.forEach((r, i) => out.push({ k: `op|${i}`, g: 'op', row: { card_name: r[0], card_set_id: r[1], card_image_id: r[2], card_image: r[3], rarity: r[4], set_name: r[5], set_id: r[6], market_price: r[7], inventory_price: r[8] } }));
    counts.op = op.length;
    // One Piece set release dates and pictures (the Sets page)
    try { setsMeta.op = await get('op-sets', 92); } catch (e) { /* sets are then listed by booster number */ }
    let species = [];
    try { species = await get('species', 96); } catch (e) { /* English names still work */ }
    progress(98, 'Saving on this device…');
    await save(out, species, { at: man.v, counts, snapshot: man.v }, setsMeta);
    progress(100, 'Done');
  }

  // This device should take the site's snapshot when it has none, an older one, or a copy with clearly fewer cards in some
  // language. A live download where a card site did not fully answer is newer than the snapshot but has fewer cards, and the
  // date alone would keep it for good.
  function needsSnapshot(meta, man) {
    if (!meta) return true;
    if (meta.at < man.v) return true;
    const have = meta.counts || {}, ship = man.counts || {};
    return Object.keys(ship).some(l => (Number(have[l]) || 0) < 0.9 * (Number(ship[l]) || 0));
  }
  const manifest = () => fetchJson(`catalog/manifest.json?t=${Date.now()}`, { timeout: 15000, tries: 1, init: { cache: 'no-store' } });

  // Runs by itself when the site opens: if the site has a newer or fuller card snapshot than this device, get it quietly in the background
  let autoPromise = null;
  function auto(progress = () => {}) {
    if (autoPromise) return autoPromise;
    autoPromise = (async () => {
      if (running) return false;
      try {
        const man = await manifest();
        if (!man || !man.v) return false;
        if (!needsSnapshot(await getMeta(), man)) return false;
        running = true;
        try { await installSnapshot(man, progress); } finally { running = false; }
        return true;
      } catch (e) { return false; }
      finally { autoPromise = null; }
    })();
    return autoPromise;
  }

  async function download(progress = () => {}) {
    if (running) throw new Error('A download is already running.');
    running = true;
    try {
      const out = [], notes = [];
      progress(1, 'Pokémon names in every language…');
      let species = [];
      try { const res = await fetch(SPECIES); if (res.ok) species = parseSpecies(await res.text()); } catch (e) { /* English names still work */ }
      if (!species.length) notes.push('Pokémon names in other languages could not be downloaded, so typing an English name will not find Japanese, Chinese or Korean cards.');
      const plan = { en: [3, 52], ja: [52, 74], 'zh-tw': [74, 82], 'zh-cn': [82, 85], ko: [85, 88] };
      for (const l of PK_LANGS) await pokemonLang(l, plan[l][0], plan[l][1], progress, out);
      let opCount = 0;
      progress(88, 'One Piece: downloading every card…');
      try { opCount = await onePiece(out); } catch (e) { notes.push("One Piece could not be downloaded this time (its card database did not answer). Press Download again to retry; the Pokémon cards are saved either way."); }
      progress(93, 'Saving on this device…');
      const counts = { op: opCount };
      PK_LANGS.forEach(l => { counts[l] = out.filter(r => r.g === 'pk' && r.l === l).length; });
      await save(out, species, { at: Date.now(), counts });
      progress(100, 'Done');
      return { counts, notes };
    } finally { running = false; }
  }

  async function clear() {
    const db = await openDb();
    const tx = db.transaction([STORE, META], 'readwrite');
    tx.objectStore(STORE).clear(); tx.objectStore(META).clear();
    await txDone(tx); db.close();
    metaCache = null; idx = null; setsCache = undefined;
  }

  /* ---------- search ---------- */
  // Lower-case, drop Latin accents, keep letters, numbers and kana / kanji so Japanese, Chinese and Korean names still compare
  const fold = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const stripZeros = n => String(n || '').replace(/^0+(?=\d)/, '').toLowerCase();

  let idx = null;
  async function index() {
    if (idx) return idx;
    const db = await openDb();
    const all = await reqP(db.transaction(STORE).objectStore(STORE).getAll());
    const sp = await reqP(db.transaction(META).objectStore(META).get('species'));
    db.close();
    const next = { pk: {}, op: [], species: ((sp && sp.list) || []).map(s => ({ ...s, f: fold(s.en) })) };
    next.words = new Set(next.species.flatMap(s => s.f.split(' ')));
    for (const r of all) {
      // r.f = the card's name, r.h = its set (code, id, name) so "pikachu BW" or "charizard 151" can narrow by set
      if (r.g === 'pk') {
        r.f = fold(r.n); r.h = fold(`${r.sa} ${r.s} ${r.sn}`);
        // the set's short code, its id, and the id with spaces and zero padding taken out (sv03.5 -> sv35), plus its name
        const id = fold(r.s), idc = id.replace(/ /g, '');
        const pt = String(r.s || '').toLowerCase().replace(/\./g, 'pt').replace(/([a-z])0+(?=\d)/g, '$1');
        r.sk = [fold(r.sa), id, idc, idc.replace(/([a-z])0+(?=\d)/g, '$1'), pt].filter(Boolean); r.sf = fold(r.sn);
        (next.pk[r.l] || (next.pk[r.l] = [])).push(r);
      } else {
        r.f = fold(r.row.card_name); r.h = fold(`${r.row.card_set_id} ${r.row.set_id} ${r.row.set_name}`);
        r.sk = [fold(r.row.set_id).replace(/ /g, '')].filter(Boolean); r.sf = fold(r.row.set_name);
        next.op.push(r);
      }
    }
    idx = next;
    return idx;
  }

  function pkRow(r, fx, builtAt) {
    const number = stripZeros(r.no);
    const setCode = r.sa || (r.l === 'en' ? String(r.s).toUpperCase() : r.s);
    // "L:SV2a/SV2a_1" = a Limitless picture (small file first); anything else is a TCGdex picture address
    if (r.im && r.im.startsWith('L:')) {
      const root = `${LIMITLESS_JP}/${r.im.slice(2)}_R_JP`;
      const lrr = L(), usd = r.p > 0 ? r.p : null;
      return {
        game: 'pk', source: 'your saved card database', lang: r.l, local: true,
        name: r.n, baseName: r.n, variant: '', code: setCode && number ? `${setCode}-${number}` : String(r.id).toUpperCase(),
        number, setCode, setName: r.sn || '', rarityLabel: r.r || '', rarity: lrr.mapRarity(r.r),
        image: `${root}_SM.png`, imageLarge: `${root}.png`, imageFallbacks: [`${root}.png`],
        priceUrl: '', priceUsd: usd, priceSgd: usd != null && fx ? Math.round(usd * fx.sgdPerUsd * 100) / 100 : null,
        priceNote: usd != null ? `Price from limitlesstcg.com, as of ${new Date(builtAt || Date.now()).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}` : 'No saved price. A live one is added when available; otherwise use the PriceCharting link.',
      };
    }
    // "T:" = Limitless English picture, "P:" = pokemontcg.io picture, "J:" = the Japanese print's picture (Chinese and Korean cards share the art)
    if (r.im && /^[TPJ]:/.test(r.im)) {
      const kind = r.im[0], p = r.im.slice(2), lr = L();
      const urls = kind === 'T' ? [`${LIMITLESS_ROOT}/tpci/${p}_R_EN_SM.png`, `${LIMITLESS_ROOT}/tpci/${p}_R_EN.png`]
        : kind === 'J' ? [`${LIMITLESS_JP}/${p}_R_JP_SM.png`, `${LIMITLESS_JP}/${p}_R_JP.png`]
          : [`https://images.pokemontcg.io/${p}.png`];
      return {
        game: 'pk', source: 'your saved card database', lang: r.l, local: true, altPrint: kind === 'J' ? 'Japanese' : '', englishPrint: false,
        name: r.n, baseName: r.n, variant: '', code: setCode && number ? `${setCode}-${number}` : String(r.id).toUpperCase(),
        number, setCode, setName: r.sn || '', rarityLabel: r.r || '', rarity: lr.mapRarity(r.r),
        image: urls[0], imageLarge: urls[urls.length - 1], imageFallbacks: urls.slice(1), priceUrl: '', priceUsd: null, priceSgd: null,
        priceNote: kind === 'J' ? 'Japanese print of the same card (same art).' : '',
      };
    }
    // "U:<address>" = a full picture address (cards added from TCGplayer's catalogue); the id "tcg-<product>" gives the card's own TCGplayer page
    if (r.im && r.im.startsWith('U:')) {
      const url = r.im.slice(2), pid = String(r.id).match(/^tcg-(\d+)$/);
      return {
        game: 'pk', source: 'TCGplayer catalogue', lang: r.l, local: true,
        name: r.n, baseName: r.n, variant: '', code: setCode && number ? `${setCode}-${number}` : setCode ? `${setCode}-${r.n}` : String(r.id).toUpperCase(),
        number, setCode, setName: r.sn || '', rarityLabel: r.r || '', rarity: L().mapRarity(r.r),
        image: url, imageLarge: url.replace('_200w.jpg', '_in_1000x1000.jpg'), imageFallbacks: [],
        priceUrl: pid ? `https://www.tcgplayer.com/product/${pid[1]}` : '', priceUsd: null, priceSgd: null, priceNote: '',
      };
    }
    // "E:<picture base>" = the picture of the English twin (old Japanese sets that have no picture of their own)
    if (r.im && r.im.startsWith('E:')) {
      const base = r.im.slice(2);
      return {
        game: 'pk', source: 'your saved card database', lang: r.l, local: true, englishPrint: true, altPrint: 'English',
        name: r.n, baseName: r.n, variant: '', code: setCode && number ? `${setCode}-${number}` : String(r.id).toUpperCase(),
        number, setCode, setName: r.sn || '', rarityLabel: r.r || '', rarity: L().mapRarity(r.r),
        image: `${base}/low.webp`, imageLarge: `${base}/high.webp`, imageFallbacks: L().tcgdexFallbacks({ image: base, set: { id: r.s } }, 'en', number),
        priceUrl: '', priceUsd: null, priceSgd: null,
        priceNote: 'English print of the same card (same art). No saved price. Check the card number against your card.',
      };
    }
    let image = r.im ? `${r.im}/low.webp` : '';
    // English: pokemontcg.io has most cards at images.pokemontcg.io/<set>/<number>.png (TCGdex's "sv08" is their "sv8")
    const ptcg = r.l === 'en' && r.s && number ? `https://images.pokemontcg.io/${encodeURIComponent(String(r.s).replace(/^([a-z]+)0+(?=\d)/i, '$1'))}/${encodeURIComponent(number)}.png` : '';
    if (!image && ptcg) image = ptcg;
    // Japanese cards TCGdex has no picture for: Limitless keeps most of them at a path made from the set and number
    if (!image && r.l === 'ja' && /^\d+$/.test(number)) image = `${LIMITLESS_JP}/${encodeURIComponent(r.s)}/${encodeURIComponent(r.s)}_${number}_R_JP_SM.png`;
    const lr = L();
    return {
      game: 'pk', source: 'your saved card database', lang: r.l, local: true,
      name: r.n, baseName: r.n, variant: '',
      code: setCode && number ? `${setCode}-${number}` : String(r.id).toUpperCase(),
      number, setCode, setName: r.sn || '',
      rarityLabel: r.r || '', rarity: lr.mapRarity(r.r),
      image, imageLarge: r.im ? `${r.im}/high.webp` : image,
      imageFallbacks: lr.tcgdexFallbacks({ image: r.im, set: { id: r.s } }, r.l, number).concat(ptcg && r.im ? [ptcg] : []).filter(u => u !== image),
      priceUrl: '', priceUsd: null, priceSgd: null,
      priceNote: r.l === 'en' ? 'Live price loading…' : 'No price for this language. Use the PriceCharting link.',
    };
  }

  // A search word matches a card if it is in the card's name, in its set (code or name), or is its card number
  // A typed word has to be the start of a word in the name: "bomb" finds Bombirdier and Venture Bomb, not Ribombee
  // (letters hidden inside another word). Numbers, set codes and non-Latin names still match anywhere.
  const wordHas = (text, t) => (/^[a-z]+$/.test(t) ? (' ' + text).includes(' ' + t) : text.includes(t));
  const has = (r, t) => wordHas(r.f, t) || wordHas(r.h, t) || (/^\d+$/.test(t) && r.g === 'pk' && stripZeros(r.no) === t);
  // Best first: exact name, then names that start with the words that are in the name, then the rest; cards with a picture first
  function rank(list, toks, natives = [], firstWord = false) {
    const score = r => {
      const label = fold(toks.filter(t => r.f.includes(t)).join(' '));
      if (firstWord && label && r.f.split(' ')[0] === label) return 0;
      return label && r.f === label ? 0 : ((label && r.f.startsWith(label)) || natives.some(n => r.f.startsWith(n))) ? 1 : 2;
    };
    return list.map(r => [score(r), r]).sort((a, b) => (a[0] - b[0]) || (!!(b[1].im || b[1].row) - !!(a[1].im || a[1].row))).map(x => x[1]);
  }

  async function search(game, query, { lang = 'en', limit = 60, setId = '' } = {}) {
    const q = String(query || '').trim();
    if (!q && !setId) return { results: [] };
    const ix = await index(), lr = L(), fx = await lr.rates(), builtAt = ((await getMeta()) || {}).at;
    const code = lr.looksLikeCode(q) && lr.splitCode(q);
    // A whole set: the query is exactly a set's code (OBF, sv3pt5, OP05) or its name (Obsidian Flames). Cards are listed by number.
    const qf = fold(q), qc = qf.replace(/ /g, '');
    const inSet = setId ? (r => (r.g === 'op' ? String(r.row.set_id || '') : r.s) === setId)
      : (r => !!qf && (r.sf === qf || (r.sk || []).includes(qf) || (r.sk || []).includes(qc)));
    const numKey = r => { const n = parseInt(stripZeros(r.no), 10); return Number.isFinite(n) ? n : 1e9; };
    const byNumber = (a, b) => (numKey(a) - numKey(b)) || String(a.no).localeCompare(String(b.no), 'en', { numeric: true });
    // "Mew" is a Pokémon and also the code of the 151 set: a Pokémon's name wins, and its set cards are still in the list
    const isPokemon = !!ix.species.some(sp => sp.f === qf);
    if (game === 'op') {
      let rows;
      const isDon = r => /^DON-/.test(String(r.row.card_set_id));
      const setRows = (!setId && code && !/^(op|st|eb|prb)[- ]?\d{1,2}$/i.test(q)) ? [] : ix.op.filter(inSet).sort((a, b) => (isDon(a) - isDon(b)) || String(a.row.card_set_id).localeCompare(String(b.row.card_set_id), 'en', { numeric: true }) || String(a.row.card_name).localeCompare(String(b.row.card_name)));
      if (setRows.length) {
        const results = setRows.slice(0, limit).map(r => {
          const x = lr.normalizeOnePiece(r.row, fx, lang);
          x.local = true; x.source = 'your saved card database';
          if (x.priceUsd != null) x.priceNote = 'Saved price. Checking the live one…';
          return x;
        });
        return { results, fx, setFirst: true, setLabel: `${setRows[0].row.set_name} (${String(setRows[0].row.set_id).replace('-', '')})` };
      }
      if (code) {
        const id = `${code[0]}-${code[1].padStart(3, '0')}`.toUpperCase();
        rows = ix.op.filter(r => String(r.row.card_set_id).toUpperCase() === id);
      } else {
        const toks = fold(q).split(' ').filter(Boolean);
        rows = rank(ix.op.filter(r => toks.every(t => has(r, t))), toks, [], true);
        // typing just "DON" means the DON!! cards, ahead of characters whose names start with Don
        if (toks.length === 1 && toks[0] === 'don') rows = [...rows.filter(isDon), ...rows.filter(r => !isDon(r))];
      }
      const results = rows.slice(0, limit).map(r => {
        const x = lr.normalizeOnePiece(r.row, fx, lang);
        x.local = true; x.source = 'your saved card database';
        if (x.priceUsd != null) x.priceNote = 'Saved price. Checking the live one…';
        return x;
      });
      return { results, fx };
    }
    const langs = lang === 'zh' ? ['zh-tw', 'zh-cn'] : [lang];
    let rows = [], setRows = [];
    for (const l of langs) {
      const pool = ix.pk[l] || [];
      if (setId || (!code && !isPokemon)) setRows = setRows.concat(pool.filter(inSet).sort(byNumber));
      if (setId) continue;
      if (code) {
        const n = stripZeros(code[1]), set = code[0].toLowerCase();
        rows = rows.concat(pool.filter(r => stripZeros(r.no) === n && (String(r.sa).toLowerCase() === set || String(r.s).toLowerCase() === set)));
        continue;
      }
      const suf = lr.suffixOf(q), base = lr.stripSuffix(q) || q, toks = fold(base).split(' ').filter(Boolean);
      let natives = [], setToks = [];
      let hit = r => toks.every(t => has(r, t)) && (!suf || r.f.includes(suf));
      if (l !== 'en' && lr.isAscii(q)) {
        // English words that start a Pokémon's name are the name; any other word ("BW", "151", "sv") narrows by set
        const isName = t => [...ix.words].some(w => w.startsWith(t));
        const nameToks = toks.filter(isName);
        setToks = toks.filter(t => !isName(t));
        const key = { ja: 'ja', ko: 'ko', 'zh-tw': 'tw', 'zh-cn': 'cn' }[l];
        if (nameToks.length) natives = ix.species.filter(s => { const w = s.f.split(' '); return nameToks.every(t => w.some(x => x.startsWith(t))) || w.every(x => nameToks.includes(x)); }).slice(0, 12).flatMap(s => s[key] || []).map(fold).filter(Boolean);
        hit = r => (natives.some(n => r.f.includes(n)) || nameToks.every(t => wordHas(r.f, t))) && setToks.every(t => has(r, t)) && (!suf || r.f.includes(suf));
      }
      rows = rows.concat(rank(pool.filter(hit), toks, natives));
    }
    if (setRows.length) {
      // Only the set's own cards, in card-number order, with what the set is called
      const first = setRows[0];
      return { results: setRows.slice(0, limit).map(r => pkRow(r, fx, builtAt)), fx, total: setRows.length, setFirst: true, setLabel: `${first.sn}${first.sa ? ` (${first.sa})` : ''}` };
    }
    return { results: rows.slice(0, limit).map(r => pkRow(r, fx, builtAt)), fx, total: rows.length };
  }

  /* Every set in the saved database, newest first: { id, lang, code, name, date, logo, total }.
     Release dates and logos come with the site's card snapshot; without them (an older copy) sets are listed by name. */
  let setsCache; // undefined = not read yet
  async function setsMeta() {
    if (setsCache !== undefined) return setsCache;
    try { const db = await openDb(); const m = await reqP(db.transaction(META).objectStore(META).get('sets')); db.close(); setsCache = (m && m.pk) || null; }
    catch (e) { setsCache = null; }
    return setsCache;
  }
  async function setList(game, lang = 'en') {
    const ix = await index();
    // newest first; on the same day the bigger set (the main expansion) before its promos and decks; sets with no date last
    const newest = (a, b) => (!a.date - !b.date) || String(b.date).localeCompare(String(a.date)) || (b.total - a.total) || String(b.id).localeCompare(String(a.id), 'en', { numeric: true });
    const meta = (await setsMeta()) || {};
    if (game === 'op') {
      const opMeta = meta.op || {};
      const m = new Map();
      for (const r of ix.op) {
        const id = String(r.row.set_id || '');
        if (!id) continue;
        let s = m.get(id);
        // the official site names some boosters with their extra booster too (OP-14 is "OP14-EB04")
        const key = id.toUpperCase().replace(/-/g, '');
        if (!s) { const info = opMeta[key] || (/\d$/.test(key) && opMeta[Object.keys(opMeta).find(k => k.startsWith(key) && /^[A-Z]/.test(k.slice(key.length)))]) || []; m.set(id, s = { id, lang: 'en', code: id.replace('-', ''), name: r.row.set_name || id, date: info[2] || '', logo: info[3] || '', nums: new Set() }); }
        s.nums.add(String(r.row.card_set_id || '').toUpperCase());
      }
      // newest first by release date (from the official site); sets it doesn't list: boosters (newest number first), then extra and premium boosters, starter decks, the rest
      const kind = id => { const k = ['OP', 'EB', 'PRB', 'ST'].indexOf((String(id).toUpperCase().match(/^[A-Z]+/) || [''])[0]); return k < 0 ? 9 : k; };
      const no = id => parseInt((String(id).match(/\d+/) || ['0'])[0], 10);
      return [...m.values()].map(({ nums, ...s }) => ({ ...s, total: nums.size }))
        .sort((a, b) => (!a.date - !b.date) || String(b.date).localeCompare(String(a.date)) || (kind(a.id) - kind(b.id)) || (no(b.id) - no(a.id)) || String(a.id).localeCompare(String(b.id)));
    }
    const out = [], ids = new Set();
    for (const l of lang === 'zh' ? ['zh-tw', 'zh-cn'] : [lang]) {
      const seen = new Map();
      for (const r of ix.pk[l] || []) {
        let s = seen.get(r.s);
        if (!s) seen.set(r.s, s = { id: r.s, lang: l, sa: r.sa, sn: r.sn, nums: new Set() });
        s.nums.add(stripZeros(r.no));
      }
      for (const s of seen.values()) {
        if (ids.has(s.id)) continue; // the Simplified Chinese database repeats some Traditional Chinese sets
        ids.add(s.id);
        const info = (meta[l] || {})[s.id] || [];
        out.push({ id: s.id, lang: l, code: info[0] || s.sa || (/^tcg\d+$/.test(s.id) ? '' : s.id), name: info[1] || s.sn || s.id, date: info[2] || '', logo: info[3] || '', total: Math.max(+info[4] || 0, s.nums.size) });
      }
    }
    return out.sort(newest);
  }

  // The booster id (OP-04) of a One Piece set from its name, for cards saved before the booster was kept with them
  async function opSetId(name) {
    const ix = await index(), key = fold(name);
    const hit = key ? ix.op.find(r => r.sf === key) : null;
    return hit ? String(hit.row.set_id || '') : '';
  }

  // How many cards a saved set has, and whether they are numbered 1..N with none missing (used to line up another site's list)
  async function setInfo(lang, setCode) {
    const ix = await index(), key = fold(setCode);
    const rows = (ix.pk[lang] || []).filter(r => (r.sk || []).includes(key));
    const nums = rows.map(r => parseInt(r.no, 10));
    const contiguous = rows.length > 0 && nums.every(Number.isFinite) && new Set(nums).size === nums.length && Math.min(...nums) === 1 && Math.max(...nums) === nums.length;
    return { count: rows.length, contiguous };
  }

  // Put live prices (and anything the saved copy lacks) onto the saved results, then add live results the saved copy did not have
  function merge(saved, live) {
    const lr = L();
    const key = r => [r.game, r.lang || 'en', String(r.code).toUpperCase(), r.game === 'op' ? lr.norm(r.baseName || r.name) : ''].join('|');
    const liveMap = new Map();
    (live || []).forEach(r => { const k = key(r); if (!liveMap.has(k)) liveMap.set(k, r); });
    const used = new Set();
    const out = saved.map(r => {
      const l = liveMap.get(key(r));
      if (!l) return r.game === 'pk' && r.lang === 'en' ? { ...r, priceNote: '' } : r;
      used.add(key(r));
      const livePrice = l.priceSgd != null;
      return { ...r, priceUrl: l.priceUrl || r.priceUrl, priceUsd: livePrice ? l.priceUsd : r.priceUsd, priceSgd: livePrice ? l.priceSgd : r.priceSgd, priceNote: livePrice ? l.priceNote : r.priceNote,
        rarityLabel: l.rarityLabel || r.rarityLabel, rarity: l.rarityLabel ? l.rarity : r.rarity,
        image: r.image || l.image, imageAlt: r.imageAlt || l.imageAlt, priceNoteLive: true,
        imageFallbacks: [...new Set([...(r.imageFallbacks || []), l.image, l.imageAlt, ...(l.imageFallbacks || [])].filter(u => u && u !== (r.image || l.image)))] };
    });
    (live || []).forEach(r => { if (!used.has(key(r))) { used.add(key(r)); out.push(r); } });
    return out;
  }

  /* ---------- the panel on the Look up page ---------- */
  const nf = n => Number(n).toLocaleString('en-SG');
  function describe(meta) {
    if (!meta) return 'Loading the card database…';
    const c = meta.counts || {};
    const pk = PK_LANGS.reduce((t, l) => t + (c[l] || 0), 0);
    return `${nf(pk)} Pokémon and ${nf(c.op || 0)} One Piece cards`;
  }
  let ui = { set() {}, show() {} };
  function wire() {
    const box = document.getElementById('lookupDb');
    if (!box) return;
    const status = document.getElementById('dbStatus'), go = document.getElementById('dbGo'), bar = document.getElementById('dbBar');
    const show = async () => { status.textContent = describe(await getMeta()); };
    ui = {
      show,
      set(pct, text) { bar.hidden = pct >= 100; bar.value = pct; status.textContent = `${text} (${Math.round(pct)}%)`; },
    };
    go.addEventListener('click', async () => {
      go.disabled = true; bar.hidden = false; bar.value = 0;
      try {
        // The site's ready-made copy has every card; asking each card site live can come back short when one of them is slow
        const man = await manifest().catch(() => null);
        if (man && man.v && !running) {
          running = true;
          try { await installSnapshot(man, (pct, text) => ui.set(pct, text)); } finally { running = false; }
          await show();
        } else {
          const { notes } = await download((pct, text) => ui.set(pct, text));
          await show();
          if (notes.length) status.textContent += ' ' + notes.join(' ');
        }
      } catch (e) {
        status.textContent = `The refresh stopped: ${e && e.message ? e.message : 'something went wrong'}. Nothing was changed. Try again.`;
      } finally { go.disabled = false; bar.hidden = true; }
    });
    show();
  }
  /* ---------- A card's own page on PriceCharting ----------
     Its address is <set>/<English card name>-<number>, e.g. pokemon-obsidian-flames/charizard-ex-125 or
     one-piece-romance-dawn/monkeydluffy-op01-024. Each set's address comes with the card snapshot; Japanese, Chinese and Korean
     Pokémon names are turned into English with the species name table. Kept in memory so links are made at once. */
  let pc = null;
  async function loadPc() {
    try {
      const db = await openDb();
      const store = db.transaction(META).objectStore(META);
      const [sets, sp] = await Promise.all([reqP(store.get('sets')), reqP(store.get('species'))]);
      db.close();
      const next = { set: new Map(), op: new Map(), en: new Map() };
      for (const [l, list] of Object.entries((sets && sets.pk) || {})) {
        if (l === 'op') { for (const [k, v] of Object.entries(list || {})) if (v && v[4]) next.op.set(k, v[4]); continue; }
        for (const lk of new Set([l, l.startsWith('zh') ? 'zh' : l])) {
          for (const [id, info] of Object.entries(list || {})) {
            if (!info || !info[5]) continue;
            for (const k of [id, info[0]]) if (k && !next.set.has(`${lk}|c|${String(k).toLowerCase()}`)) next.set.set(`${lk}|c|${String(k).toLowerCase()}`, info[5]);
            if (info[1]) next.set.set(`${lk}|n|${fold(info[1])}`, info[5]);
          }
        }
      }
      for (const s of (sp && sp.list) || []) for (const k of ['ja', 'ko', 'tw', 'cn']) for (const n of s[k] || []) if (n && !next.en.has(n)) next.en.set(n, s.en);
      pc = next;
    } catch (e) { pc = null; }
  }
  // "メガリザードンXex" → "Mega Charizard X ex"; '' when part of the name can't be put in English (most Trainer cards)
  // Words that come before a Pokémon's name: Mega, regional forms, Rotom's forms and the trainer a Pokémon belongs to
  const NAME_PREFIXES = [
    [/^(メガ|메가|超级|超級)/, 'Mega '],
    [/^(アローラ|알로라|阿罗拉|阿羅拉)/, 'Alolan '], [/^(ガラル|가라르|伽勒尔|伽勒爾)/, 'Galarian '],
    [/^(ヒスイ|히스이|洗翠)/, 'Hisuian '], [/^(パルデア|팔데아|帕底亚|帕底亞)/, 'Paldean '],
    [/^ウォッシュ(?=ロトム)/, 'Wash '], [/^フロスト(?=ロトム)/, 'Frost '], [/^スピン(?=ロトム)/, 'Fan '],
    [/^ヒート(?=ロトム)/, 'Heat '], [/^カット(?=ロトム)/, 'Mow '],
    [/^ロケット団の/, "Team Rocket's "], [/^ホップの/, "Hop's "], [/^Nの/, "N's "], [/^ヒビキの/, "Ethan's "],
    [/^シロナの/, "Cynthia's "], [/^ナンジャモの/, "Iono's "], [/^リーリエの/, "Lillie's "], [/^マリィの/, "Marnie's "],
  ];
  function englishName(name) {
    let s = String(name || '').normalize('NFKC').trim();
    if (/^[ -~]*$/.test(s)) return s;
    if (!pc) return '';
    s = s.replace(/^タイプ:\s*ヌル/, 'Type: Null');
    if (s.includes('&')) { // tag team: both names, then GX or the like
      const parts = s.split('&').map(englishName);
      return parts.every(Boolean) ? parts.join(' & ') : '';
    }
    // the name as it is comes first, so Meganium (メガニウム) is not read as a Mega
    for (let i = s.length; i > 0; i--) {
      const head = s.slice(0, i), en = head === 'Type: Null' ? head : pc.en.get(head);
      if (!en) continue;
      const rest = s.slice(i).trim();
      return /^[ -~]*$/.test(rest) ? `${en}${rest ? ' ' + rest : ''}` : '';
    }
    for (const [re, word] of NAME_PREFIXES) {
      if (!re.test(s)) continue;
      const inner = englishName(s.replace(re, '').trim());
      return inner ? word + inner : '';
    }
    return '';
  }
  // Two sets can share a set code (the 2026 "mG" special decks and the 2013 "MG" deck kits), so a set and number alone
  // can point at another card. A name in one comparable form: no notes in brackets, in English; '' when it can't be.
  function nameKey(name) {
    const bare = String(name || '').normalize('NFKC').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s-\s\S*\d\S*\s*$/, '')
      .replace(/é/g, 'e').replace(/♀/g, 'f').replace(/♂/g, 'm').replace(/’/g, "'").replace(/δ/g, 'delta').trim();
    return englishName(bare).toLowerCase().replace(/^basic\s+/, '').replace(/[^a-z0-9]/g, '');
  }
  // false only when both names are known and differ
  const sameCard = (a, b) => { const x = nameKey(a), y = nameKey(b); return !x || !y || x === y; };
  const pcSlug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[’']/g, '%27').replace(/[[\]().,:!?#"/♀♂]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-');
  const PC_VARIANT = /reverse holo|1st edition|shadowless|alternate art/i;
  // The card's set address on PriceCharting ("pokemon-japanese-holon-research"), or '' when PriceCharting has no such set
  function pcSet(c) {
    if (!pc || !c) return '';
    const code = String(c.code || '');
    if (c.game === 'op') return /^[A-Z]+\d*-[A-Z]*\d+$/i.test(code) ? pc.op.get(code.toUpperCase().replace(/-[A-Z]*\d+$/, '').replace(/-/g, '')) || '' : '';
    const cut = code.lastIndexOf('-');
    const setCode = String(c.setCode || (cut > 0 ? code.slice(0, cut) : '')).toLowerCase();
    const lang = String(c.lang || 'en'), lk = lang.startsWith('zh') ? 'zh' : lang;
    return (setCode && pc.set.get(`${lk}|c|${setCode}`)) || (c.setName && pc.set.get(`${lk}|n|${fold(String(c.setName).replace(/^.*·\s*/, ''))}`)) || '';
  }
  function pcLink(c) {
    if (!pc || !c) return '';
    const full = String(c.name || c.baseName || '');
    // a One Piece "Parallel" print is "Alternate Art" there
    const variant = (String(c.variant || '') + ' ' + (full.match(/\(([^)]*)\)/) || ['', ''])[1]).replace(/parallel/i, 'Alternate Art').match(PC_VARIANT);
    const name = englishName(String(c.baseName || full).replace(/\s*\(.*?\)/g, ''));
    if (!name) return '';
    const code = String(c.code || '');
    const set = pcSet(c);
    let tail = '';
    if (c.game === 'op') {
      tail = code.toLowerCase();
    } else {
      const cut = code.lastIndexOf('-');
      const setCode = String(c.setCode || (cut > 0 ? code.slice(0, cut) : '')).toLowerCase();
      const no = String(c.number || (cut > 0 ? code.slice(cut + 1) : '')).replace(/^0+(?=\d)/, '');
      if (!no) return '';
      // Japanese promos are numbered with their promo code there ("Absol #302/S-P" → absol-302s-p)
      tail = pcSlug(/japanese-promo$/.test(set) && setCode ? `${no}${setCode}` : no);
    }
    if (!set || !tail) return '';
    return `https://www.pricecharting.com/game/${set.replace(/'/g, '%27')}/${pcSlug(name + (variant ? ' ' + variant[0] : ''))}-${tail}`;
  }

  function start() {
    wire();
    loadPc();
    // Wait until the page has settled so the first screen is never slowed down
    setTimeout(async () => { if (await auto((p, t) => ui.set(p, t))) ui.show(); }, 1500);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  root.CrewCatalog = { has: async () => !!(await getMeta()), status: getMeta, download, clear, search, merge, setInfo, opSetId, setList, pcLink, pcSet, englishName, sameCard };
})(typeof window !== 'undefined' ? window : globalThis);
