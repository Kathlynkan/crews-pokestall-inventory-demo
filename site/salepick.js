/* Claim Sale Cards: pick cards at random from stock, from the series and sets you tick. Pokémon and One Piece
   each have their own side, with their own ticks, number and pick. The pick stays on this device
   until you pick again; nothing about your cards is changed. Copying a list saves it as a sale, and the cards of your
   last 3 sales are held back from the next picks. Saved sales are shared between your devices. */
(() => {
  'use strict';
  const C = window.Crew;
  const { $, $$, esc, plural, sum, toast, copyText, safeUrl } = C;

  const KEY = 'crew-salepick-v1';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const saved = read();
  const chosen = new Set(Array.isArray(saved.sets) ? saved.sets : []); // set keys, "pk|SM8B"
  let game = saved.game === 'op' ? 'op' : 'pk';  // which side is showing
  const count = v => (Number(v) > 0 ? Math.floor(v) : 100);
  const want = { pk: count(saved.want && (saved.want.pk || saved.want)), op: count(saved.want && (saved.want.op || saved.want)) };
  let from = ['single', 'bulk'].includes(saved.from) ? saved.from : 'all';
  let unique = saved.unique !== false;       // no two copies of the same card
  const ids = v => (Array.isArray(v) ? v : []);
  // card ids; an older save had one list for both games, and each side only shows its own cards from it
  const picked = Array.isArray(saved.picked) ? { pk: saved.picked, op: saved.picked } : { pk: ids(saved.picked && saved.picked.pk), op: ids(saved.picked && saved.picked.op) };
  const open = new Set();                    // series whose sets are listed
  const per = (v, empty) => ({ pk: (v && v.pk) || empty(), op: (v && v.op) || empty() });
  const current = per(saved.current, () => '');   // the saved sale this pick belongs to, once copied
  const repeats = per(saved.repeats, () => []);   // picked although they were in a recent sale
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify({ sets: [...chosen], want, from, unique, picked, game, current, repeats })); } catch (e) { /* ignore */ } };

  /* ---------- Saved sales ---------- */
  const GAP = 3; // a card sits out this many sales before it can be picked again
  const SALES_KEY = 'crew-picksales-v1';
  let sales = []; // { id, game, at, cards: [one line per different card] }
  try { const list = JSON.parse(localStorage.getItem(SALES_KEY)); if (Array.isArray(list)) sales = list; } catch (e) { /* none saved yet */ }
  const writeSales = () => { try { localStorage.setItem(SALES_KEY, JSON.stringify(sales)); } catch (e) { /* ignore */ } };
  const sendSales = () => { writeSales(); if (window.CrewSync) window.CrewSync.touch(); };
  // every copy of a card is the same card here, whatever its condition
  const identity = c => [c.game === 'op' ? 'op' : 'pk', String(c.code || '').toUpperCase(), c.lang || 'en', c.finish || 'normal', String(c.name || '').trim().toLowerCase()].join('|');
  const lastSales = g => sales.filter(s => s && s.game === g && Array.isArray(s.cards)).sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-GAP);
  // card -> how recent the last sale it was in (higher is more recent)
  function heldBack() {
    const m = new Map();
    lastSales(game).forEach((s, i) => s.cards.forEach(k => m.set(k, i)));
    return m;
  }
  // the pick is saved when its list is copied; copying again after a swap updates the same sale
  function saveSale() {
    const cards = [...new Set(pickedCards().map(identity))];
    if (!cards.length) return false;
    let sale = sales.find(s => s.id === current[game]);
    const isNew = !sale;
    if (sale) sale.cards = cards;
    else {
      sale = { id: `ps${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, game, at: new Date().toISOString(), cards };
      sales.push(sale);
      current[game] = sale.id;
    }
    sendSales(); write(); renderSeries();
    return isNew;
  }
  C.syncAdapters.picksale = {
    all: () => new Map(sales.map(s => [s.id, s])),
    put(id, o) { const i = sales.findIndex(s => s.id === id); if (i >= 0) sales[i] = o; else sales.push(o); },
    del(id) { sales = sales.filter(s => s.id !== id); },
    after() { writeSales(); render(); },
  };

  /* ---------- Which series a card belongs to ---------- */
  // newest first, which is also the order they are listed in
  const SERIES = [
    ['30th', '30th Celebration'], ['mega', 'Mega Evolution'], ['sv', 'Scarlet & Violet'], ['swsh', 'Sword & Shield'],
    ['sm', 'Sun & Moon'], ['xy', 'XY'], ['bw', 'Black & White'], ['old', 'Older and other Pokémon'],
    ['op', 'One Piece boosters'], ['st', 'One Piece starter decks'], ['opx', 'One Piece extra, premium and promos'],
  ];
  // English set short names don't say their series, so they are listed
  const EN = {
    mega: 'MEG PFL ASC POR CRI PBL MEP MEE',
    sv: 'SVI PAL OBF MEW PAR PAF TEF TWM SFA SCR SSP PRE JTG DRI BLK WHT SVP SVE',
    swsh: 'SSH RCL DAA CPA VIV SHF BST CRE EVS CEL FST BRS ASR PGO LOR SIT CRZ',
    sm: 'SUM GRI BUS SLG CIN UPR FLI CES DRM LOT TEU DET UNB UNM HIF CEC SMP',
    xy: 'FLF FFI PHF PRC ROS AOR BKT BKP GEN FCO STS EVO DCR KSS',
    bw: 'BLW EPO NVI NXD DEX DRX BCR PLS PLF PLB LTR DRV',
  };
  const enSeries = new Map(Object.entries(EN).flatMap(([k, list]) => list.split(' ').map(code => [code, k])));

  const setCode = c => {
    const code = String(c.code || '').trim().toUpperCase(), cut = code.lastIndexOf('-');
    return (cut > 0 ? code.slice(0, cut) : code) || '?';
  };
  function seriesOf(c) {
    const set = setCode(c);
    if (c.game === 'op') return /^OP\d/.test(set) ? 'op' : /^ST\d/.test(set) ? 'st' : 'opx';
    if (set === 'M6A' || /\b30th\b/i.test(c.setName || '')) return '30th';
    if ((c.lang || 'en') === 'en' && enSeries.has(set)) return enSeries.get(set);
    if (/^SV/.test(set)) return 'sv';
    if (/^SM/.test(set)) return 'sm';
    if (/^(SWSH|S\d|S-P$|S[ACDEFGHIJKLNOP]$|SLD|SLL)/.test(set)) return 'swsh';
    if (/^(M\d|M-P$|M[ABC][A-Z]?$|ME\d)/.test(set)) return 'mega';
    if (/^(XY|CP\d)/.test(set)) return 'xy';
    if (/^BW/.test(set)) return 'bw';
    return 'old';
  }
  const gameOf = c => (c.game === 'op' ? 'op' : 'pk');
  const setKey = c => `${gameOf(c)}|${setCode(c)}`;
  const GAME_NAME = { pk: 'Pokémon', op: 'One Piece' };
  // the ticks that count on the side showing
  const ticked = () => [...chosen].filter(k => k.startsWith(game + '|'));

  /* ---------- The pool the pick is drawn from ---------- */
  // cards you still have: not sold, and not waiting for a buyer to pay
  const available = c => (c.status === 'listed' || c.status === 'unlisted') && (from === 'all' || (from === 'bulk') === !!c.lotId);
  const sameKey = c => (unique ? [c.game, String(c.code || '').toUpperCase(), c.lang || 'en', c.cond, c.finish || 'normal', String(c.name || '').trim().toLowerCase()].join('|') : c.id);
  // copies of one card are one group, so a card you have ten of is no likelier to come up than any other
  function groups() {
    const map = new Map();
    C.cards.forEach(c => {
      if (gameOf(c) !== game || !available(c) || !chosen.has(setKey(c))) return;
      const k = sameKey(c);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(c);
    });
    return map;
  }
  const randomBelow = n => Math.floor(Math.random() * n);
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = randomBelow(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const one = list => list[randomBelow(list.length)];

  function pick() {
    if (!ticked().length) return toast('Tick at least one series or set first.');
    const pool = shuffle([...groups().values()]);
    if (!pool.length) return toast('No cards in stock match what you ticked.');
    const held = heldBack(), rank = g => held.get(identity(g[0]));
    const fresh = pool.filter(g => rank(g) === undefined);
    const again = pool.filter(g => rank(g) !== undefined).sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, want[game] - fresh.length));
    const repeat = again.map(g => one(g).id);
    picked[game] = fresh.slice(0, want[game]).map(g => one(g).id).concat(repeat);
    repeats[game] = repeat;
    current[game] = '';
    write(); renderResults();
    if (pool.length < want[game]) toast(`Only ${plural(pool.length, 'card matches', 'cards match')}, so all of them were picked.`);
    $('#spResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // another card in the place of one you don't want
  function swap(id) {
    const at = picked[game].indexOf(id);
    if (at < 0) return;
    const byId = new Map(C.cards.map(c => [c.id, c]));
    const used = new Set(picked[game].map(x => byId.get(x)).filter(Boolean).map(sameKey));
    const rest = [...groups()].filter(([k]) => !used.has(k));
    if (!rest.length) return toast('There is no other card to swap in.');
    const held = heldBack(), rank = ([, g]) => held.get(identity(g[0]));
    let from2 = rest.filter(x => rank(x) === undefined);
    const isRepeat = !from2.length;
    if (isRepeat) { const oldest = Math.min(...rest.map(rank)); from2 = rest.filter(x => rank(x) === oldest); }
    const next = one(one(from2)[1]).id;
    picked[game][at] = next;
    repeats[game] = repeats[game].filter(x => x !== id).concat(isRepeat ? [next] : []);
    write(); renderResults();
  }

  const pickedCards = () => {
    const byId = new Map(C.cards.map(c => [c.id, c]));
    return picked[game].map(id => byId.get(id)).filter(c => c && gameOf(c) === game && (c.status === 'listed' || c.status === 'unlisted'));
  };

  const english = c => {
    const raw = String(c.name || '');
    let en = '';
    try { en = (window.CrewCatalog && window.CrewCatalog.englishName(raw.replace(/\s*\(.*?\)/g, ''))) || ''; } catch (e) { /* keep the name as it is */ }
    const note = (raw.match(/\s*\(.*?\)/g) || []).join('');
    return en && en !== raw ? en + note : raw;
  };

  // the list as text, for the sale post; copies of a card share a line
  function listText() {
    const lines = new Map();
    pickedCards().forEach(c => {
      const text = `${english(c)}${c.code ? ` (${c.code})` : ''}`;
      lines.set(text, (lines.get(text) || 0) + 1);
    });
    return [...lines].map(([text, n], i) => `${i + 1}. ${text}${n > 1 ? ` ×${n}` : ''}`).join('\n');
  }

  /* ---------- Drawing ---------- */
  // every series and set in stock, with how many cards each can give
  function tree() {
    const out = new Map();
    const seen = new Set();
    C.cards.forEach(c => {
      if (gameOf(c) !== game || !available(c)) return;
      const s = seriesOf(c), k = setKey(c);
      if (!out.has(s)) out.set(s, new Map());
      const sets = out.get(s);
      if (!sets.has(k)) sets.set(k, { code: setCode(c), name: '', n: 0 });
      const set = sets.get(k);
      if (!set.name && c.setName) set.name = String(c.setName).replace(/^(Pokémon|One Piece)\s*·\s*/, '');
      const same = sameKey(c);
      if (!seen.has(same)) { seen.add(same); set.n++; }
    });
    return out;
  }

  function renderSeries() {
    const t = tree();
    $('#spSeries').innerHTML = SERIES.filter(([k]) => t.has(k)).map(([k, label]) => {
      const sets = [...t.get(k)].sort((a, b) => a[1].code.localeCompare(b[1].code, 'en', { numeric: true }));
      const on = sets.filter(([key]) => chosen.has(key)).length;
      const shown = open.has(k);
      return `<li class="sp-series${on ? ' on' : ''}">
        <div class="sp-line">
          <label><input type="checkbox" data-series="${k}" ${on === sets.length ? 'checked' : ''} data-part="${on > 0 && on < sets.length ? 1 : 0}"><span>${esc(label)}</span></label>
          <span class="sp-n">${plural(sum(sets, ([, s]) => s.n), 'card', 'cards')}</span>
          <button type="button" class="link-btn" data-open-sets="${k}" aria-expanded="${shown}">${shown ? 'Hide sets' : `Choose sets${on && on < sets.length ? ` (${on} of ${sets.length})` : ''}`}</button>
        </div>
        ${shown ? `<ul class="sp-sets">${sets.map(([key, s]) => `<li><label title="${esc(s.name)}"><input type="checkbox" data-set="${esc(key)}" ${chosen.has(key) ? 'checked' : ''}><span><b>${esc(s.code)}</b> ${esc(s.name)}</span><span class="sp-n">${s.n}</span></label></li>`).join('')}</ul>` : ''}
      </li>`;
    }).join('') || `<li class="sub">No ${GAME_NAME[game]} cards in stock.</li>`;
    $$('#spSeries [data-part="1"]').forEach(b => { b.indeterminate = true; });
    const some = ticked().length > 0, held = heldBack();
    const all = some ? [...groups().values()] : [];
    const out = all.filter(g => held.has(identity(g[0]))).length;
    $('#spAvail').textContent = some ? `${plural(all.length - out, 'card', 'cards')} to pick from${out ? `. ${out} held back from recent sales.` : ''}` : 'Tick the series you want';
    renderSales();
    $('#spPick').textContent = `Pick ${plural(want[game], 'random card', 'random cards')}`;
    if (document.activeElement !== $('#spCount')) $('#spCount').value = want[game];
    $$('#spGame [data-game]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.game === game)));
    $$('#spFrom [data-from]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.from === from)));
    $('#spUnique').checked = unique;
  }

  function renderSales() {
    const list = lastSales(game).reverse();
    $('#spSales').innerHTML = list.map(s => {
      const day = new Date(s.at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });
      return `<li><span><b>${esc(day)}</b> ${plural(s.cards.length, 'card', 'cards')}</span><button type="button" class="link-btn" data-forget="${esc(s.id)}" aria-label="Remove the sale of ${esc(day)}">Remove</button></li>`;
    }).join('') || '<li class="sub">None saved yet.</li>';
  }

  function tileHtml(c, i) {
    const img = safeUrl(c.image), name = english(c);
    return `<li class="sp-card">
      <button type="button" class="sp-art" data-edit="${esc(c.id)}" aria-label="Edit ${esc(name)}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span class="sp-no">${i + 1}</span></button>
      <b title="${esc(name)}">${esc(name)}</b>
      <span class="sub">${esc(c.code)} · ${esc(c.cond)}</span>
      ${repeats[game].includes(c.id) ? '<span class="sp-repeat">In a recent sale</span>' : ''}
      <span class="sp-acts"><button type="button" class="btn btn-line btn-sm" data-swap="${esc(c.id)}" aria-label="Swap ${esc(name)} for another card">Swap</button><button type="button" class="btn btn-ghost btn-sm" data-drop="${esc(c.id)}" aria-label="Remove ${esc(name)} from the list">Remove</button></span>
    </li>`;
  }

  function renderResults() {
    const list = pickedCards();
    $('#spResults').hidden = !list.length;
    $('#spTitle').textContent = `${plural(list.length, `${GAME_NAME[game]} card`, `${GAME_NAME[game]} cards`)} picked`;
    const again = list.filter(c => repeats[game].includes(c.id)).length;
    $('#spNote').hidden = !again;
    $('#spNote').textContent = again ? `${again} of these ${again === 1 ? 'was' : 'were'} in a recent sale, because there weren't enough other cards.` : '';
    C.longList('salepick', $('#spCards'), list.map((c, i) => [c, i]), ([c, i]) => tileHtml(c, i), `${game}|${picked[game][0] || ''}`);
  }

  function render() {
    if (!$('#view-salepick')) return;
    renderSeries();
    renderResults();
  }

  /* ---------- Wiring ---------- */
  function init() {
    const view = $('#view-salepick');
    view.addEventListener('change', e => {
      const box = e.target;
      if (box.matches('[data-series]')) {
        const sets = tree().get(box.dataset.series);
        if (sets) sets.forEach((_, key) => { if (box.checked) chosen.add(key); else chosen.delete(key); });
      } else if (box.matches('[data-set]')) {
        if (box.checked) chosen.add(box.dataset.set); else chosen.delete(box.dataset.set);
      } else if (box.id === 'spUnique') unique = box.checked;
      else return;
      const mark = box.dataset.series ? `[data-series="${box.dataset.series}"]` : box.dataset.set ? `[data-set="${box.dataset.set}"]` : '';
      write(); renderSeries();
      if (mark) { const again = $(`#spSeries ${mark}`); if (again) again.focus({ preventScroll: true }); }
    });
    $('#spCount').value = want[game];
    $('#spCount').addEventListener('input', e => {
      const n = Math.floor(Number(e.target.value));
      if (!(n >= 1)) return;
      want[game] = Math.min(n, 1000); write();
      $('#spPick').textContent = `Pick ${plural(want[game], 'random card', 'random cards')}`;
    });
    view.addEventListener('click', async e => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.game) { game = t.dataset.game; write(); render(); }
      else if (t.dataset.from) { from = t.dataset.from; write(); renderSeries(); }
      else if (t.dataset.openSets) {
        const k = t.dataset.openSets;
        if (open.has(k)) open.delete(k); else open.add(k);
        renderSeries();
        const again = $(`#spSeries [data-open-sets="${k}"]`);
        if (again) again.focus({ preventScroll: true });
      } else if (t.id === 'spClear') { ticked().forEach(k => chosen.delete(k)); write(); renderSeries(); }
      else if (t.id === 'spPick' || t.id === 'spAgain') pick();
      else if (t.dataset.swap) swap(t.dataset.swap);
      else if (t.dataset.forget) {
        sales = sales.filter(s => s.id !== t.dataset.forget);
        if (current[game] === t.dataset.forget) current[game] = '';
        sendSales(); write(); renderSeries();
        toast('Sale removed. Its cards can be picked again.');
      }
      else if (t.dataset.drop) { picked[game] = picked[game].filter(id => id !== t.dataset.drop); write(); renderResults(); }
      else if (t.id === 'spCopy') {
        try { await copyText(listText()); } catch (err) { toast('Could not copy. Try again.'); return; }
        toast(saveSale() ? 'List copied and saved as a sale.' : 'List copied. Saved sale updated.');
      }
    });
  }

  C.views.push({ key: 'salepick', init, render });
})();
