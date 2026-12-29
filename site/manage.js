/* Inventory management: the actions list on the sidebar's Inventory item (add, look up, CSV in and out),
   the add/edit card form, and the online card lookup. */
(() => {
  'use strict';
  const C = window.Crew, L = window.CrewLookup;
  const { $, $$, esc, money, plural, isoDaysAgo, toast } = C;

  /* =====================================================================
     Sidebar sub lists: Inventory (actions) and Sold (collection) open inside the left bar
     ===================================================================== */
  const SUBS = { inventory: { views: ['inventory', 'card', 'lookup', 'costs-pk', 'costs-op'] }, claims: { views: ['claims', 'claims-open'] }, sold: { views: ['sold', 'collection'] } };
  Object.entries(SUBS).forEach(([k, s]) => { s.btn = $(`.rail-btn[data-view="${k}"]`); s.list = $(`#sub-${k}`); });
  let openSub = null;
  const isPhone = () => innerWidth <= 760;
  function setSub(name) {
    openSub = name;
    Object.entries(SUBS).forEach(([k, s]) => { s.list.hidden = k !== name; s.btn.setAttribute('aria-expanded', String(k === name)); });
  }
  C.setSub = setSub;

  // Clicking a tab takes you there and opens its list; clicking it again closes the list.
  Object.entries(SUBS).forEach(([k, s]) => s.btn.addEventListener('click', () => {
    if (!isPhone() && C.railCollapsed()) C.expandRail(); // the list needs room, so open the bar
    const here = s.views.includes(C.current);
    setSub(here ? (openSub === k ? null : k) : k);
  }));
  document.addEventListener('crew:view', e => { if (openSub && !SUBS[openSub].views.includes(e.detail)) setSub(null); });
  document.addEventListener('click', e => { if (openSub && isPhone() && !e.target.closest('.rail')) setSub(null); });
  window.addEventListener('resize', () => { if (openSub && isPhone()) setSub(null); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && openSub && !document.querySelector('dialog[open]')) { const b = SUBS[openSub].btn; setSub(null); b.focus(); }
  });
  SUBS.inventory.list.addEventListener('click', e => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    if (isPhone()) setSub(null);
    ({ pk: () => C.go('costs-pk'), op: () => C.go('costs-op'), add: () => openCardForm(), lookup: () => openLookup('menu'), export: exportCsv, import: () => $('#importFile').click() })[b.dataset.m]();
  });
  // Light up the Stock page you are on: a game, or Add stock
  document.addEventListener('crew:view', e => {
    const on = { 'costs-pk': 'pk', 'costs-op': 'op', lookup: 'lookup' }[e.detail];
    $$('#sub-inventory [data-m][aria-pressed]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === on)));
  });

  /* =====================================================================
     Add / edit card form
     ===================================================================== */
  const form = $('#addForm');
  let editId = null;
  let returnTo = 'inventory';
  let photoData = ''; // a photo taken or chosen for this card (kept small, stored in this browser)

  // Language: English, Japanese, Chinese, Korean, or anything typed under Others
  let zhExact = ''; // a Chinese card found in a database keeps its Traditional or Simplified tag
  function setFormLang(v) {
    v = v || 'en'; zhExact = '';
    let sel = 'other', other = '';
    if (['en', 'ja', 'ko'].includes(v)) sel = v;
    else if (v === 'zh' || v === 'zh-tw' || v === 'zh-cn') { sel = 'zh'; zhExact = v === 'zh' ? '' : v; }
    else other = v === 'other' ? '' : (C.LANG_LABELS[v] || v);
    form.elements.lang.value = sel;
    form.elements.langOther.value = other;
    $('#langOtherField').hidden = sel !== 'other';
  }
  function formLang() {
    const sel = form.elements.lang.value;
    if (sel === 'other') return form.elements.langOther.value.trim() || 'other';
    if (sel === 'zh') return zhExact || 'zh';
    return sel;
  }
  form.elements.lang.addEventListener('change', () => {
    const sel = form.elements.lang.value;
    $('#langOtherField').hidden = sel !== 'other';
    if (sel !== 'zh') zhExact = '';
    if (sel === 'other') form.elements.langOther.focus();
  });

  function currentImage() { return photoData || C.safeUrl(form.elements.image.value.trim()); }
  function setImgPreview() {
    const url = currentImage();
    $('#formImgWrap').hidden = !url;
    $('#photoEmpty').hidden = !!url;
    if (url) $('#formImg').src = url;
    $('#photoClear').hidden = !photoData;
  }
  function fill(v) {
    $('#addLot').innerHTML = '<option value="">None</option>' + C.lots.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
    form.elements.lotId.value = v.lotId || '';
    form.elements.qty.value = 1;
    form.elements.finish.value = ['holo', 'reverse'].includes(v.finish) ? v.finish : 'normal';
    ['code', 'name', 'game', 'rarity', 'cond', 'cost', 'price', 'market', 'setName', 'priceUrl', 'opSet', 'notes'].forEach(k => {
      form.elements[k].value = v[k] === null || v[k] === undefined ? '' : v[k];
    });
    setFormLang(v.lang);
    const img = v.image || '';
    photoData = img.startsWith('data:') ? img : '';
    form.elements.image.value = photoData ? '' : img;
    setImgPreview();
    syncLotCost();
  }
  // A card in bulk stock costs what the bulk works out to per card (what you paid with shipping, divided by its number of
  // cards), so the cost box shows that and is not typed in. Picking no bulk again empties it for your own cost.
  function syncLotCost() {
    const box = form.elements.cost, id = form.elements.lotId.value;
    const each = id && C.lotEach ? C.lotEach(id) : null;
    if (each != null) {
      box.value = each.toFixed(2); box.readOnly = true; box.dataset.fromLot = '1';
      box.title = 'From the bulk stock: what you paid divided by its number of cards';
    } else {
      if (box.dataset.fromLot) box.value = '';
      box.readOnly = false; delete box.dataset.fromLot; box.title = '';
    }
    box.placeholder = id && each == null ? 'From bulk' : 'Add later';
  }
  form.elements.lotId.addEventListener('change', () => { syncLotCost(); moreSummary(); });

  // The closed "More details" line shows what is inside it (rarity, condition, set)
  function moreSummary() {
    const f = form.elements;
    $('#cfMoreSum').textContent = [f.rarity.value, C.FINISH_SHORT[f.finish.value] || '', f.cond.value, f.setName.value].filter(Boolean).join(' · ');
  }
  form.addEventListener('input', moreSummary);
  form.addEventListener('change', moreSummary);

  let marketTyped = false; // the market price box was typed in (not filled from a lookup)
  form.elements.market.addEventListener('input', () => { marketTyped = true; });
  function openCardForm({ card = null, prefill = null } = {}) {
    editId = card ? card.id : null;
    marketTyped = false;
    form.reset();
    // A card picked on the Look up page returns there after saving, so you can keep adding cards
    if (C.current !== 'card') returnTo = C.current;
    form.dataset.title = card ? 'Edit card' : 'Add a card';
    form.dataset.sub = card ? `${card.name} · ${card.code}` : 'Start with a photo, then fill in the details.';
    $('#addSubmit').textContent = card ? 'Save changes' : 'Add to inventory';
    $('#addStatusField').hidden = !card;
    $('#addQtyField').hidden = !!card;
    if (card) {
      fill({ ...card, price: card.price });
      form.elements.status.value = card.status;
      form.elements.status.disabled = !['listed', 'unlisted'].includes(card.status);
      if (card.unpriced && !(card.price > 0)) form.elements.price.value = '';
    } else {
      form.elements.status.disabled = true;
      fill({ game: 'op', lang: 'en', rarity: 'R', cond: 'NM', ...(prefill || {}) });
    }
    $('#cfMore').open = !!card || window.innerWidth >= 1100; // editing and wide screens show everything; a narrow screen keeps the extras folded away
    moreSummary();
    form.dataset.open = '1';
    $('#copiesN').value = 1;
    refreshCopies();
    C.go('card');
    if (C.setAddMode) C.setAddMode('card');
  }
  function closeForm() { delete form.dataset.open; C.go(returnTo); }
  C.openCardForm = openCardForm;
  // From the card popup: open the editor for this card and straight into the online lookup
  C.findOnline = card => { openCardForm({ card }); openLookup('form'); };

  // Shrink a photo so it is small enough to keep in the browser (about 30 to 60 KB)
  function downsize(file, maxSide = 480, quality = 0.78) {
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
  $('#photoFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { photoData = await downsize(file); setImgPreview(); toast('Photo added. It is kept in this browser.'); }
    catch (err) { toast("Couldn't read that picture. Try a JPG or PNG."); }
  });
  $('#photoClear').addEventListener('click', () => { photoData = ''; setImgPreview(); });

  form.addEventListener('input', e => { if (e.target.name === 'image') setImgPreview(); });
  form.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeForm(); });
  $('#formLookup').addEventListener('click', () => {
    openLookup('form');
  });

  form.addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(form);
    const costRaw = String(f.get('cost') || '').trim();
    const imageRaw = String(f.get('image') || '').trim();
    if (imageRaw && !C.safeUrl(imageRaw)) return toast('Image links must start with https://');
    const rarityRaw = String(f.get('rarity') || '').trim() || 'R';
    const vals = {
      code: String(f.get('code')).trim().toUpperCase(), name: String(f.get('name')).trim(), game: f.get('game'), lang: formLang(),
      rarity: rarityRaw.length <= 4 ? rarityRaw.toUpperCase() : rarityRaw, cond: f.get('cond'),
      cost: costRaw === '' ? null : Math.max(0, parseFloat(costRaw) || 0),
      price: String(f.get('price') || '').trim() === '' ? null : parseFloat(f.get('price')), market: parseFloat(f.get('market')) || 0,
      image: photoData || imageRaw, setName: String(f.get('setName') || '').trim(),
      priceUrl: C.safeUrl(String(f.get('priceUrl') || '').trim()), opSet: String(f.get('opSet') || '').trim(), finish: ['holo', 'reverse'].includes(f.get('finish')) ? f.get('finish') : '', notes: String(f.get('notes') || '').trim(),
      lotId: String(f.get('lotId') || ''),
    };
    const qty = Math.max(1, Math.min(200, parseInt(f.get('qty'), 10) || 1));
    if (!vals.name || !vals.code) return toast('Add a name and a card code. For a card with no code, make one up like CUSTOM-001.');
    // The listed price is optional: left empty, it is 0 and the card shows "Add price" until you set one
    let priced = '';
    if (vals.price === null) {
      vals.price = 0;
      vals.unpriced = true;
      priced = 'no listed price yet';
    } else if (!(vals.price >= 0)) return toast('Enter a listed price of S$0 or more, or leave it empty.');
    else vals.unpriced = false;

    // a market price typed in by hand is kept: the shop's price never replaces it
    const mktSrc = marketTyped && vals.market > 0 ? 'manual' : '';
    if (editId) {
      const c = C.cards.find(x => x.id === editId);
      const prevLot = c.lotId || '';
      const prevMkt = Number(c.market) || 0;
      Object.assign(c, vals);
      if (mktSrc) c.mktSrc = mktSrc;
      else if (marketTyped || Math.abs(prevMkt - vals.market) >= 0.005) delete c.mktSrc; // cleared, or filled from a lookup: the shop prices it again
      ['image', 'setName', 'priceUrl', 'opSet', 'finish', 'notes', 'lotId', 'unpriced'].forEach(k => { if (!vals[k]) delete c[k]; });
      if (vals.lotId !== prevLot) { if (vals.lotId) C.allocateLot(vals.lotId); if (prevLot) C.allocateLot(prevLot); }
      delete c.picTried;
      if (!form.elements.status.disabled) c.status = f.get('status');
      toast(priced ? `${c.name} saved, ${priced}` : `${c.name} saved`);
    } else {
      const { image, setName, priceUrl, opSet, finish, notes, lotId, ...core } = vals;
      const made = [];
      for (let i = 0; i < qty; i++) {
        const c = { id: `c${Date.now()}_${i}`, ...core, status: 'listed', watch: false, addedAt: isoDaysAgo(0) };
        if (!c.unpriced) delete c.unpriced;
        if (image) c.image = image;
        if (setName) c.setName = setName;
        if (priceUrl) c.priceUrl = priceUrl;
        if (opSet) c.opSet = opSet;
        if (finish) c.finish = finish;
        if (notes) c.notes = notes;
        if (lotId) c.lotId = lotId;
        if (mktSrc) c.mktSrc = mktSrc;
        made.push(c);
      }
      C.addCards(made);
      if (lotId) C.allocateLot(lotId);
      const tail = priced ? `, ${priced}` : '';
      // the same card already in stock counts as more copies of it
      const sameStock = x => (x.status === 'listed' || x.status === 'unlisted') && C.cardKey({ ...x, status: 'listed' }) === C.cardKey({ ...made[0], status: 'listed' });
      const have = C.cards.filter(sameStock).length;
      const haveTxt = have > qty ? ` You now have ${have} of this card.` : '';
      const msg = qty > 1 ? `${qty} copies of ${core.name} added${tail}` : (core.cost === null && !lotId ? `${core.name} added${tail}. Add its cost in the Costs tab.` : `${core.name} added to inventory${tail}`);
      toast(haveTxt ? msg + (/[.!]$/.test(msg) ? '' : '.') + haveTxt : msg);
    }
    closeForm(); C.save(); C.render();
    setTimeout(autoPictures, 400);
    setTimeout(autoMarket, 2500);
  });

  // Every card entry has its own Edit button
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-edit]');
    if (!b || e.target.closest('[data-open], [data-claimers], a')) return;
    const card = C.cards.find(c => c.id === b.dataset.edit);
    if (card) openCardForm({ card });
  });

  // Copies and delete live in the Edit card page. Each copy is its own row so it can be sold on its own.
  const sameCard = (a, b) => a.game === b.game && a.code === b.code && (a.lang || 'en') === (b.lang || 'en') && a.cond === b.cond;
  const unsold = c => c.status === 'listed' || c.status === 'unlisted';
  function editCard() { return C.cards.find(x => x.id === editId); }
  function refreshCopies() {
    const c = editCard();
    $('#copiesBox').hidden = !c;
    if (!c) return;
    const all = C.cards.filter(x => sameCard(x, c)), open = all.filter(unsold);
    $('#copiesInfo').textContent = `You hold ${plural(all.length, 'copy', 'copies')} of this card (same code, language and condition), ${open.length} not yet claimed or sold.`;
    $('#delAll').hidden = open.length < 2;
    $('#delAll').textContent = `Delete all ${open.length} unsold copies`;
  }
  $('#copiesAdd').addEventListener('click', () => {
    const src = editCard();
    if (!src) return;
    const count = Math.min(200, parseInt($('#copiesN').value, 10) || 0);
    if (count < 1) return toast('Enter how many copies to add.');
    const made = [];
    for (let i = 0; i < count; i++) {
      const { id, status, buyer, claimedAt, claimPrice, tgTitle, soldAt, soldPrice, soldWas, picTried, watch, addedAt, ...rest } = src;
      made.push({ ...rest, id: `c${Date.now()}_${i}`, status: 'listed', watch: false, addedAt: isoDaysAgo(0) });
    }
    C.addCards(made);
    if (src.lotId) C.allocateLot(src.lotId);
    C.save(); C.render(); refreshCopies();
    $('#copiesN').value = 1;
    toast(`${plural(count, 'copy', 'copies')} of ${src.name} added`);
  });
  function deleteCards(list, label) {
    const claimed = list.filter(c => c.status === 'claimed').length;
    const msg = `Delete ${label}?` + (claimed ? ` ${plural(claimed, 'is', 'are')} claimed by a buyer.` : '') + " This can't be undone.";
    C.ask({ title: `Are you sure you want to delete ${label}?`, message: msg.replace(/^Delete [^?]*\?\s*/, ''), ok: 'Delete' }).then(yes => {
      if (!yes) return;
      const lots = new Set(list.map(c => c.lotId).filter(Boolean));
      C.removeCards(new Set(list.map(c => c.id)));
      lots.forEach(l => C.allocateLot(l));
      closeForm(); C.save(); C.render();
      toast(`Deleted ${label}`);
    });
  }
  $('#delOne').addEventListener('click', () => { const c = editCard(); if (c) deleteCards([c], c.name); });
  $('#delAll').addEventListener('click', () => {
    const c = editCard();
    if (c) { const list = C.cards.filter(x => sameCard(x, c) && unsold(x)); deleteCards(list, plural(list.length, 'unsold copy', 'unsold copies') + ` of ${c.name}`); }
  });

  /* =====================================================================
     Online lookup
     ===================================================================== */
  const lform = $('#lookupForm');
  let lReturn = 'inventory';
  const PAGE = 60;
  let lShown = PAGE;
  let lScroll = null; // where the results list was scrolled to when a card was picked, so coming back lands on the same spot
  let lGame = 'pk', lFrom = 'menu', lResults = [], searchToken = 0, lSource = 'ptcg', lLang = (() => { try { return localStorage.getItem('crew-lookup-lang') || 'en'; } catch (e) { return 'en'; } })();

  /* Search results that are not real cards are dropped:
     - rows named 同上 or 〃 ("same as above", the ditto mark in a Japanese card list), which the card databases list by mistake
     - a result with no picture when the same card (same code) is also in the list with a picture, like SV-P-166 beside SVP-166 */
  const NOT_A_NAME = /^\s*(同上|〃|"|”|＂)\s*$/;
  const codeKey = r => [r.game, r.lang || 'en', String(r.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(?<=\D)0+(?=\d)/g, '')].join('|');
  function cleanResults(list) {
    const pictured = new Set(list.filter(r => r.image).map(codeKey));
    return list.filter(r => !NOT_A_NAME.test(String(r.name || '')) && (r.image || !pictured.has(codeKey(r))));
  }

  const CORE_LANGS = ['en', 'ja', 'zh', 'ko'];
  const isCore = v => CORE_LANGS.includes(v);
  // A search shows only cards in the language picked: Japanese shows Japanese cards, Chinese shows every Chinese card
  // (Traditional and Simplified), and so on. A language under Others has no card list of its own, so nothing is hidden.
  const inPickedLang = r => !isCore(lLang) || (lLang === 'zh' ? /^zh/.test(r.lang || '') : (r.lang || 'en') === lLang);
  // Last choice from before: old Chinese tags become plain Chinese, anything else is shown under Others
  lLang = isCore(lLang) ? lLang : (lLang === 'zh-tw' || lLang === 'zh-cn') ? 'zh' : (lLang === 'other' ? 'other' : (C.LANG_LABELS[lLang] || lLang));
  const LANG_NOTE = {
    pk: "Type the English name (like Charizard ex), the card's own name, or a set code and number. English names are matched through the Pokédex number, so you get every print in that language. Chinese looks in both Traditional and Simplified.",
    op: 'One Piece cards are found by English name or code. Japanese uses the official Japanese picture and Chinese uses the official Traditional Chinese picture. Korean prints use the English picture (the art is the same), so add your own photo if you want the exact print.',
    other: 'Other languages are not in the free databases. You get the English prints (same art), and the card is saved under the language you type. Check the card number against your card.',
  };
  function fillLangOptions() {
    const others = !isCore(lLang);
    $$('#lookupLangSeg [data-lang]').forEach(b => b.setAttribute('aria-checked', String(others ? b.dataset.lang === 'other' : b.dataset.lang === lLang)));
    $('#lookupOtherWrap').hidden = !others;
    if (others && document.activeElement !== $('#lookupOther')) $('#lookupOther').value = lLang === 'other' ? '' : lLang;
  }
  // Other languages always use TCGdex (Pokémon) or the official site pictures (One Piece)
  function syncLookupControls() {
    $('#lookupSourceWrap').hidden = lGame !== 'pk' || lLang !== 'en';
  }
  function setLang(v) {
    lLang = v;
    try { localStorage.setItem('crew-lookup-lang', v); } catch (e) { /* ignore */ }
    fillLangOptions(); syncLookupControls();
    if (v === 'other') { $('#lookupOther').focus(); return; }
    if (lMode === 'sets') { renderSets(); return; }
    if ($('#lookupQ').value.trim()) lform.requestSubmit();
  }
  const GAME_HINT = {
    pk: 'Card name, code or set, e.g. Charizard ex, OBF-125 or Obsidian Flames', op: 'Card name, code or set, e.g. Luffy, OP05-119 or OP05',
  };
  function setLookupGame(g) {
    lGame = g;
    fillLangOptions(); syncLookupControls();
    $$('#lookupGames [data-game]').forEach(b => b.setAttribute('aria-checked', b.dataset.game === g));
    $('#lookupQ').placeholder = GAME_HINT[g] || GAME_HINT.pk;
  }
  const setStatus = (msg, isError) => { const s = $('#lookupStatus'); s.textContent = msg; s.classList.toggle('err', !!isError); };

  function openLookup(from, opts = {}) {
    lFrom = from;
    if (from !== 'lot') lLot = '';
    if (from === 'form' || from === 'lot') setMode('cards'); // looking up the card for the form you are filling in, or for bulk stock
    if (from === 'lot') {
      setLookupGame(opts.game === 'op' ? 'op' : 'pk');
      $('#lookupQ').value = '';
    } else if (from === 'form') {
      lLang = formLang();
      if (lLang === 'zh-tw' || lLang === 'zh-cn') lLang = 'zh';
      else if (!isCore(lLang) && lLang !== 'other') lLang = C.LANG_LABELS[lLang] || lLang;
      const fg = form.elements.game.value;
      setLookupGame(fg === 'op' ? 'op' : 'pk');
      $('#lookupQ').value = form.elements.code.value.trim() || form.elements.name.value.trim();
    } else {
      // opened from a game's stock page: start on that game
      setLookupGame(C.current === 'costs-op' ? 'op' : C.current === 'costs-pk' ? 'pk' : lGame);
      $('#lookupQ').value = '';
    }
    $('[data-close-lookup]').hidden = from !== 'form' && from !== 'lot'; // Back only when you came from the card form or bulk stock
    lScroll = null;
    lResults = []; $('#lookupGrid').innerHTML = ''; setStatus('');
    if (C.current !== 'lookup') lReturn = C.current;
    C.go('lookup');
    $('#lookupQ').focus();
    if ($('#lookupQ').value) lform.requestSubmit();
  }

  // Add a card from bulk stock: straight to the online search, on that bulk's game and language. Every card picked while
  // this is on goes into that bulk (its cost comes from it), and saving one brings you back here for the next. Back
  // returns to the Bulk page.
  let lLot = '';
  C.addToLot = (lotId, game = 'pk', lang = 'ja') => {
    lLang = lang === 'zh-tw' || lang === 'zh-cn' ? 'zh' : isCore(lang) ? lang : 'ja';
    fillLangOptions();
    openLookup('lot', { game });
    lLot = lotId;
    const lot = C.lots.find(l => l.id === lotId);
    setStatus(lot ? `Search for a card to add to ${lot.name}. Each card you pick goes into it.` : '');
  };

  const priceHtml = r => r.priceSgd != null
    ? `<b>${money(r.priceSgd)}</b>${r.priceUsd != null ? `<small> · US$${r.priceUsd.toFixed(2)}</small>` : ''}${r.priceJpy ? `<small> · ¥${Number(r.priceJpy).toLocaleString('en-US')}</small>` : ''}`
    : '<span class="sub">No market price</span>';

  // If a result's picture does not load, try its backup picture; if that fails too, leave the box without one
  window.CrewImgFallback = img => {
    let list = [];
    try { list = JSON.parse(img.dataset.fb || '[]'); } catch (e) { list = []; }
    const next = list.find(u => u !== img.getAttribute('src'));
    if (next) {
      img.dataset.fb = JSON.stringify(list.filter(u => u !== next));
      img.src = next;
      const r = lResults[+img.dataset.idx];
      if (r) r.image = next; // what gets saved is the picture that really loaded
    } else {
      const box = img.parentElement;
      img.remove();
      if (box && !box.querySelector('.sub')) box.innerHTML = '<span class="sub">No image</span>';
    }
  };

  /* ---------- Traditional Chinese pictures from the official Taiwan site ----------
     The free databases have no picture for most Chinese Sword & Shield cards. The Taiwan Pokémon Card site has them, in card order
     per set (read through this site's /pktw helper). A set's list is only used when it has as many cards as ours, numbered 1..N,
     and its first and last picture carry card numbers 1 and N, so a picture is never attached to the wrong card. */
  const twSets = new Map();
  function twSet(set) {
    if (!twSets.has(set)) {
      twSets.set(set, (async () => {
        try {
          if (typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return null;
          if (!window.CrewCatalog || !(await window.CrewCatalog.has())) return null;
          const info = await window.CrewCatalog.setInfo('zh-tw', set);
          if (!info.contiguous) return null;
          const res = await fetch(`${location.origin}/pktw?exp=${encodeURIComponent(set)}`, { signal: AbortSignal.timeout(30000) });
          if (!res.ok) return null;
          const d = await res.json();
          return d && Array.isArray(d.ids) && d.ids.length === info.count && d.first === 1 && d.last === info.count ? d.ids : null;
        } catch (e) { return null; }
      })());
    }
    return twSets.get(set);
  }
  async function twPicture(set, number) {
    const n = parseInt(number, 10);
    if (!set || !(n >= 1)) return '';
    const ids = await twSet(set), id = ids && ids[n - 1];
    return id ? `https://asia.pokemon-card.com/tw/card-img/tw${String(id).padStart(8, '0')}.png` : '';
  }
  async function fillTaiwanPictures(token) {
    const need = lResults.filter(r => r.lang === 'zh-tw' && !r.image && r.setCode);
    let changed = false;
    for (const r of need.slice(0, 400)) {
      const url = await twPicture(r.setCode, r.number);
      if (url) { r.image = r.imageLarge = url; r.imageNote = 'Picture from the official Taiwan site'; changed = true; }
    }
    if (changed && token === searchToken) renderResults(null, false, 0);
  }

  /* ---------- Market prices for Japanese cards from TCGplayer ----------
     The free databases have no price for Japanese cards. TCGplayer lists most Japanese sets (read through this site's /tcgcsv helper),
     in US$, and a card is matched by its set code and number. Left out when two products share a number, so a price is never guessed. */
  const tcgSets = new Map();
  function tcgList(cat, set) {
    const key = `${cat}:${set}`;
    if (!tcgSets.has(key)) {
      tcgSets.set(key, (async () => {
        try {
          if (typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return null;
          const res = await fetch(`${location.origin}/tcgcsv?cat=${cat}&set=${encodeURIComponent(set)}`, { signal: AbortSignal.timeout(30000) });
          if (!res.ok) return null;
          const list = await res.json();
          return Array.isArray(list) ? list : null;
        } catch (e) { return null; }
      })());
    }
    return tcgSets.get(key);
  }
  const tcgSet = set => tcgList(85, set);
  // a product with the right set code and number must be the same card too (see CrewCatalog.sameCard)
  const namesAgree = (a, b) => !window.CrewCatalog || window.CrewCatalog.sameCard(a, b);
  // One TCGplayer product per card number: when a number also has pattern prints ("(Poke Ball Pattern)", "(Mirror Holofoil)"), the plain print is the card
  const plainProduct = (list, n) => {
    const hits = list.filter(p => p.n === n);
    if (hits.length === 1) return hits[0];
    const plain = hits.filter(p => !/\)\s*$/.test(String(p.name || '')));
    return plain.length === 1 ? plain[0] : null;
  };
  // US$ market price, 0 when TCGplayer has none for that card, null when the list could not be read.
  // A card named "... (Master Ball Pattern)" is priced from that pattern's own product, anything else from the plain print.
  async function tcgPriceUsd(set, number, cardName = '', cat = 85) {
    const n = parseInt(number, 10);
    if (!set || !(n >= 1)) return 0;
    const list = await tcgList(cat, set);
    if (!list) return null;
    const note = patternOf(cardName).toLowerCase();
    const mine = list.filter(p => p.n === n && namesAgree(p.name, cardName));
    const hit = note ? (mine.filter(p => patternOf(p.name).toLowerCase() === note)[0] || null) : plainProduct(mine, n);
    return hit && hit.p > 0 ? hit.p : 0;
  }
  async function fillMarketPrices(token) {
    const need = lResults.filter(r => r.game === 'pk' && r.lang === 'ja' && r.priceSgd == null && r.setCode && !r.isPattern);
    if (!need.length) return;
    const fx = await L.rates();
    let changed = false;
    // Yuyu-tei's market price first, for the sets with the most results (up to six, so a wide search stays quick)
    const counts = new Map();
    need.forEach(r => counts.set(r.setCode, (counts.get(r.setCode) || 0) + 1));
    const shopSets = new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(x => x[0]));
    const rate = await jpyPerSgd();
    for (const r of need.slice(0, 300)) {
      if (shopSets.has(r.setCode)) {
        const jpy = await yyPkJpy({ code: `${r.setCode}-${r.number}`, setCode: r.setCode, number: r.number, name: r.name, setName: r.setName });
        if (jpy > 0) { r.priceJpy = jpy; r.priceUsd = null; r.priceSgd = Math.round(jpy * rate * 100) / 100; r.priceNote = 'Market price from Yuyu-tei (between its sell and buy price, in yen), converted'; changed = true; continue; }
      }
      const usd = await tcgPriceUsd(r.setCode, r.number, r.baseName || r.name);
      if (usd > 0 && fx) { r.priceUsd = usd; r.priceSgd = Math.round(usd * fx.sgdPerUsd * 100) / 100; r.priceNote = 'Market price from TCGplayer'; changed = true; }
    }
    if (changed && token === searchToken) renderResults(null, false, 0);
  }

  /* ---------- Market prices for Japanese One Piece cards from Yuyu-tei ----------
     TCGplayer only has the English One Piece cards. Yuyu-tei, a Japanese card shop, lists every Japanese set in yen (read through this site's
     /yuyutei helper). A card is matched by its code and its print (plain, parallel = alternate art, super parallel, manga, SP); when the
     print cannot be told apart, no price is shown rather than a guess. The market price is halfway between what the shop sells the
     card for and what it pays for one (see yyMid), converted to S$. */
  // What a card really changes hands for sits between the shop's selling price and its buying price, so the market price is the
  // halfway point. A card the shop is not buying, or pays next to nothing for (bulk: ¥120 to sell, ¥2 to buy), keeps the selling price.
  const yyMid = e => (e.buy >= 0.2 * e.jpy ? Math.round((e.jpy + e.buy) / 2) : e.jpy);
  const yySets = new Map();
  function yySet(set, game = 'opc') {
    const key = `${game}|${set}`;
    if (!yySets.has(key)) {
      yySets.set(key, (async () => {
        try {
          if (typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return null;
          const res = await fetch(`${location.origin}/yuyutei?${game === 'poc' ? 'game=poc&' : ''}set=${encodeURIComponent(set)}&v=2`, { signal: AbortSignal.timeout(30000) });
          const list = res.ok ? await res.json() : null;
          if (Array.isArray(list)) return list;
        } catch (e) { /* try again later */ }
        yySets.delete(key); // not kept, so the next check asks again
        return null;
      })());
    }
    return yySets.get(key);
  }
  let jpyPromise = null;
  const jpyPerSgd = () => {
    if (!jpyPromise) {
      jpyPromise = fetch('https://api.frankfurter.dev/v1/latest?from=JPY&to=SGD', { signal: AbortSignal.timeout(8000) })
        .then(r => r.json()).then(d => (d && d.rates && d.rates.SGD > 0 ? d.rates.SGD : 0.0087)).catch(() => 0.0087);
    }
    return jpyPromise;
  };
  // The shop lists a print on the page of the booster it came in: an SP or alternate-art reprint of OP01-047 is on the OP04 page, not OP01's. Prefer that booster, else the card's own set.
  const opSetOf = (code, boosterId = '') => {
    const booster = String(boosterId || '').replace('-', '').toLowerCase();
    if (/^(op|st|eb|prb)\d{2}$/.test(booster)) return booster;
    const set = String(code || '').split('-')[0].toLowerCase();
    return /^(op|st|eb|prb)\d{2}$/.test(set) ? set : '';
  };
  function yyPick(list, code, text) {
    const t = String(text || '').toLowerCase();
    const manga = /manga/.test(t), superPar = /super parallel/.test(t), alt = /alternate art|parallel|\balt\b/.test(t), sp = /\bsp\b/.test(t);
    // The shop marks an alternate art as (パラレル) with a P- rarity (P-SR...), an SP print with the rarity SP, and a manga print as (スーパーパラレル)
    const gold = /\bgold\b/.test(t), silver = /\bsilver\b/.test(t), signed = /signature|signed/.test(t);
    const hits = list.filter(e => {
      if (String(e.code).toUpperCase() !== String(code).toUpperCase()) return false;
      const n = e.name, par = /パラレル/.test(n), sup = /スーパーパラレル/.test(n), comic = /コミック/.test(n), isSp = e.rarity === 'SP';
      // gold, silver and signed prints are listed apart from the normal ones
      if (gold !== /金パラ/.test(n) || silver !== /銀パラ/.test(n) || signed !== /サイン入り/.test(n)) return false;
      if (manga || superPar) return sup || comic;
      if (sp && !alt) return isSp;
      if (alt) return par && !isSp && !sup && !comic;
      return !par && !isSp && !/^P-/.test(e.rarity);
    });
    if (hits.length === 1) return hits[0];
    // two listings at one price (for example the versions before and after a text or art correction): that price is the card's
    if (hits.length > 1 && hits.every(e => e.jpy === hits[0].jpy)) return hits[0];
    // several plain prints (for example with and without a stamp): the one with no note is the card
    const bare = hits.filter(e => !/[(（]/.test(e.name));
    return bare.length === 1 ? bare[0] : null;
  }
  // yen price for one card: 0 when the shop has no matching print, null when the list could not be read
  async function yyJpy(code, text, boosterId = '') {
    const set = opSetOf(code, boosterId);
    if (!set) return 0;
    const list = await yySet(set);
    if (!list) return null;
    const hit = yyPick(list, code, text);
    return hit ? yyMid(hit) : 0;
  }
  /* ---------- Market prices for Japanese Pokémon cards from Yuyu-tei ----------
     TCGplayer has few sales of Japanese cards, so their prices there are often off. Yuyu-tei lists every Japanese Pokémon set in yen too.
     A card's set is found by its code (M6A → the shop's m06a page); where the shop gives two sets one code (the halves of XY11) or another code
     (THE BEST OF XY is its [HP]), by the set's name. The card is then matched by its number, and its name must agree, so a wrong set
     gives no price rather than another card's. */
  let yyPkList = null;
  const yyPkSets = () => yyPkList || (yyPkList = (async () => {
    try {
      if (typeof location === 'undefined' || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return null;
      const res = await fetch(`${location.origin}/yuyutei?game=poc&sets=1`, { signal: AbortSignal.timeout(30000) });
      const list = res.ok ? await res.json() : null;
      if (Array.isArray(list) && list.length) return list;
    } catch (e) { /* try again later */ }
    yyPkList = null;
    return null;
  })());
  const yyKey = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s「」『』・:：!！?？.,'"’\-–—()（）]/g, '');
  async function yyPkSlug(setCode, setName) {
    const list = await yyPkSets();
    if (!list) return null;
    const code = String(setCode || '').toUpperCase();
    const same = list.filter(s => s[1] === code);
    if (same.length === 1) return same[0][0];
    // by name: "XY BREAK 拡張パック「冷酷の反逆者」" is the shop's "冷酷の反逆者"
    const full = String(setName || '').replace(/^.*·\s*/, '');
    const want = yyKey((full.match(/[「『]([^」』]+)[」』]/) || [])[1] || full);
    if (want.length < 3) return '';
    const named = pool => pool.filter(s => { const t = yyKey(s[2]); return t.length >= 3 && (t.includes(want) || want.includes(t)); });
    const base = code.replace(/[A-Z]+$/, '');
    for (const pool of [same, list.filter(s => base && s[1] === base), list]) {
      const hits = named(pool);
      if (hits.length === 1) return hits[0][0];
    }
    return '';
  }
  // The shop writes a pattern print as ピカチュウ(マスターボールミラー), アゲハント(ボール柄/ミラー仕様) or (エネルギーマーク柄/ミラー仕様);
  // the plain print has no note or one like (R仕様). Each pattern: the words to look for, most exact first.
  const YY_PATTERN = [[/master ?ball/i, ['マスターボール']], [/pok[eé] ?ball/i, ['モンスターボール', 'ボール柄']], [/quick ?ball/i, ['クイックボール', 'ボール柄']],
    [/friend ?ball/i, ['フレンドボール', 'ボール柄']], [/love ?ball/i, ['ラブボール', 'ボール柄']], [/rocket/i, ['ロケット団マーク']], [/ball/i, ['ボール柄']], [/energy/i, ['エネルギー']], [/mirror/i, ['ミラー']]];
  const yyPatterned = name => /ミラー|柄/.test(name);
  function yyPkPick(list, number, cardName) {
    const no = String(number || '').replace(/^0+(?=\d)/, '').toUpperCase();
    const hits = list.filter(e => String(e.n).replace(/^0+(?=\d)/, '').toUpperCase() === no);
    if (!hits.length) return null;
    const full = String(cardName || '');
    const base = yyKey(full.replace(/\s*\(.*?\)\s*/g, ''));
    const note = patternOf(full);
    // the name must agree when it is written in Japanese (a card number from another set would give another card)
    const sameName = e => (!/[^\x20-\x7e]/.test(full) ? namesAgree(e.name, full) : (() => { const n = yyKey(String(e.name).replace(/[(（][^)）]*[)）]/g, '')); return n && (n.includes(base) || base.includes(n)); })());
    let pick = hits.filter(sameName);
    if (note) {
      const words = (YY_PATTERN.find(p => p[0].test(note)) || [])[1] || [];
      const patterned = pick.filter(e => yyPatterned(e.name));
      let found = [];
      for (const w of words) { found = patterned.filter(e => String(e.name).includes(w)); if (found.length) break; }
      // a plain "Mirror" print: the mirror one that is not a ball or energy pattern
      if (/^mirror/i.test(note) && found.length > 1) found = found.filter(e => !/柄|ボール/.test(e.name));
      pick = found;
    } else {
      pick = pick.filter(e => !yyPatterned(e.name));
      if (pick.length > 1) {
        const bare = pick.filter(e => !/[(（]/.test(e.name));
        if (bare.length) pick = bare;
      }
    }
    if (pick.length === 1 || (pick.length > 1 && pick.every(e => e.jpy === pick[0].jpy))) return pick[0];
    return null;
  }
  // yen price for one Japanese Pokémon card: 0 when the shop has no matching card, null when its lists could not be read
  async function yyPkJpy(c) {
    const code = String(c.code || ''), cut = code.lastIndexOf('-');
    if (cut <= 0) return 0;
    const slug = await yyPkSlug(c.setCode || code.slice(0, cut), c.setName);
    if (slug === null) return null;
    if (!slug) return 0;
    const list = await yySet(slug, 'poc');
    if (!list) return null;
    const hit = yyPkPick(list, c.number || code.slice(cut + 1), c.name);
    return hit ? yyMid(hit) : 0;
  }
  async function fillOpPrices(token) {
    const need = lResults.filter(r => r.game === 'op' && r.lang === 'ja' && r.priceSgd == null && opSetOf(r.code, r.setId));
    if (!need.length) return;
    const rate = await jpyPerSgd();
    let changed = false;
    // a search can touch many sets: price the ones with the most cards first, up to eight
    const counts = new Map();
    need.forEach(r => counts.set(opSetOf(r.code, r.setId), (counts.get(opSetOf(r.code, r.setId)) || 0) + 1));
    const sets = new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0]));
    for (const r of need.slice(0, 400)) {
      if (!sets.has(opSetOf(r.code, r.setId))) continue;
      const jpy = await yyJpy(r.code, `${r.name} ${r.variant || ''}`, r.setId);
      if (jpy > 0) { r.priceJpy = jpy; r.priceUsd = null; r.priceSgd = Math.round(jpy * rate * 100) / 100; r.priceNote = 'Market price from Yuyu-tei (between its sell and buy price, in yen), converted'; changed = true; }
    }
    if (changed && token === searchToken) renderResults(null, false, 0);
  }

  /* ---------- Pattern prints: Poké Ball, Master Ball, Quick Ball, Mirror Holofoil and the like ----------
     TCGplayer lists each of these as its own product (with its own picture and price), for English and Japanese sets. Each one is added to the
     results right after its normal card, named like "Bulbasaur (Master Ball Pattern)". */
  const PATTERN = /\(([^)]*(?:pattern|mirror)[^)]*)\)\s*$/i;
  const patternOf = name => { const m = String(name || '').match(PATTERN); return m ? m[1].trim() : ''; };
  let patternFor = null; // the results list that has been expanded, so each list is only done once
  async function addPatternPrints(token) {
    const base = lResults;
    if (patternFor === base) return;
    patternFor = base;
    const cand = base.filter(r => r.game === 'pk' && (r.lang === 'ja' || r.lang === 'en') && r.setCode && /^\d+$/.test(String(r.number)) && !r.isPattern);
    if (!cand.length) return;
    // The sets in this search: the newest first (that is where pattern prints are), then the ones with the most cards, up to sixteen
    const era = id => (/^(M\d|MC|MF|M-P)/i.test(id) ? 0 : /^SV/i.test(id) ? 1 : /^SM/i.test(id) ? 3 : /^S\d|^S[A-Z]/i.test(id) ? 2 : /^XY/i.test(id) ? 4 : /^BW/i.test(id) ? 5 : 6);
    const counts = new Map();
    cand.forEach(r => { const k = `${r.lang === 'ja' ? 85 : 3}:${r.setCode}`; counts.set(k, (counts.get(k) || 0) + 1); });
    const keys = [...counts].sort((a, b) => (era(a[0].split(':')[1]) - era(b[0].split(':')[1])) || (b[1] - a[1])).slice(0, 16).map(x => x[0]);
    const lists = new Map();
    for (const k of keys) { const [cat, set] = k.split(':'); lists.set(k, await tcgList(cat, set)); }
    const fx = await L.rates().catch(() => null);
    const out = [];
    let added = 0;
    for (const r of base) {
      out.push(r);
      const list = r.game === 'pk' && !r.isPattern ? lists.get(`${r.lang === 'ja' ? 85 : 3}:${r.setCode}`) : null;
      if (!list || !/^\d+$/.test(String(r.number))) continue;
      const n = parseInt(r.number, 10);
      for (const p of list) {
        if (p.n !== n || !namesAgree(p.name, r.baseName || r.name)) continue;
        const note = patternOf(p.name);
        if (!note) continue;
        const usd = p.p > 0 ? p.p : null;
        out.push({
          ...r, name: `${r.name} (${note})`, baseName: r.baseName || r.name, variant: note, isPattern: true, local: false,
          // TCGplayer has no picture for some pattern products (new sets). It is the same artwork as the normal card, so that card's picture is the fallback.
          image: `https://tcgplayer-cdn.tcgplayer.com/product/${p.id}_200w.jpg`, imageLarge: `https://tcgplayer-cdn.tcgplayer.com/product/${p.id}_in_1000x1000.jpg`, imageAlt: '',
          imageFallbacks: [...new Set([r.image, r.imageLarge, ...(r.imageFallbacks || [])].filter(u => u && C.safeUrl(u)))],
          imageNote: 'Picture from TCGplayer', priceUsd: usd, priceJpy: null, priceSgd: usd && fx ? Math.round(usd * fx.sgdPerUsd * 100) / 100 : null,
          priceNote: usd ? 'Market price from TCGplayer' : '', priceUrl: `https://www.tcgplayer.com/product/${p.id}`,
        });
        added++;
      }
    }
    if (!added || token !== searchToken || lResults !== base) return;
    lResults = out; patternFor = out;
    renderResults(null, false, 0);
    const label = $('#lookupStatus').textContent.match(/^\d[\d,]* cards? in (.+)$/);
    setStatus(label ? `${plural(out.length, 'card', 'cards')} in ${label[1]}` : plural(out.length, 'result', 'results'));
  }

  /* ---------- English One Piece prices from TCGplayer, for cards the card database has no price for yet (new sets, promos) ---------- */
  const tcgOpKey = boosterId => { const b = String(boosterId || '').toLowerCase(); return /^st-?\d{2}$/.test(b) ? b.replace(/^st-?/, 'st-') : b.replace('-', ''); };
  function tcgOpPick(list, code, text) {
    const t = String(text || '').toLowerCase();
    const manga = /manga/.test(t), sp = /\bsp\b/.test(t), alt = /alternate art|parallel/.test(t);
    const hits = list.filter(e => {
      if (e.code !== String(code).toUpperCase()) return false;
      // a bracketed card number or code, like (119) or (ST21-001), is not a note about the print
      const n = String(e.name || '').toLowerCase().replace(/\((?:[a-z]{1,3}\d{0,2}-)?\d{1,3}\)/g, '');
      if (manga) return /manga/.test(n);
      if (sp) return /\(sp\)|\bsp\b/.test(n);
      if (alt) return /alternate art|parallel/.test(n) && !/manga|\bsp\b/.test(n);
      return !/\(/.test(n); // no note in brackets: the plain print
    });
    if (hits.length === 1) return hits[0];
    const priced = hits.filter(e => e.p > 0);
    return priced.length === 1 ? priced[0] : null;
  }
  // US$ market price, 0 when there is none, null when the list could not be read
  async function tcgOpUsd(code, text, boosterId = '') {
    const key = tcgOpKey(boosterId) || (/^(op|eb|prb)\d{2}$/i.test(String(code).split('-')[0]) ? String(code).split('-')[0].toLowerCase() : /^st\d{2}$/i.test(String(code).split('-')[0]) ? String(code).split('-')[0].toLowerCase().replace('st', 'st-') : '');
    if (!key) return 0;
    const list = await tcgList(68, key);
    if (!list) return null;
    const hit = tcgOpPick(list, code, text);
    return hit && hit.p > 0 ? hit.p : 0;
  }
  async function fillEnOpPrices(token) {
    const need = lResults.filter(r => r.game === 'op' && (!r.lang || r.lang === 'en') && r.priceSgd == null && r.code);
    if (!need.length) return;
    const fx = await L.rates();
    let changed = false;
    for (const r of need.slice(0, 120)) {
      const usd = await tcgOpUsd(r.code, `${r.name} ${r.variant || ''}`, r.setId);
      if (usd > 0 && fx) { r.priceUsd = usd; r.priceSgd = Math.round(usd * fx.sgdPerUsd * 100) / 100; r.priceNote = 'Market price from TCGplayer'; changed = true; }
    }
    if (changed && token === searchToken) renderResults(null, false, 0);
  }

  // How many of a card you already have in stock: same game, code (any capitals), language and name (so a pattern or alternate-art print counts on its own)
  const haveKey = (game, code, lang, name) => [game, String(code || '').toUpperCase(), lang || 'en', String(name || '').trim().toLowerCase()].join('|');
  function haveCounts() {
    const m = new Map();
    C.cards.forEach(c => {
      if (c.status !== 'listed' && c.status !== 'unlisted') return;
      const k = haveKey(c.game, c.code, c.lang, c.name);
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }

  function renderResults(fx, fallback, english) {
    const have = haveCounts();
    // Adding to bulk stock: each result shows what the card will cost when it goes into that bulk
    const bulkEach = lLot && C.lotEach ? C.lotEach(lLot) : null;
    $('#lookupGrid').innerHTML = lResults.slice(0, lShown).map((r, i) => `
      <article class="result">
        ${(n => (n ? `<span class="have-badge" title="You already have ${n} in stock">In stock \u00d7${n}</span>` : ''))(have.get(haveKey(r.game, r.code, r.lang, r.name)) || 0)}
        <div class="rimg">${C.safeUrl(r.image) ? `<img src="${esc(C.safeUrl(r.image))}" alt="${esc(r.name)}" loading="lazy" referrerpolicy="no-referrer" data-idx="${i}" data-fb="${esc(JSON.stringify([...new Set([r.imageAlt, ...(r.imageFallbacks || [])].filter(u => u && u !== r.image && C.safeUrl(u))) ]))}" onerror="CrewImgFallback(this)">` : '<span class="sub">No image</span>'}</div>
        <b class="rname">${esc(r.name)}</b>${r.altPrint || r.englishPrint ? `<span class="eng-tag">${esc(r.altPrint || 'English')} print</span>` : ''}
        <span class="sub">${esc(r.code)}${r.number ? ` · #${esc(r.number)}` : ''}${r.lang && r.lang !== 'en' ? ' · ' + esc(C.LANG_LABELS[r.lang] || r.lang) : ''}</span>
        <span class="sub">${r.gameLabel ? esc(r.gameLabel) + (r.setName ? ' · ' : '') : ''}${esc(r.setName)}</span>
        <span class="sub">${esc(r.rarityLabel || 'Rarity unknown')}</span>
        <span class="rprice">${priceHtml(r)}</span>
        ${bulkEach != null ? `<span class="rcost">Cost ${money(bulkEach)} <small>from bulk</small></span>` : ''}
        <span class="rlinks">${L.priceLinks(r).map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join('')}</span>
        <button type="button" class="btn btn-primary btn-sm" data-pick="${i}">Use this card</button>
      </article>`).join('');
    if (lResults.some(r => r.lang === 'zh-tw' && !r.image)) fillTaiwanPictures(searchToken).catch(() => { /* pictures are a bonus */ });
    if (lResults.some(r => r.game === 'pk' && r.lang === 'ja' && r.priceSgd == null && !r.isPattern)) fillMarketPrices(searchToken).catch(() => { /* prices are a bonus */ });
    if (lResults.some(r => r.game === 'op' && r.lang === 'ja' && r.priceSgd == null)) fillOpPrices(searchToken).catch(() => { /* prices are a bonus */ });
    if (lResults.some(r => r.game === 'op' && (!r.lang || r.lang === 'en') && r.priceSgd == null)) fillEnOpPrices(searchToken).catch(() => { /* prices are a bonus */ });
    if (lResults !== patternFor && lResults.some(r => r.game === 'pk' && (r.lang === 'ja' || r.lang === 'en'))) addPatternPrints(searchToken).catch(() => { /* extra prints are a bonus */ });
    const left = lResults.length - lShown;
    $('#lookupMore').hidden = left <= 0;
    if (left > 0) $('#lookupMoreBtn').textContent = `Show ${Math.min(PAGE, left)} more (${left} left)`;
    if (!fx) return; // the caller sets the status when there are no live prices yet
    const src = lResults.length ? lResults[0].source : '';
    const langName = C.LANG_LABELS[lLang] || lLang;
    const native = lResults.length - (english || 0);
    const saved = lResults.filter(r => r.local).length;
    setStatus(lResults.length ? plural(lResults.length, 'result', 'results') : 'No cards found.');
  }

  lform.addEventListener('submit', async e => {
    e.preventDefault();
    const q = $('#lookupQ').value.trim();
    if (!q) return;
    if (lLang === 'other') { setStatus('Type the language first.', true); $('#lookupOther').focus(); return; }
    const token = ++searchToken;
    lScroll = null;
    lShown = PAGE;
    const go = $('#lookupGo');
    go.disabled = true; setStatus('Searching…'); $('#lookupGrid').innerHTML = '';
    // The saved card database answers first (instantly, even offline); the online search then adds live prices
    let saved = [], setFirst = false, setLabel = '';
    try {
      if (window.CrewCatalog && isCore(lLang) && await window.CrewCatalog.has()) {
        const res = await window.CrewCatalog.search(lGame, q, { lang: lLang, limit: 800 });
        saved = cleanResults(res.results || []).filter(inPickedLang);
        setFirst = !!res.setFirst && saved.length > 0; setLabel = res.setLabel || '';
      }
    } catch (err) { saved = []; }
    if (token !== searchToken) return;
    if (setFirst) {
      // A whole set: list its cards in number order. The online search is by card name, so it is skipped.
      saved.forEach(r => { if (r.game === 'pk' && r.lang === 'en') r.priceNote = ''; });
      lResults = saved; renderResults(null, false, 0);
      setStatus(`${plural(saved.length, 'card', 'cards')} in ${setLabel}`);
      go.disabled = false;
      return;
    }
    if (saved.length) {
      lResults = saved; renderResults(null, false, 0);
      setStatus(plural(saved.length, 'result', 'results'));
    }
    try {
      const { results, fx, fallback, english } = await L.search(lGame, q, { source: lSource, lang: lLang });
      if (token !== searchToken) return;
      lResults = cleanResults(saved.length ? window.CrewCatalog.merge(saved, results) : results).filter(inPickedLang);
      renderResults(fx, fallback, english);
    } catch (err) {
      if (token !== searchToken) return;
      if (saved.length) {
        lResults = saved;
        renderResults(null, false, 0);
        setStatus(plural(saved.length, 'result', 'results'));
      } else setStatus(err.message || 'Something went wrong. Try again.', true);
    } finally { go.disabled = false; }
  });

  $('#lookupMoreBtn').addEventListener('click', () => { lShown += PAGE; renderResults(null, false, 0); });
  $('#lookupGames').addEventListener('click', e => {
    const b = e.target.closest('[data-game]');
    if (b) { setLookupGame(b.dataset.game); if (lMode === 'sets') renderSets(); else if ($('#lookupQ').value.trim()) lform.requestSubmit(); }
  });
  // Others: type any language; searching happens when you press Search or Enter
  $('#lookupOther').addEventListener('input', e => {
    lLang = e.target.value.trim() || 'other';
    try { localStorage.setItem('crew-lookup-lang', lLang); } catch (err) { /* ignore */ }
    syncLookupControls();
  });
  $('#lookupLangSeg').addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) setLang(b.dataset.lang); });
  $('#lookupSource').addEventListener('change', e => { lSource = e.target.value; if ($('#lookupQ').value.trim()) lform.requestSubmit(); });
  // Back goes to the add / edit page it was opened from, or to the page you were on
  const fromForm = () => lFrom === 'form' && !!form.dataset.open;
  $('#view-lookup').addEventListener('click', e => {
    if (!e.target.closest('[data-close-lookup]')) return;
    if (lFrom === 'lot') { setMode('bulk'); return; } // back to the bulk stock list
    C.go(fromForm() ? 'card' : lReturn);
  });
  setLookupGame(lGame); // set the controls up in case the page is opened straight from the address
  /* =====================================================================
     Sets: every set in the card database, newest first, with how many of its cards you have in stock and what they are worth.
     Sets you have cards from stand out; the rest are faded. Pressing a set lists its cards.
     ===================================================================== */
  // Sets page: every set, or only the sets you have cards in stock from
  let setsStock = (() => { try { return localStorage.getItem('crew-sets-stock') === 'have'; } catch (e) { return false; } })();
  let lMode = (() => { try { const v = localStorage.getItem('crew-lookup-mode'); return v === 'sets' || v === 'bulk' ? v : 'cards'; } catch (e) { return 'cards'; } })();
  let setsAll = [], setsToken = 0, cardsStatus = null;
  const setLangOf = () => (isCore(lLang) ? lLang : 'en');
  const setKey = v => String(v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  function setMode(m) {
    if (m === lMode && cardsStatus !== null && m === 'sets') return;
    const st = $('#lookupStatus');
    if (m !== 'cards' && lMode === 'cards') cardsStatus = st.textContent; // keep the card search's message for when you come back
    if (m === 'cards' && lMode !== 'cards') { setStatus(cardsStatus || ''); cardsStatus = null; }
    if (m === 'bulk') setStatus('');
    if (m !== 'cards' && lFrom === 'lot') { lLot = ''; lFrom = 'menu'; $('[data-close-lookup]').hidden = true; } // done adding to bulk stock
    lMode = m;
    try { localStorage.setItem('crew-lookup-mode', m); } catch (e) { /* ignore */ }
    $('#view-lookup').classList.toggle('sets-mode', m === 'sets');
    $('#view-lookup').classList.toggle('bulk-mode', m === 'bulk');
    $$('#lookupMode [data-mode]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
    $('#setGrid').hidden = m !== 'sets';
    $('#setSearchRow').hidden = m !== 'sets';
    $('#setStock').hidden = m !== 'sets';
    $('#lookupQ').required = m === 'cards';
    if (m === 'sets' && !$('#view-lookup').hidden) renderSets();
  }
  // In-stock cards of this game and language, matched to a set by the set part of their code (OBF in OBF-125) and the set name
  function ownedBySet(list) {
    const byCode = new Map(), byName = new Map();
    list.forEach(s => {
      new Set([setKey(s.code), setKey(s.id)]).forEach(k => { if (k) (byCode.get(k) || byCode.set(k, []).get(k)).push(s); });
      const n = setKey(s.name);
      if (n) (byName.get(n) || byName.set(n, []).get(n)).push(s);
    });
    const lang = setLangOf();
    const langOk = c => { const l = c.lang || 'en'; return lang === 'zh' ? (l === 'zh-tw' || l === 'zh-cn' || l === 'zh') : l === lang; };
    const out = new Map();
    C.cards.forEach(c => {
      if (c.game !== lGame || (c.status !== 'listed' && c.status !== 'unlisted') || !langOk(c)) return;
      const code = String(c.code || '');
      const pre = lGame === 'op' ? (c.opSet || code.split('-')[0]) : (code.includes('-') ? code.slice(0, code.lastIndexOf('-')) : '');
      const nm = setKey(String(c.setName || '').replace(/^.*·\s*/, ''));
      const byC = (byCode.get(setKey(pre)) || []).filter(s => !c.lang || lang !== 'zh' || s.lang === c.lang || c.lang === 'zh');
      const s = byC.find(x => setKey(x.name) === nm) || (byC.length === 1 ? byC[0] : null) || (byName.get(nm) || [])[0] || byC[0];
      if (!s) return;
      const o = out.get(s) || { cards: new Set(), value: 0 };
      o.cards.add(code.toUpperCase());
      o.value += Number(c.market) || 0;
      out.set(s, o);
    });
    return out;
  }
  async function renderSets() {
    const token = ++setsToken;
    if (!window.CrewCatalog || !(await window.CrewCatalog.has())) { $('#setGrid').innerHTML = ''; setStatus('The card database is still loading. Try again in a moment.'); return; }
    setStatus('Loading sets…');
    let list = [];
    try { list = await window.CrewCatalog.setList(lGame, setLangOf()); } catch (e) { list = []; }
    if (token !== setsToken || lMode !== 'sets') return;
    setsAll = list;
    drawSets();
  }
  function drawSets() {
    const q = setKey($('#setQ').value);
    const owned = ownedBySet(setsAll);
    // a short filter ("dp") matches the start of the code or of a word in the name; longer ones (or Japanese and Chinese text) anywhere in the name
    const anywhere = q.length >= 4 || /[^\x00-\x7f]/.test(q);
    const nameHit = s => (anywhere ? setKey(s.name).includes(q) : String(s.name).split(/[\s:,&()「」『』・\-]+/).some(w => setKey(w).startsWith(q)));
    const shown = setsAll.filter(s => (!q || nameHit(s) || setKey(s.code).startsWith(q) || setKey(s.id) === q) && (!setsStock || owned.has(s)));
    $('#setGrid').innerHTML = shown.map(s => {
      const o = owned.get(s), have = o ? o.cards.size : 0, i = setsAll.indexOf(s);
      const total = Math.max(s.total || 0, have);
      return `<button type="button" class="set-tile${have ? ' is-have' : ''}" data-set="${i}" aria-label="${esc(s.name)}: you have ${have} of ${total} cards">
        <span class="set-top"><span class="set-code">${esc(s.code || '—')}</span><span class="set-date">${esc(s.date || '')}</span></span>
        <span class="set-logo${s.logo && C.safeUrl(s.logo) ? '' : ' no-logo'}">${s.logo && C.safeUrl(s.logo) ? `<img src="${esc(C.safeUrl(s.logo))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('no-logo');this.remove()">` : ''}<span class="set-logo-name">${esc(s.name)}</span></span>
        <b class="set-name">${esc(s.name)}</b>
        <span class="set-progress">Progress: ${have}/${total}</span>
        <span class="set-value">Total value: ${esc(C.money ? C.money(o ? o.value : 0) : 'S$' + (o ? o.value : 0).toFixed(2))}</span>
      </button>`;
    }).join('');
    const haveSets = setsAll.filter(s => owned.has(s)).length;
    if (!setsAll.length) setStatus('No sets in the card database for this language yet.');
    else if (setsStock && !haveSets) setStatus('You have no cards in stock from these sets. Press All sets to see every set.');
    else if (!shown.length) setStatus('No sets match. Try the set name or its code.');
    else if (setsStock) setStatus(`${plural(shown.length, 'set', 'sets')} with cards in stock, newest first. Press a set to see its cards.`);
    else setStatus(`${plural(shown.length, 'set', 'sets')}, newest first. You have cards from ${haveSets}. Press a set to see its cards.`);
  }
  async function browseSet(s) {
    setMode('cards');
    $('#lookupQ').value = s.name;
    const token = ++searchToken;
    lScroll = null; lShown = PAGE;
    setStatus('Loading the set…'); $('#lookupGrid').innerHTML = '';
    window.scrollTo(0, 0);
    let res = { results: [] };
    try { res = await window.CrewCatalog.search(lGame, s.name, { lang: lGame === 'op' ? setLangOf() : s.lang, limit: 2000, setId: s.id }); } catch (e) { /* shown as empty */ }
    if (token !== searchToken) return;
    lResults = cleanResults(res.results || []);
    lResults.forEach(r => { if (r.game === 'pk' && r.lang === 'en') r.priceNote = ''; });
    renderResults(null, false, 0);
    setStatus(lResults.length ? `${plural(lResults.length, 'card', 'cards')} in ${s.name}` : `No cards saved for ${s.name} yet.`);
  }
  $('#lookupMode').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
  $('#setQ').addEventListener('input', () => { if (setsAll.length) drawSets(); });
  const showStock = () => $$('#setStock [data-stock]').forEach(b => b.setAttribute('aria-checked', String((b.dataset.stock === 'have') === setsStock)));
  showStock();
  $('#setStock').addEventListener('click', e => {
    const b = e.target.closest('[data-stock]');
    if (!b) return;
    setsStock = b.dataset.stock === 'have';
    try { localStorage.setItem('crew-sets-stock', setsStock ? 'have' : 'all'); } catch (err) { /* ignore */ }
    showStock();
    if (setsAll.length) drawSets();
  });
  $('#setQ').addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  $('#setGrid').addEventListener('click', e => { const b = e.target.closest('[data-set]'); if (b && setsAll[+b.dataset.set]) browseSet(setsAll[+b.dataset.set]); });
  setMode(lMode);


  document.addEventListener('crew:view', e => {
    if (e.detail === 'lookup' && lResults.length) renderResults(null, false, 0); // the "In stock" counts change when a card is added
    if (e.detail === 'lookup' && lMode === 'sets') { if (setsAll.length) drawSets(); else renderSets(); }
    if (e.detail !== 'lookup' || !lScroll || lScroll.token !== searchToken) return;
    const y = lScroll.y;
    lScroll = null;
    // the page jumps to the top whenever it changes view, so put it back once the results are drawn
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    setTimeout(() => window.scrollTo(0, y), 120);
  });

  $('#lookupGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const r = lResults[+b.dataset.pick];
    lScroll = { y: window.scrollY, token: searchToken };
    const v = { code: r.code, name: r.name, game: r.game, rarity: r.rarity, market: r.priceSgd ?? '', image: r.image, setName: r.gameLabel ? (r.gameLabel + (r.setName ? ' · ' + r.setName : '')) : r.setName, priceUrl: r.priceUrl || '', opSet: r.setId || '', finish: r.isPattern ? 'reverse' : 'normal', lang: r.lang || 'en' };
    if (fromForm()) {
      C.go('card');
      ['code', 'name', 'game', 'rarity', 'market', 'setName', 'priceUrl', 'opSet', 'finish'].forEach(k => { form.elements[k].value = v[k] ?? ''; });
      setFormLang(v.lang);
      photoData = ''; form.elements.image.value = v.image || '';
      moreSummary();
      setImgPreview(); toast('Details filled in. Add your cost and listed price.');
    } else if (lLot && C.lots.some(l => l.id === lLot)) {
      openCardForm({ prefill: { ...v, lotId: lLot } });
      toast(`Details filled in. Add your listed price; the cost comes from ${C.lots.find(l => l.id === lLot).name}.`);
    } else {
      openCardForm({ prefill: v });
      toast('Details filled in. Add your cost and listed price.');
    }
  });

  /* =====================================================================
     Automatic pictures for cards that do not have one yet
     ===================================================================== */
  let picBusy = false;
  async function autoPictures() {
    if (picBusy) return;
    const todo = C.cards.filter(c => !c.image && !c.picTried && c.code && (c.game === 'op' || c.game === 'pk')).slice(0, 30);
    if (!todo.length) return;
    picBusy = true;
    let added = 0, next = 0, failed = 0;
    const worker = async () => {
      while (next < todo.length && failed < 3) {
        const c = todo[next++];
        try {
          if (c.lang === 'zh-tw' && /-\d+$/.test(c.code)) {
            const cut = c.code.lastIndexOf('-'), url = await twPicture(c.code.slice(0, cut), c.code.slice(cut + 1));
            if (url) { c.image = url; c.picTried = true; added++; continue; }
          }
          const r = await L.lookupCard(c.game, c.code, c.name, c.lang || 'en');
          if (r && r.image) {
            c.image = r.image;
            if (r.setName && !c.setName) c.setName = r.setName;
            if (r.priceUrl && !c.priceUrl) c.priceUrl = r.priceUrl;
            added++;
          }
          c.picTried = true; // looked up once; use Find picture and price to try again
        } catch (e) { failed++; }
      }
    };
    await Promise.all([worker(), worker()]);
    picBusy = false;
    C.save();
    if (added) { C.render(); toast(`Added pictures to ${plural(added, 'card', 'cards')}`); }
  }
  C.autoPictures = autoPictures;
  setTimeout(autoPictures, 1500);

  /* =====================================================================
     Market price for cards that do not have one yet (your listed price and cost are never touched)
     ===================================================================== */
  let mktBusy = false;
  const MKT_V = 2; // version of the price check: cards checked by an older version try once more
  async function autoMarket() {
    if (mktBusy) return;
    const todo = C.cards.filter(c => !c.market && c.mktTried !== MKT_V && c.code && c.status !== 'sold' && (c.game === 'pk' || c.game === 'op')).slice(0, 30);
    if (!todo.length) return;
    mktBusy = true;
    const fx = await L.rates().catch(() => null);
    let added = 0;
    for (const c of todo) {
      try {
        let sgd = null;
        // a One Piece card saved before its booster was kept: find the booster from its set name
        if (c.game === 'op' && !c.opSet && c.setName && window.CrewCatalog) {
          const id = await window.CrewCatalog.opSetId(String(c.setName).replace(/^.*·\s*/, '')).catch(() => '');
          if (id) c.opSet = id;
        }
        if (c.game === 'pk' && c.lang === 'ja') {
          // Yuyu-tei first; TCGplayer for a card the shop does not list
          const jpy = await yyPkJpy(c);
          if (jpy > 0) { sgd = Math.round(jpy * (await jpyPerSgd()) * 100) / 100; c.mktSrc = 'yuyutei'; }
          else {
            const cut = c.code.lastIndexOf('-');
            const usd = cut > 0 ? await tcgPriceUsd(c.code.slice(0, cut), c.code.slice(cut + 1), c.name) : 0;
            if (usd === null || jpy === null) continue; // a price list could not be read this time: try again later
            if (usd > 0 && fx) sgd = Math.round(usd * fx.sgdPerUsd * 100) / 100;
          }
        } else if (c.game === 'op' && c.lang === 'ja') {
          const jpy = await yyJpy(c.code, c.name, c.opSet);
          if (jpy === null) continue; // the price list could not be read this time: try again later
          if (jpy > 0) { sgd = Math.round(jpy * (await jpyPerSgd()) * 100) / 100; c.mktSrc = 'yuyutei'; }
        } else if (c.game === 'pk' && (!c.lang || c.lang === 'en') && patternOf(c.name)) {
          const cut = c.code.lastIndexOf('-');
          const usd = cut > 0 ? await tcgPriceUsd(c.code.slice(0, cut), c.code.slice(cut + 1), c.name, 3) : 0;
          if (usd === null) continue; // the price list could not be read this time: try again later
          if (usd > 0 && fx) sgd = Math.round(usd * fx.sgdPerUsd * 100) / 100;
        } else if (!c.lang || c.lang === 'en') {
          const r = await L.lookupCard(c.game, c.code, c.name, 'en');
          if (r && r.priceSgd > 0) sgd = r.priceSgd;
          else if (c.game === 'op') {
            const usd = await tcgOpUsd(c.code, c.name, c.opSet);
            if (usd > 0 && fx) sgd = Math.round(usd * fx.sgdPerUsd * 100) / 100;
          }
        }
        if (sgd > 0) { c.market = sgd; added++; }
        c.mktTried = MKT_V; // checked once
      } catch (e) { /* try again next time */ }
    }
    mktBusy = false;
    if (added) { C.save(); C.render(); toast(`Added a market price to ${plural(added, 'card', 'cards')}`); }
    shopPrices();
  }
  C.autoMarket = autoMarket;
  setTimeout(autoMarket, 6000);

  /* ---------- Keeping Japanese cards' market prices up to date from Yuyu-tei ----------
     Every 6 hours (the shop's lists are kept that long), each Japanese Pokémon and One Piece card still in stock is priced again from the
     shop, and its market price changes when the shop's price has. A card the shop has not priced yet is done at once. Only cards whose
     price changed are saved, so the database gets a few writes, not one per card. */
  const SHOP_KEY = 'crew-shop-prices-at-v2', SHOP_EVERY = 6 * 3600 * 1000;
  let shopBusy = false;
  async function shopPrices(force = false) {
    if (shopBusy) return;
    let last = 0;
    try { last = Number(localStorage.getItem(SHOP_KEY)) || 0; } catch (e) { /* not kept */ }
    const due = force || Date.now() - last > SHOP_EVERY;
    const todo = C.cards.filter(c => c.lang === 'ja' && (c.game === 'pk' || c.game === 'op') && c.code && c.status !== 'sold' && c.mktSrc !== 'manual' && (due || c.mktSrc !== 'yuyutei'));
    if (!todo.length) return;
    shopBusy = true;
    if (due) { yySets.clear(); yyPkList = null; } // read the lists afresh
    let changed = 0, failed = false;
    try {
      const rate = await jpyPerSgd();
      const tried = new Map(); // the same card in several copies is looked up once
      for (const c of todo) {
        const k = [c.game, c.code, c.name, c.opSet || '', c.setName || ''].join('|');
        if (!tried.has(k)) tried.set(k, c.game === 'pk' ? await yyPkJpy(c) : await yyJpy(c.code, c.name, c.opSet));
        const jpy = tried.get(k);
        if (jpy === null) { failed = true; continue; }
        if (!(jpy > 0)) continue; // the shop does not list it: the price it has stays
        const sgd = Math.round(jpy * rate * 100) / 100;
        if (c.mktSrc === 'yuyutei' && Math.abs((Number(c.market) || 0) - sgd) < 0.005) continue;
        c.market = sgd; c.mktSrc = 'yuyutei'; c.mktTried = MKT_V; changed++;
      }
      if (due && !failed) try { localStorage.setItem(SHOP_KEY, String(Date.now())); } catch (e) { /* not kept */ }
    } finally { shopBusy = false; }
    if (changed) { C.save(); C.render(); toast(`${plural(changed, 'market price', 'market prices')} updated from Yuyu-tei`); }
  }
  C.shopPrices = shopPrices;
  setInterval(() => { if (document.visibilityState === 'visible') shopPrices(); }, 30 * 60 * 1000);

  /* =====================================================================
     CSV export and import
     ===================================================================== */
  const COLS = [['code', 'code'], ['name', 'name'], ['game', 'game'], ['rarity', 'rarity'], ['condition', 'cond'], ['cost', 'cost'],
    ['listed_price', 'price'], ['market_price', 'market'], ['status', 'status'], ['buyer', 'buyer'], ['added_on', 'addedAt'], ['set_name', 'setName'], ['language', 'lang'], ['card_type', 'finish'], ['notes', 'notes'], ['image', 'image']];

  // Stop spreadsheet apps treating text that starts with = + - @ as a formula
  const cell = v => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@]/.test(s) && Number.isNaN(Number(s))) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };

  function exportCsv() {
    if (!C.cards.length) return toast('No cards to export.');
    const rows = [COLS.map(c => c[0])].concat(C.cards.map(c => COLS.map(([, k]) => (k === 'game' ? C.GAME_LABELS[c.game] : k === 'lang' ? (C.LANG_LABELS[c.lang] || c.lang || 'English') : k === 'finish' ? C.FINISH[c.finish] || 'Normal' : k === 'image' && String(c.image || '').startsWith('data:') ? '' : c[k]))));
    const blob = new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `inventory-${isoDaysAgo(0)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${plural(C.cards.length, 'card', 'cards')}`);
  }

  function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some(x => x !== '')) rows.push(row);
        row = [];
      } else cur += ch;
    }
    row.push(cur);
    if (row.some(x => x !== '')) rows.push(row);
    return rows;
  }

  const ALIASES = {
    code: ['code', 'card code', 'card number', 'number', 'set number', 'id'],
    name: ['name', 'card name', 'card'],
    game: ['game', 'tcg'],
    rarity: ['rarity'],
    cond: ['condition', 'cond'],
    cost: ['cost', 'cost price', 'paid', 'purchase price', 'bought for'],
    price: ['listed price', 'price', 'list price', 'sale price', 'selling price'],
    market: ['market', 'market price'],
    status: ['status'],
    image: ['image', 'image url', 'image link'],
    setName: ['set name', 'set'],
    lang: ['language', 'lang'],
    notes: ['notes', 'note'],
    finish: ['card type', 'card_type', 'type', 'finish', 'holo'],
  };
  // "Japanese", "JP" or "ja" all become the code the app uses
  function langFromText(t) {
    const x = String(t || '').toLowerCase().trim();
    if (!x) return '';
    const byName = Object.entries(C.LANG_LABELS).find(([, label]) => label.toLowerCase() === x);
    if (byName) return byName[0];
    const byShort = Object.entries(C.LANG_SHORT).find(([, sh]) => sh.toLowerCase() === x);
    if (byShort) return byShort[0];
    if (C.LANG_LABELS[x]) return x;
    if (/jap/.test(x)) return 'ja'; if (/korea/.test(x)) return 'ko'; if (/chinese.*simpl|simplified/.test(x)) return 'zh-cn'; if (/trad/.test(x)) return 'zh-tw'; if (/chinese/.test(x)) return 'zh';
    return String(t).trim(); // any other language is kept as typed
  }
  const num = v => { const n = parseFloat(String(v || '').replace(/[^0-9.\-]/g, '')); return Number.isNaN(n) ? null : n; };

  function importRows(text) {
    const table = parseCsv(text);
    if (table.length < 2) return { rows: [], skipped: 0 };
    const head = table[0].map(h => h.toLowerCase().replace(/_/g, ' ').trim());
    const col = {};
    Object.entries(ALIASES).forEach(([k, names]) => { const i = head.findIndex(h => names.includes(h)); if (i >= 0) col[k] = i; });
    const get = (r, k) => (col[k] === undefined ? '' : String(r[col[k]] || '').trim());
    const out = []; let skipped = 0, misc = 0;
    table.slice(1).forEach((r, n) => {
      const name = get(r, 'name');
      if (!name) { skipped++; return; }
      let code = get(r, 'code').toUpperCase();
      const autoCode = !code;
      if (!code) code = `MISC-${String(++misc).padStart(3, '0')}`;
      const g = get(r, 'game').toLowerCase();
      const game = /one ?piece|^op$/.test(g) ? 'op' : /pok|^pk$/.test(g) ? 'pk' : /other|custom|^ot$/.test(g) ? 'ot' : (code.startsWith('OP') ? 'op' : 'pk');
      const lang = langFromText(get(r, 'lang'));
      const price = num(get(r, 'price')) ?? 0; // when the file has none, the scanner's starting price is worked out once the card is confirmed
      const status = /not listed|unlisted/.test(get(r, 'status').toLowerCase()) ? 'unlisted' : 'listed';
      const image = C.safeUrl(get(r, 'image'));
      const card = {
        id: 'c' + Date.now() + '_' + n, code, name, game, rarity: (get(r, 'rarity') || 'R').toUpperCase(), cond: (get(r, 'cond') || 'NM').toUpperCase(),
        cost: num(get(r, 'cost')), price, market: num(get(r, 'market')) || 0, status, watch: false, addedAt: isoDaysAgo(0),
      };
      if (image) card.image = image;
      if (get(r, 'setName')) card.setName = get(r, 'setName');
      if (lang) card.lang = lang;
      if (get(r, 'notes')) card.notes = get(r, 'notes');
      const ft = get(r, 'finish').toLowerCase();
      if (/reverse/.test(ft)) card.finish = 'reverse'; else if (/holo|foil/.test(ft)) card.finish = 'holo';
      // What the file itself said, so a confirmed match only fills in what the file left out
      out.push({
        card, autoCode, gameGiven: !!g, hasPrice: num(get(r, 'price')) !== null, hasMarket: num(get(r, 'market')) !== null,
        hasRarity: !!get(r, 'rarity'), hasImage: !!image, hasSet: !!get(r, 'setName'), hasLang: !!lang,
      });
    });
    return { rows: out, skipped };
  }

  /* =====================================================================
     Import check: every row is looked up in the card database, then you confirm (or fix) each match before anything is added
     ===================================================================== */
  const impDlg = $('#importDlg');
  let imp = null; // { rows, token }
  const keyOfCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(?<=\D)0+(?=\d)/g, '');
  const catLang = l => (['en', 'ja', 'ko', 'zh'].includes(l) ? l : (l === 'zh-tw' || l === 'zh-cn') ? 'zh' : 'en');

  async function runSearch(game, q, lang, hasCat) {
    try {
      if (hasCat) return (await window.CrewCatalog.search(game, q, { lang, limit: 40 })).results || [];
      return (await L.search(game, q, { lang, limit: 20 })).results || [];
    } catch (e) { return []; }
  }

  // Finds the likely cards for one row. state: 'match' (looks right), 'check' (a few could fit, or the name differs), 'none' (not found)
  async function identify(row, hasCat) {
    const c = row.card;
    if (c.game === 'ot') return { cands: [], sel: -1, state: 'none', why: 'Other cards are not in the card database.' };
    const lang = catLang(c.lang || 'en');
    const base = c.name.replace(/\s*\(.*?\)/g, '').trim();
    const nameKey = L.norm(base), variantHint = L.norm((c.name.match(/\((.*?)\)/) || [])[1] || '');
    const nameOk = r => { const n = L.norm(r.baseName || r.name); return !!n && !!nameKey && (n.includes(nameKey) || nameKey.includes(n)); };
    const games = row.gameGiven || !row.autoCode ? [c.game] : ['op', 'pk'];
    const uniq = list => { const seen = new Set(); return list.filter(r => { const k = [r.game, r.lang, r.code, r.name].join('|'); if (seen.has(k)) return false; seen.add(k); return true; }); };
    const plain = r => !r.variant && !/\(/.test(r.name); // the normal print, not an alternate art, reprint or wanted-poster version
    const rankBy = list => list.slice().sort((a, b) => (Number(L.norm(b.rarity) === L.norm(c.rarity) && row.hasRarity) - Number(L.norm(a.rarity) === L.norm(c.rarity) && row.hasRarity))
      || (Number(!!variantHint && L.norm(b.variant).includes(variantHint)) - Number(!!variantHint && L.norm(a.variant).includes(variantHint)))
      || (Number(plain(b)) - Number(plain(a))));
    // 1. by the card code
    if (!row.autoCode && L.looksLikeCode(c.code)) {
      const found = await runSearch(c.game, c.code, lang, hasCat);
      const hits = found.filter(r => keyOfCode(r.code) === keyOfCode(c.code));
      if (hits.length) {
        const named = rankBy(uniq(hits.filter(nameOk))), rest = uniq(hits.filter(r => !nameOk(r)));
        if (named.length) {
          const oneKind = named.length === 1 || (variantHint ? named.some(r => L.norm(r.variant).includes(variantHint)) : named.filter(plain).length === 1);
          return { cands: [...named, ...rest], sel: 0, state: oneKind ? 'match' : 'check', why: oneKind ? '' : 'More than one print has this code. Pick yours.' };
        }
        return { cands: rest, sel: 0, state: 'check', why: 'The code is in the database, but under a different name.' };
      }
    }
    // 2. by the name
    let found = [];
    for (const g of games) found = found.concat((await runSearch(g, base, lang, hasCat)).filter(nameOk));
    found = rankBy(uniq(found)).slice(0, 12);
    if (!found.length) return { cands: [], sel: -1, state: 'none', why: 'No card with this name or code was found.' };
    const sure = row.autoCode && found.length === 1;
    return { cands: found, sel: 0, state: sure ? 'match' : 'check', why: sure ? '' : (row.autoCode ? 'Several cards share this name. Pick yours.' : "This code wasn't found, so these are cards with the same name.") };
  }

  function applyMatch(row, r) {
    const c = { ...row.card };
    const finish = () => {
      if (!row.hasPrice) { c.price = 0; c.unpriced = true; } // no price in the file: 0 until you set one
      return c;
    };
    if (!r) return finish();
    c.code = r.code; c.name = r.name; c.game = r.game || c.game;
    if (!row.hasRarity && r.rarity) c.rarity = r.rarity;
    if (!row.hasImage && r.image) c.image = r.image;
    if (!row.hasSet) { const s = r.gameLabel ? (r.gameLabel + (r.setName ? ' · ' + r.setName : '')) : r.setName; if (s) c.setName = s; }
    if (!row.hasLang) c.lang = r.lang || 'en';
    if (r.priceUrl) c.priceUrl = r.priceUrl;
    if (r.priceSgd != null && !row.hasMarket) c.market = r.priceSgd;
    return finish();
  }

  const impLabel = r => [r.name, r.code, r.setName, r.lang && r.lang !== 'en' ? (C.LANG_LABELS[r.lang] || r.lang) : '', r.rarityLabel].filter(Boolean).join(' · ');
  const IMP_STATE = { match: 'Looks right', check: 'Check this card', none: 'Not found' };

  function impRowHtml(row, i) {
    const c = row.card, r = row.sel >= 0 ? row.cands[row.sel] : null;
    const imgUrl = C.safeUrl((r && r.image) || c.image);
    const fb = r ? JSON.stringify([...new Set([r.imageAlt, ...(r.imageFallbacks || [])].filter(u => u && u !== r.image && C.safeUrl(u)))]) : '[]';
    const pic = imgUrl ? `<img src="${esc(imgUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fb="${esc(fb)}" onerror="CrewImgFallback(this)">` : '<span class="imp-nopic">No picture</span>';
    const typed = [c.name, row.autoCode ? '' : c.code, c.lang ? (C.LANG_LABELS[c.lang] || c.lang) : '', c.cond].filter(Boolean).join(' · ');
    const options = row.cands.map((x, k) => `<option value="${k}"${k === row.sel ? ' selected' : ''}>${esc(impLabel(x))}</option>`).join('')
      + `<option value="-1"${row.sel < 0 ? ' selected' : ''}>Keep what my file says</option>`;
    return `<div class="imp-row is-${row.state}" data-i="${i}">
      <input type="checkbox" class="imp-inc" data-inc="${i}" ${row.include ? 'checked' : ''} aria-label="Add this card">
      <div class="imp-pic">${pic}</div>
      <div class="imp-body">
        <div class="imp-top"><b>${esc(r ? r.name : c.name)}</b><span class="imp-chip s-${row.state}">${IMP_STATE[row.state]}</span></div>
        <span class="sub">${r ? esc([r.code, r.gameLabel, r.setName, r.rarityLabel].filter(Boolean).join(' · ')) : 'Will be added as your file says'}</span>
        <span class="sub imp-file">Your file: ${esc(typed)}</span>
        ${row.why && row.state !== 'match' ? `<span class="imp-why">${esc(row.why)}</span>` : ''}
        ${row.cands.length ? `<select data-pick="${i}" aria-label="Which card is this?">${options}</select>` : ''}
      </div>
    </div>`;
  }

  function impRefresh() {
    const rows = imp.rows, n = rows.filter(x => x.include).length;
    const count = s => rows.filter(x => x.state === s).length;
    $('#impSummary').textContent = `${plural(rows.length, 'row', 'rows')}: ${count('match')} look right, ${count('check')} to check, ${count('none')} not found. Tick the cards you want to add.`;
    $('#impAdd').textContent = n ? `Add ${plural(n, 'card', 'cards')}` : 'Add cards';
    $('#impAdd').disabled = !n;
  }

  async function startImport(rows, fileName, skipped) {
    const token = {};
    imp = { rows: rows.map(r => ({ ...r, cands: [], sel: -1, state: 'none', why: '', include: false })), token };
    $('#impTitle').textContent = 'Check your cards';
    $('#impList').innerHTML = '';
    $('#impAdd').disabled = true; $('#impAdd').textContent = 'Add cards';
    $('#impSummary').textContent = 'Looking up your cards…';
    if (!impDlg.open) impDlg.showModal();
    const hasCat = !!(window.CrewCatalog && await window.CrewCatalog.has());
    for (let i = 0; i < imp.rows.length; i++) {
      if (imp.token !== token) return;
      $('#impSummary').textContent = `Looking up your cards… ${i + 1} of ${imp.rows.length}`;
      const row = imp.rows[i];
      Object.assign(row, await identify(row, hasCat));
      row.include = row.state !== 'check';
    }
    if (imp.token !== token) return;
    $('#impList').innerHTML = imp.rows.map(impRowHtml).join('');
    impRefresh();
    if (skipped) toast(`${plural(skipped, 'row', 'rows')} without a name were skipped.`);
  }

  const impRedraw = i => { const el = $(`#impList [data-i="${i}"]`); if (el) el.outerHTML = impRowHtml(imp.rows[i], i); };
  $('#impList').addEventListener('change', e => {
    if (!imp) return;
    const sel = e.target.closest('[data-pick]'), inc = e.target.closest('[data-inc]');
    if (sel) {
      const i = +sel.dataset.pick;
      imp.rows[i].sel = +sel.value; imp.rows[i].include = true;
      impRedraw(i); impRefresh();
    } else if (inc) { imp.rows[+inc.dataset.inc].include = inc.checked; impRefresh(); }
  });
  impDlg.addEventListener('click', e => { if (e.target === impDlg || e.target.closest('[data-close]')) impDlg.close(); });
  impDlg.addEventListener('close', () => { if (imp) imp.token = null; });
  $('#impAdd').addEventListener('click', () => {
    if (!imp) return;
    const picked = imp.rows.filter(x => x.include).map(x => applyMatch(x, x.sel >= 0 ? x.cands[x.sel] : null));
    if (!picked.length) return;
    imp = null; impDlg.close();
    C.addCards(picked); C.save(); C.render();
    toast(`Imported ${plural(picked.length, 'card', 'cards')}`);
    setTimeout(autoPictures, 400);
  });

  $('#importFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let result;
    try { result = importRows(await file.text()); } catch (err) { return toast("Couldn't read that file."); }
    if (!result.rows.length) return toast('No cards found. The file needs a header row with at least a name column.');
    startImport(result.rows, file.name, result.skipped);
  });

  /* =====================================================================
     Rarity badges: cards saved before the rarity wording was fixed (Art Rare, Leader, Promo...) were badged plain R.
     Once, check each card badged R against the saved card database, and change the badge only when the database
     clearly says it is something else. A badge you set yourself (anything but R) is never touched.
     ===================================================================== */
  const BADGE_KEY = 'crew-badges-v2';
  async function fixBadges(force) {
    try { if (!force && localStorage.getItem(BADGE_KEY)) return 0; } catch (e) { /* ignore */ }
    if (!(window.CrewCatalog && await window.CrewCatalog.has()) || !C.cards.length) return 0;
    const baseOf = n => L.norm(String(n || '').replace(/\s*\(.*?\)/g, ''));
    let fixed = 0;
    for (const c of C.cards.filter(x => (x.rarity || 'R') === 'R' && x.code && (x.game === 'pk' || x.game === 'op'))) {
      const found = await runSearch(c.game, c.code, catLang(c.lang || 'en'), true);
      const mine = baseOf(c.name);
      const hits = found.filter(r => keyOfCode(r.code) === keyOfCode(c.code) && mine && (baseOf(r.baseName || r.name).includes(mine) || mine.includes(baseOf(r.baseName || r.name))));
      const codes = [...new Set(hits.map(r => r.rarity))];
      if (codes.length === 1 && codes[0] && codes[0] !== 'R') { c.rarity = codes[0]; fixed++; }
    }
    try { localStorage.setItem(BADGE_KEY, '1'); } catch (e) { /* ignore */ }
    if (fixed) { C.save(); C.render(); toast(`${plural(fixed, 'rarity badge', 'rarity badges')} corrected`); }
    return fixed;
  }
  C.fixBadges = fixBadges;

  /* =====================================================================
     Listed prices that look automatic. Earlier versions filled the listed price in for you (S$0.50, S$0.70, S$1.00, or the market price).
     Once, show the cards that carry such a price and let you reset the ones you never set to 0 ("Add price"). Nothing changes until you press the button.
     ===================================================================== */
  const AP_KEY = 'crew-autoprice-v1';
  const apDlg = $('#autoPriceDlg');
  const nearly = (a, b) => Math.abs(a - b) < 0.005;
  function autoPriceWhy(c) {
    if ([0.5, 0.7, 1].some(v => nearly(c.price, v))) return 'one of the old automatic prices';
    if (c.market > 0 && nearly(c.price, c.market)) return 'same as its market price';
    return '';
  }
  const autoPriceCards = () => C.cards.filter(c => (c.status === 'listed' || c.status === 'unlisted') && c.price > 0 && autoPriceWhy(c));
  function showAutoPrices(force) {
    try { if (!force && localStorage.getItem(AP_KEY)) return; } catch (e) { /* ignore */ }
    if (apDlg.open || document.querySelector('dialog[open]')) return;
    const list = autoPriceCards();
    if (!list.length) return;
    $('#apSummary').textContent = `${plural(list.length, 'card has', 'cards have')} a listed price that looks automatic. If you never set it, reset it to "Add price". Untick any price you set yourself.`;
    $('#apList').innerHTML = list.map(c => {
      const img = C.safeUrl(c.image);
      return `<label class="imp-row">
        <input type="checkbox" class="imp-inc" data-ap="${esc(c.id)}" checked aria-label="Reset the price of ${esc(c.name)}">
        <div class="imp-pic">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '<span class="imp-nopic">No picture</span>'}</div>
        <div class="imp-body"><div class="imp-top"><b>${esc(c.name)}</b></div>
          <span class="sub">${esc(c.code)} · ${esc(c.cond)}${c.lang && c.lang !== 'en' ? ' · ' + esc(C.LANG_LABELS[c.lang] || c.lang) : ''}</span>
          <span class="sub">Listed at ${money(c.price)}, ${esc(autoPriceWhy(c))}</span></div>
      </label>`;
    }).join('');
    const count = () => { const n = $$('#apList [data-ap]:checked').length; $('#apReset').textContent = n ? `Reset ${plural(n, 'card', 'cards')} to Add price` : 'Reset to Add price'; $('#apReset').disabled = !n; };
    count();
    $('#apList').onchange = count;
    apDlg.showModal();
  }
  const apDone = () => { try { localStorage.setItem(AP_KEY, '1'); } catch (e) { /* ignore */ } };
  apDlg.addEventListener('click', e => { if (e.target === apDlg || e.target.closest('[data-close]')) apDlg.close(); });
  apDlg.addEventListener('close', apDone);
  $('#apReset').addEventListener('click', () => {
    const ids = new Set($$('#apList [data-ap]:checked').map(x => x.dataset.ap));
    let n = 0;
    C.cards.forEach(c => { if (ids.has(c.id)) { c.price = 0; c.unpriced = true; n++; } });
    apDlg.close();
    if (n) { C.save(); C.render(); toast(`${plural(n, 'card', 'cards')} reset to Add price`); }
  });
  C.reviewAutoPrices = showAutoPrices;
  setTimeout(() => showAutoPrices(false), 5000);
  setTimeout(() => { fixBadges().catch(() => { /* try again next time */ }); }, 4000);

  /* Card type from notes: cards saved before there was a Card type, whose notes say "holo" (or "reverse holo"), get that type. Once per device. */
  const FINISH_KEY = 'crew-finish-from-notes-v1';
  function finishFromNotes(force) {
    try { if (!force && localStorage.getItem(FINISH_KEY)) return 0; } catch (e) { /* ignore */ }
    if (!C.cards.length) return 0;
    let holo = 0, rev = 0;
    for (const c of C.cards) {
      if (c.finish) continue;
      const n = String(c.notes || '').toLowerCase();
      if (/\b(non|no|not)[\s-]*holo/.test(n)) continue; // "non holo" says it is a normal card
      if (/reverse[\s-]*holo|\brev(erse)?\s*holo|\brh\b/.test(n)) { c.finish = 'reverse'; rev++; }
      else if (/holo/.test(n)) { c.finish = 'holo'; holo++; }
    }
    try { localStorage.setItem(FINISH_KEY, '1'); } catch (e) { /* ignore */ }
    if (holo || rev) {
      C.save(); C.render();
      toast([holo ? `${plural(holo, 'card', 'cards')} marked Holofoil` : '', rev ? `${plural(rev, 'card', 'cards')} marked Reverse Holofoil` : ''].filter(Boolean).join(' and ') + ' from their notes');
    }
    return holo + rev;
  }
  C.finishFromNotes = finishFromNotes;
  setTimeout(() => finishFromNotes(false), 3500);

})();
