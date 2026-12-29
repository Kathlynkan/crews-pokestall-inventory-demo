/* Core app: shared state and helpers, the tab router, and the Overview, Inventory,
   Sold cards and Buyers tabs plus the card popup.
   The Claims and Costs tabs live in claims.js and costs.js and plug in through window.Crew. */
(() => {
  'use strict';

  /* =====================================================================
     Helpers
     ===================================================================== */
  const $ = (s, el = document) => el.querySelector(s);
  // Grammarly adds listeners to every field and slows hovering; ask it to leave the app alone
  document.querySelectorAll("input, textarea").forEach(f => { f.setAttribute("data-gramm", "false"); f.setAttribute("data-gramm_editor", "false"); f.setAttribute("data-enable-grammarly", "false"); });
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const DAY = 864e5;
  const STORE = 'crew-inventory-v3';
  const OLD_STORE = 'crew-inventory-v2';
  const MAT_STORE = 'crew-materials-v2';
  const LOT_STORE = 'crew-lots-v1';

  const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const isoDaysAgo = n => {
    const d = new Date(startOfToday().getTime() - n * DAY);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const toDate = iso => new Date(iso + 'T00:00:00');
  const daysSince = iso => Math.round((startOfToday() - toDate(iso)) / DAY);
  const fdate = iso => toDate(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });

  const money = n => 'S$' + Number(n).toLocaleString('en-SG', { maximumFractionDigits: 2 });
  const signed = n => (n < 0 ? '−' : '') + money(Math.abs(n));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const setOf = code => code.split('-')[0];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

  const GAME = { op: 'One Piece', pk: 'Pokémon', ot: 'Other' };
  const LANG_LABELS = { en: 'English', ja: 'Japanese', zh: 'Chinese', 'zh-tw': 'Chinese (Traditional)', 'zh-cn': 'Chinese (Simplified)', ko: 'Korean', th: 'Thai', id: 'Indonesian', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', pt: 'Portuguese', other: 'Other language' };
  const LANG_SHORT = { en: 'EN', ja: 'JP', zh: 'CN', 'zh-tw': 'TC', 'zh-cn': 'SC', ko: 'KR', th: 'TH', id: 'ID', fr: 'FR', de: 'DE', es: 'ES', it: 'IT', pt: 'PT', other: '?' };
  const STATUS = { listed: 'Listed', claimed: 'Claimed', unlisted: 'Not listed', sold: 'Sold' };
  const HUE = { L: 190, SEC: 44, SR: 275, R: 212, UC: 145, C: 210, SAR: 330, AR: 170, RR: 18 };

  const ICON = {
    box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
    bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
    trend: '<path d="M4 17l5-5 4 4 7-8"/><path d="M15 8h5v5"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    tag: '<path d="M3.5 12.5V4.5a1 1 0 011-1h8l8 8-9 9z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 010 6.4M18 14.8c1.9.6 3.1 2.3 3.5 5.2"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    repeat: '<path d="M4 11V9a3 3 0 013-3h11l-3-3M20 13v2a3 3 0 01-3 3H6l3 3"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 17l-5.2 2.7 1-5.9L3.5 9.7l5.9-.8z"/>',
    up: '<path d="M12 19V6M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v13M6 13l6 6 6-6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    arrow: '<path d="M7 17L17 7M9 7h8v8"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    pencil: '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 00-3-3L5 17z"/><path d="M13.5 6.5l3 3"/>',
  };
  const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

  /* =====================================================================
     State
     ===================================================================== */
  function seed() {
    return SEED.map((s, i) => {
      const c = { id: 'c' + i, watch: false, ...s, addedAt: isoDaysAgo(s.age) };
      if (s.status === 'sold') c.soldAt = isoDaysAgo(s.soldAge);
      delete c.age; delete c.soldAge;
      return c;
    });
  }
  // Sample cards from earlier versions (ids c0 to c34, still unsold or sold to a made-up buyer) are cleared out of this browser.
  // Cards you added or imported have long, time-based ids, so they are never touched.
  const SAMPLE_BUYERS = ['@marcus_tcg', '@sherlynn.k', '@jiaxuan88', '@pika.lyn', '@kai_cards', '@mei_tcg', '@sg_collector'];
  const SAMPLE_MATERIALS = ['Penny sleeves, 500 pack', 'Toploaders, 100 pack', 'Bubble mailers, 50 pack', 'Card dividers and storage box', 'Thermal labels, 2 rolls'];
  const isSampleCard = c => /^c\d{1,4}$/.test(String(c.id)) && (!c.buyer || SAMPLE_BUYERS.includes(String(c.buyer).toLowerCase()));
  function load() {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const list = JSON.parse(raw), clean = list.filter(c => !isSampleCard(c));
        if (clean.length !== list.length) { try { localStorage.setItem(STORE, JSON.stringify(clean)); } catch (e) { /* ignore */ } }
        return clean;
      }
    } catch (e) { /* start empty */ }
    // The first sample cards had made-up codes. Keep only the cards you added yourself, then add the new sample cards.
    try {
      const old = localStorage.getItem(OLD_STORE);
      if (old) return [...JSON.parse(old).filter(c => /^c\d{10,}/.test(c.id)), ...seed()];
    } catch (e) { /* ignore */ }
    return seed();
  }
  // Every save also tells the sync (sync.js) that something changed, so the database gets it a moment later
  const touchSync = () => { if (window.CrewSync) window.CrewSync.touch(); };
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(cards)); touchSync(); return true; }
    catch (e) { touchSync(); toast('This device is out of storage space. The change is being sent to the database, but remove some photos soon.'); return false; }
  }

  function loadMaterials() {
    try {
      const raw = localStorage.getItem(MAT_STORE);
      if (raw) {
        const list = JSON.parse(raw), clean = list.filter(m => !(/^m\d$/.test(String(m.id)) && SAMPLE_MATERIALS.includes(m.item)));
        if (clean.length !== list.length) { try { localStorage.setItem(MAT_STORE, JSON.stringify(clean)); } catch (e) { /* ignore */ } }
        return clean;
      }
    } catch (e) { /* start empty */ }
    return MATERIALS_SEED.map((m, i) => ({ id: 'm' + i, item: m.item, amount: m.amount, date: isoDaysAgo(m.age) }));
  }
  function saveMaterials() { try { localStorage.setItem(MAT_STORE, JSON.stringify(materials)); touchSync(); } catch (e) { /* ignore */ } }

  function loadLots() { try { return JSON.parse(localStorage.getItem(LOT_STORE)) || []; } catch (e) { return []; } }
  function saveLots() { try { localStorage.setItem(LOT_STORE, JSON.stringify(lots)); touchSync(); } catch (e) { /* ignore */ } }

  let cards = load();
  let materials = loadMaterials();
  let lots = loadLots(); // bulk stock purchases: { id, name, date, total, method }
  let savedLayout = 'gallery';
  try { savedLayout = localStorage.getItem('crew-inv-layout') === 'table' ? 'table' : 'gallery'; } catch (e) { /* ignore */ }
  const view = { q: '', game: 'all', status: 'stock', sort: 'days', dir: 'asc', range: 30, layout: savedLayout };
  const soldView = { q: '', range: 'month', month: '' };
  const ymOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const monthName = ym => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1).toLocaleDateString('en-SG', { month: 'long', year: 'numeric' });

  const inStock = c => c.status !== 'sold';
  const hasCost = c => c.cost !== null && c.cost !== undefined && c.cost !== '' && !Number.isNaN(Number(c.cost));
  const costOf = c => (hasCost(c) ? Number(c.cost) : 0);
  const costTxt = c => money(costOf(c)); // a card with no cost counts as S$0
  // A claim price of 0 is a real price: a card won at S$0 in an auction is free
  const claimValue = c => (typeof c.claimPrice === 'number' && c.claimPrice >= 0 ? c.claimPrice : c.price);
  const unitValue = c => (c.status === 'claimed' ? claimValue(c) : c.price);
  // What a card in stock is worth: its list price, or its market price while it has no list price yet
  const worth = c => (c.price > 0 ? c.price : c.market > 0 ? c.market : 0);
  // A card saved without a listed price (chase cards the scanner leaves for you to price)
  const noPrice = c => !(c.price > 0) && (c.status === 'listed' || c.status === 'unlisted');
  const priceHtml = c => (noPrice(c) ? '<span class="missing">Add price</span>' : money(c.status === 'sold' ? c.soldPrice : unitValue(c)));
  const daysIn = c => (c.status === 'sold' ? daysSince(c.addedAt) - daysSince(c.soldAt) : daysSince(c.addedAt));
  const gapPct = c => (c.market ? ((c.price - c.market) / c.market) * 100 : 0);
  // Still for sale and listed more than 10% above market (claimed cards are priced by their claim)
  const overpriced = c => (c.status === 'listed' || c.status === 'unlisted') && c.market > 0 && gapPct(c) > 10;
  const profit = c => (c.status === 'sold' ? c.soldPrice : unitValue(c)) - costOf(c);
  const monthStartDate = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; };
  const inMonth = iso => toDate(iso) >= monthStartDate();

  /* =====================================================================
     Router
     ===================================================================== */
  const PAGES = {
    overview: ['Overview', 'Your shop at a glance: stock, claims, sales and profit.'],
    inventory: ['Stock','Every card you hold, with its cost, price and status.'],
    claims: ['Claims', 'Import the claims from your Telegram chat. Claimed cards wait in Pending payment until you confirm they are paid.'],
    'claims-open': ['Pending payment', 'Claimed cards waiting for payment. Bill each buyer, then mark cards paid to move them to Sold.'],
    sold: ['Sold cards', 'Everything you have sold, with profit and margin.'],
    buyers: ['Buyers', 'Who buys from you and who comes back.'],
    costs: ['Costs', 'What you paid across your cards and supplies. Pick One Piece, Pokémon or Material.'],
    'costs-op': ['One Piece stock', 'Your One Piece cards and what you paid for each.'],
    'costs-pk': ['Pokémon stock', 'Your Pokémon cards and what you paid for each.'],
    'costs-mat': ['Material costs', 'Sleeves, toploaders, mailers and other supplies.'],
    'costs-matlist': ['All materials', 'Every supply you bought. Change any line here.'],
    collection: ['Collection', 'How your sold cards get to each buyer.'],
    salepick: ['Claim Sale Cards', 'Pick cards at random from your stock for a claim sale.'],
    card: ['Add a card', ''], // the add / edit page; its title is set by the form
    lookup: ['Add stock', 'Find a card or a set to add, or record bulk stock.'],
    buyer: ['Buyer', 'Everything they bought and how they collect it.'],
  };
  let current = 'inventory';

  // The left bar can fold down to icons; the choice is remembered
  const RAIL_KEY = 'crew-rail';
  function setRail(collapsed, remember = true) {
    $('.shell').classList.toggle('rail-collapsed', collapsed);
    const t = $('#railToggle');
    t.setAttribute('aria-expanded', String(!collapsed));
    t.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    if (remember) { try { localStorage.setItem(RAIL_KEY, collapsed ? 'collapsed' : 'open'); } catch (e) { /* ignore */ } }
    setTimeout(() => { drawChart(); }, 260);
  }
  const railCollapsed = () => $('.shell').classList.contains('rail-collapsed');
  function initRail() {
    let saved = null;
    try { saved = localStorage.getItem(RAIL_KEY); } catch (e) { /* ignore */ }
    setRail(saved ? saved === 'collapsed' : innerWidth < 1100, false);
    $('#railToggle').addEventListener('click', () => setRail(!railCollapsed()));
  }

  let navigated = false; // the first page replaces the entry the browser starts with; every later page is a new entry, so Back works
  function go(name, fromHistory = false) {
    if (!PAGES[name]) name = 'inventory';
    if (name === 'card' && !$('#addForm').dataset.open) name = 'inventory'; // nothing to edit after a reload
    if (name === 'buyer' && !$('#view-buyer').dataset.name) name = 'buyers';
    current = name;
    drawStale(name);
    const viewId = name.startsWith('costs') ? 'costs' : name; // the three cost pages share one section
    $$('.view').forEach(v => { v.hidden = v.id !== 'view-' + viewId; });
    $$('.rail-btn').forEach(b => {
      if (b.dataset.view === (name === 'card' || name === 'lookup' || name === 'costs-op' || name === 'costs-pk' ? 'inventory' : name === 'claims-open' ? 'claims' : name === 'collection' ? 'sold' : name === 'buyer' ? 'buyers' : name.startsWith('costs') ? 'costs-mat' : name)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const af = $('#addForm').dataset;
    const [ttl, sub] = name === 'card' ? [af.title || 'Add a card', af.sub || ''] : name === 'buyer' ? [$('#view-buyer').dataset.name, PAGES.buyer[1]] : PAGES[name];
    $('#pageTitle').textContent = ttl;
    $('#pageSub').textContent = ''; // no sub-title lines under the page name
    // Add sale shows on the Sold page and Log out on the Overview page; the other pages have neither
    $('#btnAdd').hidden = name !== 'sold';
    $('#btnLogout').hidden = name !== 'overview';
    document.title = `${ttl} · The Crew's Pokestall`;
    if (location.hash.slice(1) !== name) {
      // Back or Forward that lands on a page that cannot open (like a closed form) is corrected in place, not added again
      if (navigated && !fromHistory) history.pushState(null, '', '#' + name); else history.replaceState(null, '', '#' + name);
    }
    navigated = true;
    window.scrollTo(0, 0);
    requestAnimationFrame(drawChart);
    document.dispatchEvent(new CustomEvent('crew:view', { detail: name }));
  }

  /* =====================================================================
     Shared bits
     ===================================================================== */
  // Pictures can be https links, or small photos stored in this browser as data: links
  const safeUrl = u => (/^(https:\/\/[^\s"'<>]+|data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+)$/i.test(String(u || '')) ? String(u) : '');
  // Card thumbnail: the real card image when we have one, otherwise a coloured tile showing the rarity.
  function thumb(c, big) {
    const img = safeUrl(c.image);
    return `<span class="thumb${big ? ' lg' : ''}${img ? ' has-img' : ''}" style="--h:${HUE[c.rarity] ?? 220}" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.remove('has-img');this.remove()">` : ''}<span class="rar">${esc(c.rarity)}</span></span>`;
  }
  // Card type: Normal, Holofoil or Reverse Holofoil ("Holo" / "Reverse holo" on the card lists; Normal is not written out)
  const FINISH = { normal: 'Normal', holo: 'Holofoil', reverse: 'Reverse Holofoil' };
  const FINISH_SHORT = { holo: 'Holo', reverse: 'Reverse holo' };
  const finishTag = c => (FINISH_SHORT[c.finish] ? ' · ' + FINISH_SHORT[c.finish] : '');
  function cardCell(c) {
    return `<div class="cardcell">${thumb(c)}<div class="meta"><button class="nm" type="button">${esc(c.name)}</button><span class="cd">${esc(c.code)} · ${esc(c.cond)}${finishTag(c)}${c.lang && c.lang !== 'en' ? ' · ' + esc(LANG_SHORT[c.lang] || c.lang) : ''}</span></div></div>`;
  }
  // The Edit button every card entry carries (opens the edit form for that card)
  const pcUrl = c => {
    const cut = String(c.code || '').lastIndexOf('-');
    const links = window.CrewLookup.priceLinks({ game: c.game, name: c.name, code: c.code || '', setName: c.setName || '', number: cut >= 0 ? String(c.code).slice(cut + 1) : '', lang: c.lang });
    return links[0].url;
  };
  const editBtn = c => `<button type="button" class="icon-btn" data-edit="${c.id}" aria-label="Edit ${esc(c.name)}" title="Edit this card">${icon('pencil')}</button>`;

  // A summary tile. Pass attrs (like 'data-go="claims"') to make it a clickable button.
  function tile(tone, ic, value, label, sub, attrs = '') {
    const tag = attrs ? 'button' : 'div';
    return `<${tag} ${attrs ? `type="button" ${attrs}` : ''} class="kpi ${tone}"><span class="kpi-icon">${icon(ic)}</span>
      <span class="kpi-text"><b class="kpi-num">${value}</b><span class="kpi-label">${label}</span><span class="kpi-sub">${sub}</span></span>
      ${attrs ? `<span class="kpi-go">${icon('arrow')}</span>` : ''}</${tag}>`;
  }
  // A confirm box inside the page. Returns a promise that is true when the user says yes.
  function ask({ title = 'Are you sure?', message = '', ok = 'Delete', danger = true } = {}) {
    return new Promise(resolve => {
      const d = $('#askDlg'), yes = $('#askYes');
      $('#askTitle').textContent = title;
      $('#askText').textContent = message;
      $('#askText').hidden = !message;
      yes.textContent = ok;
      yes.classList.toggle('is-danger', danger);
      const ac = new AbortController();
      let said = false;
      yes.addEventListener('click', () => { said = true; d.close(); }, { signal: ac.signal });
      $('#askNo').addEventListener('click', () => d.close(), { signal: ac.signal });
      d.addEventListener('click', e => { if (e.target === d) d.close(); }, { signal: ac.signal });
      d.addEventListener('close', () => { ac.abort(); resolve(said); }, { once: true });
      d.showModal();
      $('#askNo').focus();
    });
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
  }
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return; }
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }

  /* =====================================================================
     INVENTORY tab
     ===================================================================== */
  // A search finds a card by its name, its code, or the English name of a Japanese, Chinese or Korean Pokémon card ("marill" finds マリル)
  const englishOf = new Map();
  function englishFor(name) {
    if (/^[\x20-\x7e]*$/.test(name)) return '';
    if (englishOf.has(name)) return englishOf.get(name);
    let en = '';
    try { en = (window.CrewCatalog && window.CrewCatalog.englishName(name.replace(/\s*\(.*?\)/g, ''))) || ''; } catch (e) { /* no English name */ }
    if (en) englishOf.set(name, en.toLowerCase()); // not kept when empty: the name table may still be loading
    return en.toLowerCase();
  }
  // Who drew a Pokémon card, from catalog/artists.json (fetched the first time you search). Chinese and Korean prints share
  // the Japanese art and set codes.
  let artists = null, artistsAsked = false;
  function loadArtists() {
    if (artistsAsked) return;
    artistsAsked = true;
    fetch('catalog/artists.json').then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then(data => { artists = data; render(); })
      .catch(() => { artistsAsked = false; }); // offline or signed out: the next search tries again
  }
  function artistOf(c) {
    if (!artists || c.game === 'op') return '';
    const code = String(c.code || ''), cut = code.lastIndexOf('-');
    if (cut < 1) return '';
    const key = code.slice(0, cut).toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + code.slice(cut + 1).toLowerCase().replace(/^0+(?=\d)/, '');
    const i = artists[(c.lang || 'en') === 'en' ? 'en' : 'ja'][key];
    return i === undefined ? '' : artists.names[i].toLowerCase();
  }
  // every word typed has to be in the artist's name, in any order ("kudo miki" finds miki kudo)
  function byArtist(c, q) {
    if (q.length < 3) return false;
    loadArtists();
    const a = artistOf(c);
    return !!a && q.split(/\s+/).every(w => a.includes(w));
  }
  const findsCard = (c, q, extra = '') => !q || `${c.name} ${c.code} ${extra}`.toLowerCase().includes(q) || (c.game !== 'op' && englishFor(String(c.name || '')).includes(q)) || byArtist(c, q);
  function visible() {
    const q = view.q.trim().toLowerCase();
    const list = cards.filter(c => {
      if (view.status === 'stock' && !inStock(c)) return false;
      if (!['stock', 'all'].includes(view.status) && c.status !== view.status) return false;
      if (view.game !== 'all' && c.game !== view.game) return false;
      if (!findsCard(c, q)) return false;
      return true;
    });
    const key = {
      name: c => c.name.toLowerCase(), cost: costOf, price: c => c.price, market: c => c.market || 0,
      delta: gapPct, days: daysIn, status: c => c.status,
    }[view.sort];
    const m = view.dir === 'asc' ? 1 : -1;
    // Cards added on the same day: the one added last counts as the newest (its id holds the time it was added)
    const stamp = c => Number((/\d{10,}/.exec(c.id) || [0])[0]);
    const keys = new Map(list.map(c => [c, key(c)])); // once a card, not once a comparison
    list.sort((a, b) => {
      const x = keys.get(a), y = keys.get(b);
      if (x !== y) return (x > y ? 1 : -1) * m;
      return view.sort === 'days' ? (stamp(b) - stamp(a)) * m : 0;
    });
    return list;
  }

  // Gallery layout: each card is a tile showing its picture on a stage tinted by its rarity
  function galleryTile(c, n = 1, gone = false, claimedN = 0) {
    const img = safeUrl(c.image);
    const price = c.status === 'sold' ? c.soldPrice : unitValue(c);
    const gain = !noPrice(c) ? price - costOf(c) : null;
    const lang = c.lang && c.lang !== 'en' ? LANG_SHORT[c.lang] || c.lang : '';
    const state = { claimed: 'Claimed', sold: 'Sold', unlisted: 'Not listed' }[c.status] || '';
    const art = img
      ? `<img class="g-pic" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=&quot;g-pic blank&quot;>${esc(c.code)}</span>'">`
      : `<span class="g-pic blank">${esc(c.code)}</span>`;
    return `<article class="gcard${c.status === 'sold' ? ' is-sold' : ''}${gone ? ' is-gone' : ''}" style="--h:${HUE[c.rarity] ?? 220}">
      <span class="g-qty${n > 1 ? ' many' : ''}" title="${plural(n, 'copy', 'copies')}"><span class="sr">Copies: </span>\u00d7${n}</span>
      <button type="button" class="g-art" data-edit="${c.id}" aria-label="Edit ${esc(c.name)}">
        ${art}
        <span class="g-rar">${esc(c.rarity)}</span>
        ${lang ? `<span class="g-lang">${esc(lang)}</span>` : ''}
        ${c.status === 'claimed' && claimedN ? `<span class="g-state s-claimed" role="button" tabindex="0" data-claimers="${c.id}" title="See who claimed it">${claimedN} claimed</span>` : state ? `<span class="g-state s-${c.status}">${state}</span>` : ''}
      </button>
      <button type="button" class="g-info" data-edit="${c.id}" tabindex="-1">
        <b class="g-name">${esc(c.name)}</b>
        <span class="g-sub">${esc(c.code)} · ${esc(c.cond)}${finishTag(c)}${c.setName ? ' · ' + esc(c.setName) : ''}</span>
        <span class="g-row"><strong>${priceHtml(c)}</strong><span class="g-mkt${c.market ? '' : ' none'}" role="link" tabindex="0" data-open="${esc(pcUrl(c))}" title="Check the price on PriceCharting">${c.market ? `Market ${money(c.market)}` : 'No market price'}</span></span>
        <span class="g-cost">cost ${money(costOf(c))}${gain === null ? '' : ` · ${gain < 0 ? '−' : '+'}${money(Math.abs(gain))}`}</span>
      </button>
    </article>`;
  }

  // "The same card": same game, code (any capitals), language, condition and name (so a Master Ball Pattern or an Alternate Art print is not the same as the normal one) and status
  const cardKey = c => [c.game, String(c.code || '').toUpperCase(), c.lang || 'en', c.cond, c.finish || 'normal', String(c.name || '').trim().toLowerCase(), c.status].join('|');

  // Copies of the same card (and the same listed price) show as one entry with a count
  function stacks(list) {
    const map = new Map();
    for (const c of list) {
      const k = [cardKey(c), c.price, c.status === 'sold' ? c.soldPrice : '', c.claimPrice || ''].join('|');
      let s = map.get(k);
      if (!s) map.set(k, s = { c, n: 0, costs: [] });
      s.n++; if (hasCost(c)) s.costs.push(Number(c.cost));
    }
    return [...map.values()].map(s => {
      const avg = s.costs.length ? s.costs.reduce((a, b) => a + b, 0) / s.costs.length : null;
      return { c: { ...s.c, cost: avg }, n: s.n };
    });
  }

  // Long lists are drawn a screenful at a time, and more is added as you near the end, so searching and saving stay quick
  // with thousands of cards. A redraw of the same list (same key) keeps as much as was showing, so your place is not lost.
  // inside: the list scrolls in its own box, so the marker that asks for more goes inside it.
  const CHUNK = 60;
  const longLists = new Map();
  function longList(name, box, items, html, key = '', inside = false) {
    let s = longLists.get(name);
    if (!s) longLists.set(name, s = { n: CHUNK, key });
    if (s.key !== key) { s.key = key; s.n = CHUNK; }
    if (s.io) { s.io.disconnect(); s.io = null; }
    if (s.end) { s.end.remove(); s.end = null; }
    box.innerHTML = items.slice(0, s.n).map(html).join('');
    if (s.n >= items.length) return;
    const end = s.end = document.createElement(inside ? 'li' : 'div');
    end.className = 'more-end';
    end.setAttribute('aria-hidden', 'true');
    if (inside) box.append(end); else (box.closest('table') || box).after(end);
    const io = s.io = new IntersectionObserver(seen => {
      if (!seen.some(x => x.isIntersecting)) return;
      const more = items.slice(s.n, s.n + CHUNK).map(html).join('');
      if (inside) end.insertAdjacentHTML('beforebegin', more); else box.insertAdjacentHTML('beforeend', more);
      s.n += CHUNK;
      if (s.n >= items.length) { io.disconnect(); end.remove(); return; }
      io.unobserve(end); io.observe(end); // asks again if the end is still in sight
    }, { root: inside ? box : null, rootMargin: '900px' });
    io.observe(end);
  }

  function renderTable() {
    const list = visible();
    const groups = stacks(list);
    const gal = view.layout === 'gallery';
    // A claimed card with no copy of it left in stock is faded, so you can tell at a glance that it is all claimed
    const same = c => cardKey({ ...c, status: '' });
    const left = new Set(cards.filter(c => c.status === 'listed' || c.status === 'unlisted').map(same));
    const gone = c => c.status === 'claimed' && !left.has(same(c));
    // How many copies of each card are claimed (the Claimed badge shows it, and opens the list of buyers)
    const claimedOf = new Map();
    cards.forEach(c => { if (c.status === 'claimed') claimedOf.set(same(c), (claimedOf.get(same(c)) || 0) + 1); });
    $('#gallery').hidden = !gal;
    $('#invTable').hidden = gal;
    $('#sortWrap').hidden = !gal;
    $$('[data-layout]').forEach(b => b.setAttribute('aria-pressed', b.dataset.layout === view.layout));
    $('#fSort').value = `${view.sort}:${view.dir}`;
    const key = [view.q.trim().toLowerCase(), view.status, view.game, view.sort, view.dir, view.layout].join('|');
    longList('gallery', $('#gallery'), gal ? groups : [], g => galleryTile(g.c, g.n, gone(g.c), claimedOf.get(same(g.c)) || 0), key);

    longList('rows', $('#rows'), gal ? [] : groups, ({ c, n }) => {
      return `<tr data-id="${c.id}"${gone(c) ? ' class="is-gone"' : ''}>
        <td>${cardCell(c)}</td>
        <td class="num">${costTxt(c)}</td>
        <td class="num c-qty"><span class="qty-pill${n > 1 ? ' many' : ''}">\u00d7${n}</span></td>
        <td class="num">${priceHtml(c)}</td>
        <td class="num"><a class="mkt-link${c.market ? '' : ' none'}" href="${esc(pcUrl(c))}" target="_blank" rel="noopener noreferrer" title="Check the price on PriceCharting">${c.market ? money(c.market) : 'No market price'}</a></td>
        <td class="c-edit">${editBtn(c)}</td>
      </tr>`;
    }, key);

    $('#empty').hidden = list.length > 0;
    $('#count').textContent = `Showing ${plural(list.length, 'card', 'cards')} of ${cards.length}` + (groups.length < list.length ? ` · ${groups.length} different` : '');
    $$('.inv th[aria-sort]').forEach(th => {
      const b = $('button', th);
      th.setAttribute('aria-sort', b && b.dataset.sort === view.sort ? (view.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  function renderSummary() {
    const stock = cards.filter(inStock);
    const value = sum(stock, worth), cost = sum(stock, costOf);
    const atMarket = stock.filter(c => !(c.price > 0) && c.market > 0).length, none = stock.filter(c => worth(c) === 0).length;
    $('#stockValue').textContent = money(value);
    $('#stockSub').textContent = `${stock.length} cards · cost ${money(cost)} · potential profit ${money(value - cost)}` +
      (atMarket ? ` · ${plural(atMarket, 'card', 'cards')} valued at market price (no list price yet)` : '') + (none ? ` · ${plural(none, 'card has', 'cards have')} no price at all` : '');
  }

  function renderCosts() {
    const matTotal = sum(materials, m => m.amount);
    const matMonth = sum(materials.filter(m => inMonth(m.date)), m => m.amount);
    $('#kpis').innerHTML = tile('tone-cream', 'bag', money(matTotal), 'Material cost', `${money(matMonth)} this month · edit`, 'id="kpiMat"');
  }

  function renderSide() {
    const slow = cards.filter(c => inStock(c) && daysIn(c) >= 90);
    const tied = sum(slow, worth);
    if (slow.length) {
      $('#promoTitle').textContent = `${slow.length} cards have sat for 90+ days`;
      $('#promoText').textContent = `${money(tied)} is tied up in slow stock.`;
      $('#promoBtn').hidden = false;
    } else {
      $('#promoTitle').textContent = 'No slow stock';
      $('#promoText').textContent = '';
      $('#promoBtn').hidden = true;
    }
    const sold = cards.filter(c => c.status === 'sold').sort((a, b) => (a.soldAt < b.soldAt ? 1 : -1));
    const monthProfit = sum(sold.filter(c => inMonth(c.soldAt)), profit);
    $('#monthProfit').textContent = `${money(monthProfit)} sales profit this month`;
    $('#sales').innerHTML = sold.slice(0, 4).map(c => {
      const p = profit(c), ago = daysSince(c.soldAt);
      return `<li><div class="who"><b>${esc(c.name)}</b><span>${esc(c.code)} · ${esc(c.buyer || 'walk-in')} · ${ago === 0 ? 'today' : ago + 'd ago'}</span></div>
        <span class="pl ${p < 0 ? 'neg' : ''}">${p < 0 ? '−' : '+'}${money(Math.abs(p))}</span></li>`;
    }).join('') || '<li><span class="sub">Nothing sold yet.</span></li>';
  }

  function renderAlerts() {
    const claims = cards.filter(c => c.status === 'claimed').length;
    $('#bellDot').hidden = !claims;
    $('#railClaimDot').hidden = !claims;
    $('#railClaimDot').textContent = claims;
    $('#btnBell').setAttribute('aria-label', claims ? `${plural(claims, 'claim', 'claims')} waiting for payment` : 'No claims waiting');
  }

  /* ---- Stock value chart ---- */
  function series(days) {
    const out = [];
    // each card's age is worked out once, not once for every day on the chart
    const ages = cards.map(c => ({ added: daysSince(c.addedAt), sold: c.soldAt ? daysSince(c.soldAt) : -1, price: worth(c) }));
    for (let k = days - 1; k >= 0; k--) {
      let v = 0;
      for (const a of ages) {
        if (a.added < k || a.sold >= k) continue;
        v += a.price;
      }
      out.push({ v, k });
    }
    return out;
  }
  let chartPts = [];
  function drawChart() {
    const box = $('#chart');
    if (!box) return;
    const w = box.clientWidth, h = box.clientHeight;
    if (!w) return;
    const data = series(view.range);
    const vals = data.map(d => d.v);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const top = 78, bot = h - 40;
    const y = v => (hi === lo ? (top + bot) / 2 : bot - ((v - lo) / (hi - lo)) * (bot - top));
    const x = i => (data.length === 1 ? w : (i / (data.length - 1)) * w);
    chartPts = data.map((d, i) => ({ x: x(i), y: y(d.v), ...d }));
    let path = `M${chartPts[0].x},${chartPts[0].y}`;
    for (let i = 1; i < chartPts.length; i++) path += ` H${chartPts[i].x} V${chartPts[i].y}`;
    box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5da3f4" stop-opacity=".22"/><stop offset="1" stop-color="#5da3f4" stop-opacity="0"/></linearGradient></defs>
      <path d="${path} V${h} H0 Z" fill="url(#g)" stroke="none"/>
      <path d="${path}" stroke="#5da3f4" stroke-width="1.8"/>
      <line id="cl" y1="0" y2="${h}" stroke="#5da3f4" stroke-dasharray="3 4" opacity="0"/>
      <circle id="cd" r="5" fill="#5da3f4" stroke="#fff" stroke-width="2" opacity="0"/>
    </svg>`;
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', `Stock value over the last ${view.range} days, now ${money(vals[vals.length - 1])}`);
  }
  function chartHover(ev) {
    if (!chartPts.length) return;
    const r = $('#chart').getBoundingClientRect();
    const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    let best = chartPts[0];
    for (const p of chartPts) if (Math.abs(p.x - px) < Math.abs(best.x - px)) best = p;
    const cd = $('#cd'), cl = $('#cl'), tip = $('#tip');
    if (!cd) return;
    cd.setAttribute('cx', best.x); cd.setAttribute('cy', best.y); cd.setAttribute('opacity', 1);
    cl.setAttribute('x1', best.x); cl.setAttribute('x2', best.x); cl.setAttribute('opacity', .6);
    const date = new Date(startOfToday().getTime() - best.k * DAY).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });
    tip.innerHTML = `${money(best.v)}<small>${date}</small>`;
    tip.hidden = false;
    const card = $('#chartCard').getBoundingClientRect();
    tip.style.left = Math.min(Math.max(best.x + (r.left - card.left), 56), card.width - 56) + 'px';
    tip.style.top = best.y + (r.top - card.top) + 'px';
  }
  function chartLeave() {
    $('#tip').hidden = true;
    ['#cd', '#cl'].forEach(s => $(s) && $(s).setAttribute('opacity', 0));
  }

  /* =====================================================================
     OVERVIEW tab
     ===================================================================== */
  function monthly() {
    const n = new Date(), out = [];
    for (let i = 5; i >= 0; i--) {
      const s = new Date(n.getFullYear(), n.getMonth() - i, 1), e = new Date(n.getFullYear(), n.getMonth() - i + 1, 1);
      const within = iso => { const d = toDate(iso); return d >= s && d < e; };
      const soldCards = cards.filter(c => c.status === 'sold' && within(c.soldAt));
      const sales = sum(soldCards, c => c.soldPrice);
      const mats = sum(materials.filter(m => within(m.date)), m => m.amount);
      const spend = sum(cards.filter(c => within(c.addedAt)), costOf) + mats;
      out.push({ ym: ymOf(s), label: s.toLocaleDateString('en-SG', { month: 'short' }), sales, spend, net: sum(soldCards, profit) - mats });
    }
    return out;
  }

  /* ---- Sales vs spending: the money that came in and went out, by day, week or month ----
     Sales are what the cards sold for, on the day they sold. Spending is what was paid, on the day it was paid: a bulk lot when it was
     bought (cost plus shipping, whether or not every card is added yet), a card bought on its own when it was added, and materials. */
  const flow = { range: 30 };
  let flowShown = []; // the bars on screen, for the list that opens when one is clicked
  const niceMax = v => { if (!(v > 0)) return 10; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
  function flowBuckets(range) {
    const out = [], day = d => toDate(d).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short' });
    if (range <= 30) {
      for (let i = range - 1; i >= 0; i--) { const d = isoDaysAgo(i); out.push({ from: d, to: d, label: fdate(d), tip: day(d), step: range <= 7 ? 1 : 7, back: i }); }
    } else if (range <= 90) {
      for (let j = 12; j >= 0; j--) { const from = isoDaysAgo(7 * j + 6), to = isoDaysAgo(7 * j); out.push({ from, to, label: fdate(from), tip: fdate(from) + ' to ' + fdate(to), step: 2, back: j }); }
    } else {
      const n = new Date();
      for (let i = 5; i >= 0; i--) {
        const s = new Date(n.getFullYear(), n.getMonth() - i, 1), ym = ymOf(s);
        out.push({ from: ym + '-01', to: ym + '-31', ym, label: s.toLocaleDateString('en-SG', { month: 'short' }), tip: s.toLocaleDateString('en-SG', { month: 'long', year: 'numeric' }), step: 1, back: i });
      }
    }
    return out.map(x => ({ ...x, sales: 0, spend: 0, items: [] }));
  }
  // Everything that moved money, each with what it was, so a bar can show what it is made of
  function flowEvents() {
    const ev = [], inLot = new Set(lots.map(l => l.id)), d10 = v => String(v || '').slice(0, 10);
    cards.forEach(c => {
      if (c.status === 'sold' && c.soldAt) ev.push({ d: d10(c.soldAt), sales: Number(c.soldPrice) || 0, spend: 0, kind: 'sale', c });
      if (hasCost(c) && costOf(c) > 0 && c.addedAt && !(c.lotId && inLot.has(c.lotId))) ev.push({ d: d10(c.addedAt), sales: 0, spend: costOf(c), kind: 'card', c });
    });
    lots.forEach(l => { const t = (Number(l.total) || 0) + (Number(l.shipping) || 0); if (t > 0) ev.push({ d: d10(l.date), sales: 0, spend: t, kind: 'lot', l }); });
    materials.forEach(x => { const t = Number(x.amount) || 0; if (t > 0) ev.push({ d: d10(x.date), sales: 0, spend: t, kind: 'mat', m: x }); });
    return ev;
  }
  function renderFlow() {
    const host = $('#ovLine');
    if (!host) return;
    const bk = flowBuckets(flow.range);
    flowEvents().forEach(e => { const b = bk.find(x => e.d >= x.from && e.d <= x.to); if (b) { b.sales += e.sales; b.spend += e.spend; b.items.push(e); } });
    flowShown = bk;
    const r2 = v => Math.round(v * 100) / 100;
    bk.forEach(b => { b.sales = r2(b.sales); b.spend = r2(b.spend); });
    const S = r2(sum(bk, b => b.sales)), P = r2(sum(bk, b => b.spend)), net = r2(S - P);
    const max = niceMax(Math.max(...bk.map(b => Math.max(b.sales, b.spend))));
    const h = v => (v > 0 ? `height:max(3px,${(v / max) * 100}%)` : 'height:0');
    const span = { 7: 'the last 7 days', 30: 'the last 30 days', 90: 'the last 3 months', 180: 'the last 6 months' }[flow.range];
    $$('[data-flow]').forEach(b => b.setAttribute('aria-selected', String(+b.dataset.flow === flow.range)));
    const cols = bk.map((b, i) => {
      const tip = `${b.tip}: sales ${money(b.sales)} · spending ${money(b.spend)}`;
      return `<div class="fcol" tabindex="0" ${b.items.length ? `role="button" data-b="${i}" aria-label="${esc(tip)}. Open the list."` : `role="img" aria-label="${esc(tip)}"`} data-tip="${esc(tip)}"><i class="fs" style="${h(b.sales)}"></i><i class="fp" style="${h(b.spend)}"></i></div>`;
    }).join('');
    const labels = bk.map(b => `<span>${b.back % b.step === 0 ? `<b>${esc(b.label)}</b>` : ''}</span>`).join('');
    host.innerHTML = `
      <div class="legend row">
        <span><i style="background:#5da3f4"></i>Sales ${money(S)}</span><span><i style="background:#e08a3c"></i>Spending ${money(P)}</span>
        <b class="${net < 0 ? 'neg' : 'pos'}">${net > 0 ? '+' : ''}${signed(net)} over ${span.replace('the ', '')}</b>
      </div>
      <div class="flow" role="group" aria-label="Sales and spending for ${span}">
        <div class="ylabels"><span>${money(max)}</span><span>${money(max / 2)}</span><span>S$0</span></div>
        <div class="flow-plot"><div class="flow-grid"><i style="top:0"></i><i style="top:50%"></i></div><div class="flow-cols">${cols}</div></div>
        <div></div><div class="flow-x">${labels}</div>
      </div>
      <p class="sub flow-hint">Click a bar to see what was sold and what was spent.</p>`;
  }

  // The list behind a bar: the cards that sold, and what the money went on
  function openFlow(i) {
    const b = flowShown[i];
    if (!b) return;
    const of = k => b.items.filter(e => e.kind === k);
    const sold = of('sale').sort((x, y) => y.sales - x.sales), lotsE = of('lot'), mats = of('mat'), own = of('card');
    const r2 = v => Math.round(v * 100) / 100, net = r2(b.sales - b.spend), CAP = 80;
    const li = (pic, name, sub, amt) => `<li>${pic}<span class="who"><b>${name}</b><span>${sub}</span></span><span class="amt">${amt}</span></li>`;
    const soldRows = sold.slice(0, CAP).map(e => li(thumb(e.c), esc(e.c.name), `${esc(e.c.code)} · ${esc(e.c.buyer || 'walk-in')}`, money(e.sales)));
    if (sold.length > CAP) soldRows.push(`<li class="more">and ${sold.length - CAP} more cards</li>`);
    const spendRows = [
      ...lotsE.map(e => { const l = e.l, n = cards.filter(c => c.lotId === l.id).length; return li('', esc(l.name || 'Bulk stock'), `Bulk stock · ${money(l.total)}${Number(l.shipping) > 0 ? ` + ${money(l.shipping)} shipping` : ''}${Number(l.count) ? ` · ${n} of ${Number(l.count)} cards added` : ''}`, money(e.spend)); }),
      ...mats.map(e => li('', esc(e.m.item || 'Materials') + (e.m.qty > 1 ? ` \u00d7${e.m.qty}` : ''), 'Materials', money(e.spend))),
    ];
    if (own.length) spendRows.push(li('', `${plural(own.length, 'card', 'cards')} bought on their own`, esc(own.slice(0, 4).map(e => e.c.name).join(', ')) + (own.length > 4 ? ` and ${own.length - 4} more` : ''), money(r2(sum(own, e => e.spend)))));
    const sect = (title, total, rows, empty) => `<h4>${title}${rows.length ? `<span>${total}</span>` : ''}</h4>${rows.length ? `<ul class="flow-list">${rows.join('')}</ul>` : `<p class="sub">${empty}</p>`}`;
    $('#flowBody').innerHTML = `
      <div class="d-head"><strong>${esc(b.tip)}</strong>
        <button type="button" class="round" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="d-scroll">
        <div class="flow-sum"><span>Sales <b>${money(b.sales)}</b></span><span>Spending <b>${money(b.spend)}</b></span><span class="${net < 0 ? 'neg' : 'pos'}">${net > 0 ? '+' : ''}${signed(net)}</span></div>
        ${sect(`Sold \u00b7 ${plural(sold.length, 'card', 'cards')}`, money(b.sales), soldRows, 'Nothing sold.')}
        ${sect('Spent on', money(b.spend), spendRows, 'Nothing spent.')}
      </div>
      <div class="d-foot"><button type="button" class="btn btn-line" data-close>Close</button></div>`;
    if (!$('#flowDlg').open) $('#flowDlg').showModal();
  }

  function renderOverview() {
    const stock = cards.filter(inStock);
    const claimed = cards.filter(c => c.status === 'claimed');
    const soldMonth = cards.filter(c => c.status === 'sold' && inMonth(c.soldAt));
    const slow = stock.filter(c => daysIn(c) >= 90);
    $('#ovKpis').innerHTML =
      tile('tone-mint', 'box', stock.length, 'Cards in stock', `${money(sum(stock, worth))} stock value`, 'data-go="inventory"') +
      tile('tone-blue', 'receipt', claimed.length, 'Pending payment', `${money(sum(claimed, claimValue))} to collect`, 'data-go="claims-open"') +
      tile('tone-lavender', 'tag', soldMonth.length, 'Sold this month', `${money(sum(soldMonth, c => c.soldPrice))} in sales`, 'data-go="sold"') +
      tile('tone-cream', 'clock', slow.length, 'Slow stock', `${money(sum(slow, worth))} sat 90+ days`, 'data-go="inventory:aged"');

    const total = cards.length, sold = total - stock.length;
    const R = 52, C = 2 * Math.PI * R, soldLen = total ? (sold / total) * C : 0;
    const pct = n => (total ? Math.round((n / total) * 100) : 0);
    $('#ovDonut').innerHTML = `
      <svg viewBox="0 0 140 140" class="donut" role="img" aria-label="${stock.length} cards in stock, ${sold} sold">
        <circle cx="70" cy="70" r="${R}" fill="none" stroke="#5da3f4" stroke-width="22" role="button" tabindex="0" data-go="inventory:stock" aria-label="Open the ${stock.length} cards in stock"/>
        <circle cx="70" cy="70" r="${R}" fill="none" stroke="#8fd3a8" stroke-width="22" stroke-dasharray="${soldLen} ${C}" transform="rotate(-90 70 70)" role="button" tabindex="0" data-go="sold:all" aria-label="Open the ${sold} sold cards"/>
        <text x="70" y="68" text-anchor="middle" class="d-num">${total}</text>
        <text x="70" y="86" text-anchor="middle" class="d-lab">cards</text>
      </svg>
      <ul class="legend">
        <li role="button" tabindex="0" data-go="inventory:stock"><i style="background:#5da3f4"></i><span>In stock</span><b>${stock.length} · ${pct(stock.length)}%</b></li>
        <li role="button" tabindex="0" data-go="sold:all"><i style="background:#8fd3a8"></i><span>Sold</span><b>${sold} · ${pct(sold)}%</b></li>
      </ul>`;

    const m = monthly();
    renderFlow();

    const nets = m.map(d => d.net), nTop = Math.max(0, ...nets), nBot = Math.min(0, ...nets), nRange = nTop - nBot || 1;
    const zero = (nTop / nRange) * 100;
    const nowNet = m[m.length - 1].net, totalNet = sum(m, d => d.net);
    $('#ovNetSub').textContent = `${signed(nowNet)} this month · ${signed(totalNet)} over 6 months`;
    $('#ovNet').innerHTML = `<div class="nets" role="img" aria-label="Net profit for each of the last 6 months">${m.map((d, i) => {
      const h = (Math.abs(d.net) / nRange) * 100;
      const bar = d.net >= 0 ? `<i style="bottom:${100 - zero}%;height:${h}%"></i>` : `<i class="neg" style="top:${zero}%;height:${h}%"></i>`;
      return `<div class="nbar${i === m.length - 1 ? ' now' : ''}" role="button" tabindex="0" data-go="sold:ym:${d.ym}" title="${d.label}: net ${signed(Math.round(d.net * 10) / 10)}. Open this month's sales."><div class="nb-area" style="--z:${zero}%">${bar}</div>
        <span class="nb-val ${d.net < 0 ? 'neg' : ''}">${signed(Math.round(d.net * 10) / 10)}</span><span class="nb-m">${d.label}</span></div>`;
    }).join('')}</div>`;

    const bySet = {};
    cards.filter(c => c.status === 'sold').forEach(c => { const k = setOf(c.code); bySet[k] = (bySet[k] || 0) + c.soldPrice; });
    const top = Object.entries(bySet).sort((a, b) => b[1] - a[1]).slice(0, 6), topMax = top.length ? top[0][1] : 1;
    $('#ovBars').innerHTML = top.map(([k, v]) => `
      <div class="bar" role="button" tabindex="0" data-go="sold:set:${esc(k)}" title="${esc((SETS[k] || {}).name || k)}. Open its sales."><span>${esc(k)}</span><div class="track"><i style="width:${Math.max(4, (v / topMax) * 100)}%"></i></div><b>${money(v)}</b></div>`
    ).join('') || '<p class="sub">No sales yet.</p>';

  }

  /* =====================================================================
     SOLD CARDS tab
     ===================================================================== */
  function soldList() {
    const q = soldView.q.trim().toLowerCase();
    return cards.filter(c => {
      if (c.status !== 'sold') return false;
      if (soldView.month) { if (ymOf(toDate(c.soldAt)) !== soldView.month) return false; }
      else if (soldView.range === 'month' && !inMonth(c.soldAt)) return false;
      else if (soldView.range === '90' && daysSince(c.soldAt) > 90) return false;
      if (!findsCard(c, q, c.buyer || '')) return false;
      return true;
    }).sort((a, b) => (a.soldAt < b.soldAt ? 1 : -1));
  }

  function renderSold() {
    // keep the Period menu in step (a month picked from an Overview chart shows as its own option)
    const rangeSel = $('#sRange');
    let ymOpt = rangeSel.querySelector('option[value="ym"]');
    if (soldView.month) {
      if (!ymOpt) { ymOpt = document.createElement('option'); ymOpt.value = 'ym'; rangeSel.appendChild(ymOpt); }
      ymOpt.textContent = monthName(soldView.month); rangeSel.value = 'ym';
    } else { if (ymOpt) ymOpt.remove(); rangeSel.value = soldView.range; }
    $('#sSearch').value = soldView.q;
    const list = soldList();
    const rev = sum(list, c => c.soldPrice), prof = sum(list, profit);
    $('#soldKpis').innerHTML =
      tile('tone-mint', 'tag', list.length, 'Cards sold', soldView.month ? monthName(soldView.month) : soldView.range === 'month' ? 'this month' : soldView.range === '90' ? 'last 90 days' : 'all time') +
      tile('tone-blue', 'bag', money(rev), 'Sales', 'what buyers paid') +
      tile('tone-lavender', 'trend', signed(prof), 'Profit', rev ? `${Math.round((prof / rev) * 100)}% margin` : 'no sales yet');
    $('#soldRows').innerHTML = list.map(c => {
      const p = profit(c);
      return `<tr data-id="${c.id}">
        <td>${cardCell(c)}</td>
        <td>${esc(c.buyer || 'walk-in')}</td>
        <td>${fdate(c.soldAt)}</td>
        <td class="num">${costTxt(c)}</td>
        <td class="num">${money(c.soldPrice)}</td>
        <td class="num"><span class="delta ${p < 0 ? 'warn' : 'good'}">${signed(p)}</span></td>
        <td class="num">${c.soldPrice ? Math.round((p / c.soldPrice) * 100) + '%' : '–'}</td>
        <td class="c-edit">${editBtn(c)}</td></tr>`;
    }).join('');
    $('#soldEmpty').hidden = list.length > 0;
  }

  function exportSold() {
    const list = soldList();
    if (!list.length) return toast('No sales to export in this period.');
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [['code', 'name', 'buyer', 'sold_on', 'cost', 'sold_for', 'profit']]
      .concat(list.map(c => [c.code, c.name, c.buyer || '', c.soldAt, hasCost(c) ? c.cost : '', c.soldPrice, +(c.soldPrice - costOf(c)).toFixed(2)]));
    const blob = new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `sold-cards-${isoDaysAgo(0)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${plural(list.length, 'sale', 'sales')}`);
  }

  /* =====================================================================
     BUYERS tab
     ===================================================================== */
  function buyerStats() {
    const map = {};
    cards.forEach(c => {
      if (!c.buyer) return;
      const b = (map[c.buyer] ||= { name: c.buyer, dates: new Set(), cards: 0, spent: 0, profit: 0, last: '', open: 0, openValue: 0 });
      if (c.status === 'sold') {
        b.dates.add(c.soldAt); b.cards++; b.spent += c.soldPrice; b.profit += profit(c);
        if (c.soldAt > b.last) b.last = c.soldAt;
      } else if (c.status === 'claimed') { b.open++; b.openValue += claimValue(c); }
    });
    return Object.values(map).map(b => ({ ...b, orders: b.dates.size })).sort((a, b) => b.spent - a.spent);
  }

  function renderBuyers() {
    const list = buyerStats();
    const buying = list.filter(b => b.orders > 0), repeat = buying.filter(b => b.orders >= 2);
    const top = buying[0];
    $('#buyerKpis').innerHTML =
      tile('tone-mint', 'users', list.length, 'Buyers', `${buying.length} have bought`) +
      tile('tone-blue', 'repeat', buying.length ? Math.round((repeat.length / buying.length) * 100) + '%' : '–', 'Repeat rate', `${plural(repeat.length, 'buyer', 'buyers')} came back`) +
      tile('tone-lavender', 'bag', buying.length ? money(sum(buying, b => b.spent) / sum(buying, b => b.orders)) : 'S$0', 'Average order', 'per order') +
      tile('tone-cream', 'star', top ? esc(top.name) : '–', 'Top buyer', top ? `${money(top.spent)} spent` : 'no sales yet');
    $('#buyerRows').innerHTML = list.map(b => `<tr data-buyer="${esc(b.name)}" tabindex="0" title="See what ${esc(b.name)} bought">
      <td><b class="nm2">${esc(b.name)}</b></td>
      <td class="num">${b.orders}</td><td class="num">${b.cards}</td>
      <td class="num">${money(b.spent)}</td><td class="num"><span class="delta good">${signed(b.profit)}</span></td>
      <td>${b.last ? fdate(b.last) : '–'}</td>
      <td class="num">${b.open ? `${b.open} · ${money(b.openValue)}` : '–'}</td>
      <td><span class="status ${b.orders >= 2 ? 's-listed' : b.orders === 1 ? 's-sold' : 's-unlisted'}">${b.orders >= 2 ? 'Repeat' : b.orders === 1 ? 'New' : 'Claiming'}</span></td>
      <td class="c-go" aria-hidden="true">›</td></tr>`).join('');
    $('#buyerEmpty').hidden = list.length > 0;
  }

  /* =====================================================================
     Who claimed a card: opened from the Claimed badge on a card in Stock
     ===================================================================== */
  function openClaimers(id) {
    const c = cards.find(x => x.id === id);
    if (!c) return;
    const same = x => cardKey({ ...x, status: '' }) === cardKey({ ...c, status: '' });
    const mine = cards.filter(x => x.status === 'claimed' && same(x));
    const left = cards.filter(x => (x.status === 'listed' || x.status === 'unlisted') && same(x)).length;
    const by = new Map();
    mine.forEach(x => {
      const k = String(x.buyer || 'Unknown').trim().toLowerCase();
      if (!by.has(k)) by.set(k, { name: x.buyer || 'Unknown', n: 0, total: 0, at: '' });
      const b = by.get(k); b.n++; b.total += claimValue(x);
      if (x.claimedAt && (!b.at || x.claimedAt < b.at)) b.at = x.claimedAt;
    });
    const rows = [...by.values()].sort((a, b) => (a.at < b.at ? -1 : 1));
    $('#claimersBody').innerHTML = `
      <div class="d-head"><strong>${esc(c.name)}</strong>
        <button type="button" class="round" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="d-scroll">
        <p class="sub">${esc(c.code)} · ${plural(mine.length, 'copy', 'copies')} claimed, ${left ? `${left} still in stock` : 'none left in stock'}</p>
        <ul class="claimers">${rows.map(r => `<li><span class="who"><b>${esc(r.name)}</b><span>${r.at ? 'claimed ' + esc(fdate(r.at)) : ''}</span></span><span class="amt">${r.n > 1 ? '\u00d7' + r.n + ' \u00b7 ' : ''}${money(r.total)}</span></li>`).join('')}</ul>
      </div>
      <div class="d-foot"><button type="button" class="btn btn-line" data-close>Close</button><button type="button" class="btn btn-primary" data-pending>Open Pending payment</button></div>`;
    if (!$('#claimersDlg').open) $('#claimersDlg').showModal();
  }

  /* =====================================================================
     Card popup
     ===================================================================== */
  let openId = null;
  function openDrawer(id) {
    const c = cards.find(x => x.id === id);
    if (!c) return;
    openId = id;
    const meta = SETS[setOf(c.code)];
    const g = gapPct(c), sold = c.status === 'sold';
    const shown = sold ? c.soldPrice : unitValue(c);
    $('#drawerBody').innerHTML = `
      <div class="d-head">
        <span class="status s-${c.status}">${STATUS[c.status]}${c.buyer && c.status === 'claimed' ? ' · ' + esc(c.buyer) : ''}</span>
        <div class="d-head-actions">
          <button type="button" class="round" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
      </div>
      <div class="d-scroll">
        <div class="d-top">
          ${thumb(c, true)}
          <div class="d-title">
            <h2 id="dName">${esc(c.name)}</h2>
            <p class="cd">${esc(c.code)}${meta || c.setName ? ' · ' + esc(meta ? meta.name : c.setName) : ''}</p>
            <div class="badges"><span class="badge">${GAME[c.game] || 'Other'}</span><span class="badge">${esc(c.rarity)}</span><span class="badge">${esc(c.cond)}</span>${FINISH_SHORT[c.finish] ? `<span class="badge">${FINISH[c.finish]}</span>` : ''}${c.lang && c.lang !== 'en' ? `<span class="badge">${esc(LANG_LABELS[c.lang] || c.lang)}</span>` : ''}</div>
          </div>
        </div>
        <div class="stats">
          <div class="stat"><span>Cost</span><b>${costTxt(c)}</b></div>
          <div class="stat"><span>Market</span><b>${c.market ? money(c.market) : '–'}</b></div>
          <div class="stat tint-blue"><span>${sold ? 'Sold for' : c.status === 'claimed' ? 'Claimed at' : 'Listed at'}</span><b>${noPrice(c) ? 'Not set' : money(shown)}</b></div>
          <div class="stat tint-mint"><span>${sold ? 'Profit' : 'Profit if sold'}</span><b>${noPrice(c) ? '–' : signed(profit(c))}</b></div>
          ${sold ? '' : `<div class="stat"><span>Days in stock</span><b>${daysIn(c)}</b></div>`}
          <div class="stat"><span>vs market</span><b>${c.market && !noPrice(c) ? (g > 0 ? '+' : '') + Math.round(g) + '%' : '–'}</b></div>
        </div>
        ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
        <div class="pricelinks">
          <span class="sub">Check the price:</span>
          ${window.CrewLookup.priceLinks({ game: c.game, name: c.name, code: c.code || '', lang: c.lang, setName: c.setName || (meta && meta.name) || '', number: /-/.test(c.code || '') ? String(c.code).slice(String(c.code).lastIndexOf('-') + 1) : '', priceUrl: c.priceUrl }).map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join('')}
          <button type="button" class="link-btn" data-act="findonline">Find picture and price</button>
        </div>
        ${sold ? `<dl class="facts"><div><dt>Buyer</dt><dd>${esc(c.buyer || 'walk-in')}</dd></div><div><dt>Sold on</dt><dd>${fdate(c.soldAt)}</dd></div></dl>` : `
          <div class="field">
            <label for="dCost">Cost (S$)</label>
            <input id="dCost" type="number" min="0" step="0.01" placeholder="What you paid" value="${hasCost(c) ? c.cost : ''}">
          </div>
          <div class="field">
            <label for="dPrice">${c.status === 'claimed' ? 'Claim price' : 'Listed price'} (S$)</label>
            <div class="inline">
              <input id="dPrice" type="number" min="0" step="0.01" value="${noPrice(c) ? '' : shown}" placeholder="${noPrice(c) ? 'Not set yet' : ''}">
              ${c.market ? '<button type="button" class="btn btn-line" data-act="match">Match market</button>' : ''}
            </div>
          </div>`}
        <div class="linkrow end"><button type="button" class="btn btn-line del-btn" data-act="delete">Delete card</button></div>
      </div>
      <div class="d-foot">
        <button type="button" class="btn btn-line" data-act="edit">View more</button>
        ${sold ? '<button type="button" class="btn btn-primary" data-act="relist">Relist this card</button>'
          : '<button type="button" class="btn btn-primary" data-act="price">Save</button>'}
      </div>`;
    if (!$('#drawer').open) $('#drawer').showModal();
  }

  function act(kind) {
    const c = cards.find(x => x.id === openId);
    if (!c) return;
    let buyer = ($('#dBuyer')?.value || '').trim();
    if (kind === 'claim' && !buyer) buyer = (window.prompt("Who is the buyer? (Telegram name)", c.buyer || '') || '').trim();
    const costRaw = $('#dCost')?.value;
    let msg = '';
    if (costRaw !== undefined && kind !== 'delete' && kind !== 'relist' && kind !== 'edit' && kind !== 'findonline') {
      c.cost = costRaw === '' ? null : Math.max(0, parseFloat(costRaw) || 0);
    }
    if (kind === 'price' || kind === 'match') {
      const blank = kind === 'price' && $('#dPrice').value.trim() === '';
      if (blank && noPrice(c)) msg = 'Saved. Still no listed price.';
      else {
        const v = kind === 'match' ? c.market : parseFloat($('#dPrice').value);
        if (!(v >= 0)) return toast('Enter a price of S$0 or more.');
        if (c.status === 'claimed') c.claimPrice = v; else { c.price = v; delete c.unpriced; }
        msg = `Price updated to ${money(v)}`;
      }
    } else if (kind === 'claim') {
      if (!buyer) return toast("Add the buyer's Telegram name first.");
      c.status = 'claimed'; c.buyer = buyer; c.claimedAt = isoDaysAgo(0); msg = `Claimed by ${buyer}`;
    } else if (kind === 'release') {
      c.status = 'listed'; delete c.buyer; delete c.claimedAt; delete c.claimPrice; delete c.bundle; delete c.tgTitle; msg = 'Claim released. Back on the list.';
    } else if (kind === 'sold') {
      c.soldPrice = unitValue(c); c.status = 'sold'; c.soldAt = isoDaysAgo(0); if (buyer) c.buyer = buyer;
      msg = `Sold · profit ${signed(profit(c))}`;
    } else if (kind === 'relist') {
      c.status = 'listed'; delete c.soldAt; delete c.soldPrice; delete c.soldWas; delete c.buyer; delete c.claimPrice; delete c.bundle; msg = 'Relisted';
    } else if (kind === 'edit') {
      $('#drawer').close(); window.Crew.openCardForm({ card: c }); return;
    } else if (kind === 'findonline') {
      $('#drawer').close(); window.Crew.findOnline(c); return;
    } else if (kind === 'delete') {
      ask({ title: `Are you sure you want to delete ${c.name}?`, message: `${c.code} will be removed from your inventory. This can't be undone.`, ok: 'Delete card' }).then(yes => {
        if (!yes) return;
        cards = cards.filter(x => x !== c); $('#drawer').close(); save(); render(); toast('Card deleted');
      });
      return;
    }
    save(); render(); toast(msg);
    // Save closes the popup; Match market stays open so the new price is visible before saving
    if (kind === 'price') $('#drawer').close();
    else if ($('#drawer').open) openDrawer(c.id);
  }

  /* =====================================================================
     Render + wiring
     ===================================================================== */
  const views = []; // extra tabs register here: { render(), reset() }

  // What the database sync reads and writes. Each kind is a set of rows keyed by id; sync.js calls these.
  const syncAdapters = {
    card: {
      all: () => new Map(cards.map(c => [c.id, c])),
      put(id, o) { const i = cards.findIndex(c => c.id === id); if (i >= 0) cards[i] = o; else cards.unshift(o); },
      del(id) { cards = cards.filter(c => c.id !== id); },
      after() { try { localStorage.setItem(STORE, JSON.stringify(cards)); } catch (e) { /* ignore */ } render(); },
    },
    material: {
      all: () => new Map(materials.map(m => [m.id, m])),
      put(id, o) { const i = materials.findIndex(m => m.id === id); if (i >= 0) materials[i] = o; else materials.push(o); },
      del(id) { materials = materials.filter(m => m.id !== id); },
      after() { try { localStorage.setItem(MAT_STORE, JSON.stringify(materials)); } catch (e) { /* ignore */ } render(); },
    },
    lot: {
      all: () => new Map(lots.map(l => [l.id, l])),
      put(id, o) { const i = lots.findIndex(l => l.id === id); if (i >= 0) lots[i] = o; else lots.push(o); },
      del(id) { lots = lots.filter(l => l.id !== id); },
      after() { try { localStorage.setItem(LOT_STORE, JSON.stringify(lots)); } catch (e) { /* ignore */ } render(); },
    },
  };

  /* Only the page you are looking at is drawn on a change. The others are marked stale and drawn when you open them
     (redrawing every page on every change took 0.4 to 0.9 s with a big inventory). A page that is not listed in PAGE_NEEDS
     (the add forms, one buyer) draws everything, as before. */
  const PAGE_NEEDS = {
    overview: ['overview'], inventory: ['stock'], sold: ['sold'], buyers: ['buyers'],
    claims: ['claims'], 'claims-open': ['claims'],
    costs: ['costs'], 'costs-op': ['costs'], 'costs-pk': ['costs'], 'costs-mat': ['costs'], 'costs-matlist': ['costs'],
    collection: ['collect'],
    salepick: ['salepick'],
  };
  const stale = new Set();
  function drawers() {
    const d = new Map([
      ['stock', () => { renderSummary(); renderCosts(); renderSide(); renderTable(); drawChart(); }],
      ['overview', renderOverview], ['sold', renderSold], ['buyers', renderBuyers],
    ]);
    views.forEach((v, i) => d.set(v.key || 'view' + i, () => v.render()));
    return d;
  }
  // Draw what is stale and needed by this page (every stale part when the page is not in PAGE_NEEDS)
  function drawStale(page) {
    const need = PAGE_NEEDS[page];
    for (const [k, fn] of drawers()) if (stale.has(k) && (!need || need.includes(k))) { stale.delete(k); fn(); }
  }
  function render() {
    renderAlerts();
    // a view can put its data right before anything is drawn (bulk costs); it asks for a second draw when it did
    if (views.some(v => v.check && v.check())) return;
    const need = PAGE_NEEDS[current];
    for (const [k, fn] of drawers()) { if (!need || need.includes(k)) { stale.delete(k); fn(); } else stale.add(k); }
  }
  function resetFilters() {
    Object.assign(view, { q: '', game: 'all', status: 'stock', sort: 'days', dir: 'asc' });
    $('#fSearch').value = ''; $('#fStatus').value = 'stock'; $('#fGame').value = 'all';
  }
  const scrollToTable = () => $('#tableBlock').scrollIntoView({ behavior: 'smooth', block: 'start' });

  function wire() {
    // Rail + header
    initRail();
    $$('.rail-btn').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
    window.addEventListener('hashchange', () => go(location.hash.slice(1), true));
    $('#btnBell').addEventListener('click', () => go('claims-open'));
    $('#btnAdd').addEventListener('click', () => { window.Crew.openCardForm(); window.Crew.setAddMode('sale'); });

    // Inventory filters
    // wait for a short pause in typing, so the list is drawn once per word and not once per letter
    let searchTimer = 0;
    $('#fSearch').addEventListener('input', e => { view.q = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(renderTable, 140); });
    $('#fStatus').addEventListener('change', e => { view.status = e.target.value; renderTable(); });
    $('#fGame').addEventListener('change', e => { view.game = e.target.value; renderTable(); });
    $('#fSort').addEventListener('change', e => {
      const [k, d] = e.target.value.split(':');
      view.sort = k; view.dir = d; renderTable();
    });
    $$('[data-layout]').forEach(b => b.addEventListener('click', () => {
      view.layout = b.dataset.layout;
      try { localStorage.setItem('crew-inv-layout', view.layout); } catch (e) { /* ignore */ }
      renderTable();
    }));
    $('#view-inventory .inv thead').addEventListener('click', e => {
      const b = e.target.closest('[data-sort]');
      if (!b) return;
      const k = b.dataset.sort;
      view.dir = view.sort === k ? (view.dir === 'asc' ? 'desc' : 'asc') : (k === 'name' || k === 'status' ? 'asc' : 'desc');
      view.sort = k;
      renderTable();
    });
    $('#rows').addEventListener('click', e => {
      const star = e.target.closest('[data-star]');
      if (!star) return;
      const c = cards.find(x => x.id === star.dataset.star);
      c.watch = !c.watch; save(); renderTable();
    });
    $('#promoBtn').addEventListener('click', () => {
      resetFilters(); renderTable(); scrollToTable(); toast('In-stock cards, oldest first');
    });

    // Cost tiles
    $('#kpis').addEventListener('click', e => {
      if (e.target.closest('#kpiMat')) go('costs-mat');
    });
    // Tiles that jump to another tab
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-go]');
      if (!g) return;
      const [target, opt, arg] = g.dataset.go.split(':');
      if (target === 'inventory' && opt) {
        resetFilters();
        if (opt === 'over') { view.sort = 'delta'; view.dir = 'desc'; }
        if (opt === 'under') { view.sort = 'delta'; view.dir = 'asc'; }
        renderTable(); go('inventory'); setTimeout(scrollToTable, 60);
        toast({ aged: 'In-stock cards, oldest first', over: 'Most above market first', under: 'Most below market first', stock: 'Cards in stock' }[opt] || '');
      } else if (target === 'sold' && opt) {
        soldView.q = ''; soldView.month = '';
        if (opt === 'ym') soldView.month = arg;
        else if (opt === 'set') { soldView.range = 'all'; soldView.q = arg; }
        else soldView.range = 'all';
        renderSold(); go('sold');
        toast(opt === 'ym' ? `Sales in ${monthName(arg)}` : opt === 'set' ? `Sales from ${arg}` : 'All sold cards');
      } else go(target);
    });
    // Charts are made of non-button elements, so Enter and Space need to open them too
    document.addEventListener('keydown', e => {
      if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches || !e.target.matches('[role="button"][data-go]')) return;
      e.preventDefault();
      e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    // Press any card picture to see it bigger; press it again (or Escape) to close. This runs before the row or card
    // the picture sits in, so pressing a picture only zooms. The bigger copy of the picture loads in once it is ready.
    const ZOOMABLE = '.thumb.has-img img, img.g-pic, .rimg img, img.postpic, #invPhoto img, #formImg, .cpic img, .bill-qr img';
    const biggerPic = src => src.replace(/\/low\.(webp|png|jpe?g)$/i, '/high.$1').replace(/_200w\.jpg$/i, '_in_1000x1000.jpg').replace(/_SM\.png$/i, '.png');
    let zoomToken = 0;
    document.addEventListener('click', e => {
      const img = e.target.closest && e.target.closest(ZOOMABLE);
      if (!img || !img.currentSrc || img.closest('[data-pickopen], .pickitem')) return;
      e.preventDefault(); e.stopPropagation();
      const dlg = $('#zoomDlg'), big = $('#zoomImg'), src = img.currentSrc, hi = img.dataset.large || biggerPic(src), mine = ++zoomToken;
      big.referrerPolicy = 'no-referrer'; big.alt = img.alt || ''; big.src = src;
      if (hi !== src && /^https:/i.test(hi)) {
        const pre = new Image(); pre.referrerPolicy = 'no-referrer';
        pre.onload = () => { if (mine === zoomToken && dlg.open) big.src = hi; };
        pre.src = hi;
      }
      if (!dlg.open) dlg.showModal();
    }, true);
    $('#zoomDlg').addEventListener('click', () => $('#zoomDlg').close());
    $('#zoomDlg').addEventListener('close', () => { zoomToken++; $('#zoomImg').removeAttribute('src'); });

    // The Claimed badge on a card: who claimed it
    document.addEventListener('click', e => { const b = e.target.closest('[data-claimers]'); if (b) { e.preventDefault(); openClaimers(b.dataset.claimers); } });
    document.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-claimers]')) { e.preventDefault(); openClaimers(e.target.dataset.claimers); }
    });
    $('#claimersDlg').addEventListener('click', e => {
      if (e.target === e.currentTarget || e.target.closest('[data-close]')) return $('#claimersDlg').close();
      if (e.target.closest('[data-pending]')) { $('#claimersDlg').close(); window.Crew.go('claims-open'); }
    });
    // Open the card popup from any clickable table
    document.addEventListener('click', e => {
      const tr = e.target.closest('table.clickable tr[data-id]');
      if (!tr) return;
      if (e.target.closest('input, label, a, [data-open]')) return;
      if (e.target.closest('button') && !e.target.closest('.nm')) return;
      openDrawer(tr.dataset.id);
    });
    // A market price in the gallery opens its PriceCharting page in a new tab
    const openLink = el => { const u = el.dataset.open; if (/^https:\/\//i.test(u)) window.open(u, '_blank', 'noopener,noreferrer'); };
    document.addEventListener('click', e => { const el = e.target.closest('[data-open]'); if (el) openLink(el); });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest && e.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
      const el = e.target.closest && e.target.closest('[data-open]');
      if (el) { e.preventDefault(); openLink(el); }
    });
    $('#drawerBody').addEventListener('click', e => {
      if (e.target.closest('[data-close]')) return $('#drawer').close();
      const a = e.target.closest('[data-act]');
      if (a) act(a.dataset.act);
    });
    $('#drawer').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

    // Sold
    $('#sSearch').addEventListener('input', e => { soldView.q = e.target.value; renderSold(); });
    $('#sRange').addEventListener('change', e => { soldView.month = ''; soldView.range = e.target.value; renderSold(); });
    $('#btnExport').addEventListener('click', exportSold);

    // Sales vs spending: click a bar to see what is in it
    $('#ovLine').addEventListener('click', e => { const c = e.target.closest('[data-b]'); if (c) openFlow(+c.dataset.b); });
    $('#ovLine').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-b]')) { e.preventDefault(); openFlow(+e.target.dataset.b); } });
    $('#flowDlg').addEventListener('click', e => { if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('#flowDlg').close(); });
    // Sales vs spending: how far back to look
    $$('[data-flow]').forEach(b => b.addEventListener('click', () => { flow.range = +b.dataset.flow; renderFlow(); }));

    // Stock chart
    $$('.tabs [data-range]').forEach(b => b.addEventListener('click', () => {
      view.range = +b.dataset.range;
      $$('.tabs [data-range]').forEach(x => x.setAttribute('aria-selected', x === b));
      drawChart();
    }));
    const chartEl = $('#chartCard');
    chartEl.addEventListener('mousemove', chartHover);
    chartEl.addEventListener('touchmove', chartHover, { passive: true });
    chartEl.addEventListener('mouseleave', chartLeave);
    new ResizeObserver(() => drawChart()).observe($('#chart'));
  }

  /* =====================================================================
     Shared API for the Claims and Costs tabs
     ===================================================================== */
  window.Crew = {
    $, $$, money, signed, esc, plural, sum, fdate, isoDaysAgo, daysSince, toDate,
    icon, tile, thumb, cardCell, toast, copyText, ask, cardKey, FINISH, FINISH_SHORT,
    editBtn, findsCard, longList, inStock, hasCost, costOf, costTxt, claimValue, unitValue, profit, setOf, GAME, STATUS,
    get current() { return current; },
    railCollapsed, expandRail() { setRail(false); },
    get cards() { return cards; },
    get materials() { return materials; },
    setMaterials(list) { materials = list; saveMaterials(); },
    get lots() { return lots; },
    setLots(list) { lots = list; saveLots(); },
    save, render, go, openDrawer, views, safeUrl, syncAdapters, GAME_LABELS: GAME, LANG_LABELS, LANG_SHORT,
    addCards(list) { cards.unshift(...list); },
    removeCards(ids) { cards = cards.filter(c => !ids.has(c.id)); },
    start() { wire(); views.forEach(v => v.init && v.init()); render(); go(location.hash.slice(1) || 'overview'); },
  };
})();
