/* Costs tab: bulk stock lots, what you paid for each card (one by one or in bulk),
   and a list of supply costs like sleeves and mailers. */
(() => {
  'use strict';
  const C = window.Crew;
  const { $, $$, esc, money, plural, sum, fdate, isoDaysAgo, tile, toast } = C;

  // kind: 'single' shows cards bought one at a time, 'bulk' shows cards from bulk stock under the bulk they came in
  const KIND_KEY = 'crew-cost-kind';
  const f = { q: '', missing: false, status: 'stock', game: 'all', kind: localStorage.getItem(KIND_KEY) === 'bulk' ? 'bulk' : 'single' };
  // Costs has four pages: the overview, One Piece, Pokémon and Material (all use the same section)
  const MODES = { costs: 'all', 'costs-op': 'op', 'costs-pk': 'pk', 'costs-mat': 'mat', 'costs-matlist': 'matlist' };
  const mode = () => MODES[C.current] || 'all';
  const selected = new Set();
  let editing = false;     // true while we save a typed cost, so the table is not rebuilt under the cursor

  const shown = () => {
    const q = f.q.trim().toLowerCase();
    return C.cards.filter(c => {
      if (f.status === 'stock' && !C.inStock(c)) return false;
      if (f.game !== 'all' && c.game !== f.game) return false;
      if ((f.kind === 'bulk') !== !!(c.lotId && lotById(c.lotId))) return false;
      if (f.missing && C.hasCost(c)) return false;
      if (!C.findsCard(c, q)) return false;
      return true;
    }).sort((a, b) => (C.hasCost(a) - C.hasCost(b)) || a.code.localeCompare(b.code));
  };
  const marketOf = c => c.market || c.price || 0;
  const pctCell = c => (C.hasCost(c) && marketOf(c) ? `${Math.round((C.costOf(c) / marketOf(c)) * 100)}%` : '–');
  const lotById = id => C.lots.find(l => l.id === id);
  // What a bulk purchase cost in all: what you paid plus shipping. This is what gets spread across its cards.
  const lotCost = l => (Number(l.total) || 0) + (Number(l.shipping) || 0);
  const lotMembers = lot => C.cards.filter(c => c.lotId === lot.id);

  /* =====================================================================
     Bulk stock lots: record what you paid for a batch once; each card's cost is worked out from it
     ===================================================================== */
  // What one card of a bulk costs when you said how many cards it has: what you paid plus shipping, divided by that number
  const lotCount = l => Math.max(0, Math.floor(Number(l && l.count) || 0));
  const lotEach = l => Math.round((lotCost(l) * 100) / lotCount(l)) / 100;
  function allocateLot(id) {
    const lot = lotById(id);
    if (!lot) return;
    const list = lotMembers(lot);
    if (!list.length) return;
    if (lotCount(lot)) { const each = lotEach(lot); list.forEach(c => { c.cost = each; }); return; }
    // Bulk stock from before the number of cards was asked for: its cost is shared by the cards added so far
    const weights = list.map(c => (lot.method === 'equal' ? 1 : (marketOf(c) || 1)));
    const wsum = sum(weights, w => w);
    let left = Math.round(lotCost(lot) * 100);
    list.forEach((c, i) => {
      const share = i === list.length - 1 ? left : Math.round(lotCost(lot) * 100 * (weights[i] / wsum));
      c.cost = share / 100; left -= share;
    });
  }
  C.allocateLot = allocateLot;
  // What a card added to this bulk will cost, or null when the bulk has no number of cards yet (its cost is then shared later)
  C.lotEach = id => { const l = lotById(id); return l && lotCount(l) ? lotEach(l) : null; };

  function renderLots() {
    const lots = [...C.lots].sort((a, b) => (a.date < b.date ? 1 : -1));
    $('#lotList').innerHTML = lots.map(l => {
      const m = lotMembers(l), inStock = m.filter(C.inStock).length, n = lotCount(l);
      const cards = n
        ? `${money(lotEach(l))} a card · ${m.length} of ${plural(n, 'card', 'cards')} added${m.length ? ` (${inStock} in stock)` : ''}`
        : (m.length ? `${plural(m.length, 'card', 'cards')} (${inStock} in stock) · ${money(lotCost(l) / m.length)} each on average · add the number of cards` : 'no cards yet · add the number of cards');
      return `<li class="lot" data-lot="${l.id}">
        <div class="lot-main"><b>${esc(l.name)}</b>
          <span class="sub">${fdate(l.date)} · ${money(l.total)} paid${Number(l.shipping) > 0 ? ` + ${money(l.shipping)} shipping = ${money(lotCost(l))}` : ''} · ${cards}</span></div>
        <div class="lot-actions">
          <label class="mini-ship"><span class="sr">Shipping cost for ${esc(l.name)}</span>Shipping S$<input type="number" min="0" step="0.01" inputmode="decimal" data-lot-ship="${l.id}" value="${Number(l.shipping) > 0 ? l.shipping : ''}" placeholder="0"></label>
          <label class="mini-ship"><span class="sr">Number of cards in ${esc(l.name)}</span>Cards<input type="number" min="1" step="1" inputmode="numeric" data-lot-count="${l.id}" value="${n || ''}" placeholder="How many?"></label>
          ${n ? '' : `<label class="mini-select"><span class="sr">How ${esc(l.name)} is split</span>
            <select data-lot-method="${l.id}"><option value="market" ${l.method !== 'equal' ? 'selected' : ''}>Split by market value</option><option value="equal" ${l.method === 'equal' ? 'selected' : ''}>Split equally</option></select></label>`}
          <button type="button" class="btn btn-line btn-sm" data-lot-add="${l.id}">Add a card</button>
          <button type="button" class="btn btn-ghost btn-sm danger" data-lot-del="${l.id}">Delete</button>
        </div>
        ${m.length ? lotCardsHtml(l, m) : ''}</li>`;
    }).join('') || '<li><span class="sub">No bulk stock yet.</span></li>';
    openLotCards.forEach(fillLotCards);
  }
  // The cards in a bulk, newest first, in a list you can open under it. Pressing a card opens it for editing.
  // Which lists are open is remembered, so they stay open when the page is redrawn.
  const openLotCards = new Set();
  const addedStamp = c => Number((/\d{10,}/.exec(c.id) || [0])[0]);
  function lotCardsHtml(l, m) {
    return `<details class="lot-cards" data-lot-cards="${l.id}"${openLotCards.has(l.id) ? ' open' : ''}>
      <summary>Cards in this bulk (${m.length})</summary>
      <ul></ul>
    </details>`;
  }
  // The list is only built for a bulk that is open
  function fillLotCards(id) {
    const lot = lotById(id), box = $(`[data-lot-cards="${id}"] ul`);
    if (!lot || !box) return;
    const list = [...lotMembers(lot)].sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')) || addedStamp(b) - addedStamp(a));
    C.longList('lot ' + id, box, list, c => `<li data-edit="${c.id}" title="Edit this card">
        ${C.cardCell(c)}
        <span class="status s-${c.status}">${esc(C.STATUS[c.status] || c.status)}</span>
        <span class="lc-num"><small>Cost</small>${C.hasCost(c) ? money(C.costOf(c)) : '–'}</span>
        <span class="lc-num"><small>Listed</small>${c.price > 0 ? money(c.price) : '–'}</span>
        <span class="lc-num"><small>Market</small>${c.market > 0 ? money(c.market) : '–'}</span>
      </li>`, '', true);
  }

  /* ---------- Summary tiles ---------- */
  const gameStats = g => {
    const stock = C.cards.filter(c => C.inStock(c) && (g === 'all' || c.game === g));
    return { n: stock.length, cost: sum(stock, C.costOf), mkt: sum(stock, marketOf), missing: stock.filter(c => !C.hasCost(c)).length };
  };
  function renderKpis() {
    const m = mode();
    f.game = m === 'op' || m === 'pk' ? m : 'all';
    const gameName = { op: 'One Piece', pk: 'Pokémon' }[m] || '';
    const matTotal = sum(C.materials, x => x.amount);
    const matMonth = sum(C.materials.filter(x => { const d = C.toDate(x.date), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth(); }), x => x.amount);
    const kp = $('#costKpis');
    const cur = gameStats(f.game);
    if (m === 'all') {
      const op = gameStats('op'), pk = gameStats('pk'), all = gameStats('all');
      const other = { n: all.n - op.n - pk.n, cost: all.cost - op.cost - pk.cost };
      const soldCards = C.cards.filter(c => c.status === 'sold'), soldCost = sum(soldCards, C.costOf);
      const total = all.cost + soldCost + matTotal;
      kp.className = 'kpis four';
      kp.innerHTML =
        tile('tone-mint', 'box', money(op.cost), 'One Piece inventory cost', `${plural(op.n, 'card', 'cards')} in stock`, 'data-go="costs-op"') +
        tile('tone-blue', 'box', money(pk.cost), 'Pokémon inventory cost', `${plural(pk.n, 'card', 'cards')} in stock`, 'data-go="costs-pk"') +
        tile('tone-lavender', 'bag', money(matTotal), 'Material cost', `${money(matMonth)} this month`, 'data-go="costs-mat"') +
        tile('tone-cream', 'trend', money(total), 'Total spent', 'cards, sold cards and supplies');
      // One summary of every cost, instead of the bulk stock form
      const row = (label, sub, amt, cls) => `<li${cls ? ` class="${cls}"` : ''}><span class="mi"><b>${label}</b><span>${sub}</span></span><span class="ma">${money(amt)}</span></li>`;
      $('#costSumList').innerHTML =
        row('One Piece cards in stock', plural(op.n, 'card', 'cards'), op.cost) +
        row('Pokémon cards in stock', plural(pk.n, 'card', 'cards'), pk.cost) +
        (other.n ? row('Other cards in stock', plural(other.n, 'card', 'cards'), other.cost) : '') +
        row('Cards already sold', `what you paid for ${plural(soldCards.length, 'card', 'cards')}`, soldCost) +
        row('Materials', `${money(matMonth)} this month`, matTotal) +
        row('Total spent', 'all of the above', total, 'sum-total');
      const note = $('#costSumNote');
      note.hidden = !all.missing;
      note.textContent = all.missing ? `${plural(all.missing, 'card in stock is', 'cards in stock are')} still missing a cost, so the total is lower than it should be. Add them on the One Piece and Pokémon pages.` : '';
    } else if (m === 'mat' || m === 'matlist') {
      kp.className = 'kpis four three';
      kp.innerHTML =
        tile('tone-lavender', 'bag', money(matTotal), 'Material cost', 'all supplies so far', m === 'mat' ? 'data-go="costs-matlist"' : '') +
        tile('tone-cream', 'bag', money(matMonth), 'This month', 'supplies bought this month');
    } else {
      kp.className = 'kpis four three';
      kp.innerHTML =
        tile('tone-mint', 'box', money(cur.cost), `${gameName} inventory cost`, `${plural(cur.n, 'card', 'cards')} in stock`) +
        tile(cur.missing ? 'tone-cream' : 'tone-blue', cur.missing ? 'alert' : 'check', cur.missing, 'Cards missing a cost', cur.missing ? 'fill these in for true profit' : 'every card has a cost') +
        tile('tone-blue', 'trend', cur.mkt ? Math.round((cur.cost / cur.mkt) * 100) + '%' : '–', 'Paid vs market value', cur.mkt ? `${money(cur.mkt)} market value` : 'no market prices yet');
    }
    $('#matAllBox').hidden = m !== 'matlist';
    $('#costSummary').hidden = m !== 'all';
    $('#invCostBox').hidden = !(m === 'op' || m === 'pk');
    $('#matBox').hidden = m !== 'mat';
    $('#invCostTitle').textContent = gameName ? `${gameName} card costs` : 'Inventory cost';
    const missing = cur.missing;
    const chip = $('#cMissing');
    chip.textContent = `Missing cost · ${missing}`;
    chip.setAttribute('aria-pressed', f.missing);
  }

  /* ---------- Card cost table ---------- */
  // Identical cards are one row with a count; what you type there applies to every copy
  function groupSame(list) {
    const groups = [], at = new Map();
    list.forEach(c => { const k = C.cardKey(c); if (!at.has(k)) { at.set(k, groups.length); groups.push([]); } groups[at.get(k)].push(c); });
    return groups;
  }
  // One card row. A card in bulk stock that has a number of cards gets its cost from the bulk, so the box is read-only.
  function cardRow(g, lot, hidden) {
    const c = g[0], ids = g.map(x => x.id).join(',');
    const costs = g.map(x => (C.hasCost(x) ? Number(x.cost) : null));
    const same = costs.every(v => v === costs[0]);
    const fixed = lot && lotCount(lot);
    const costVal = same && costs[0] !== null ? (fixed ? costs[0].toFixed(2) : costs[0]) : '';
    const known = costs.filter(v => v !== null);
    const avg = known.length ? known.reduce((p, q) => p + q, 0) / known.length : null;
    return `
      <tr data-id="${c.id}"${lot ? ` class="lot-row" data-in-lot="${lot.id}"` : ''}${hidden ? ' hidden' : ''}>
        <td class="c-star"><input type="checkbox" data-pick="${ids}" ${g.every(x => selected.has(x.id)) ? 'checked' : ''} aria-label="Select ${esc(c.name)}"></td>
        <td>${C.cardCell(c)}${g.length > 1 ? `<span class="qty-pill many" title="${plural(g.length, 'copy', 'copies')}">×${g.length}</span>` : ''}</td>
        <td class="num">${c.market ? money(c.market) : '–'}</td>
        <td class="num"><label class="cost-field"${fixed ? ` title="Set by ${esc(lot.name)}: ${money(lotEach(lot))} a card"` : ''}><span class="sr">Cost for ${esc(c.name)}</span>S$<input class="cost-in" type="number" min="0" step="0.01" inputmode="decimal" data-cost="${ids}" placeholder="${same ? '0' : 'Different'}" value="${costVal}"${fixed ? ' readonly' : ''}></label></td>
        <td class="num" data-pct="${c.id}">${pctCell({ ...c, cost: avg })}</td>
        <td><span class="status s-${c.status}">${C.STATUS[c.status]}</span></td>
        <td class="c-edit">${C.editBtn(c)}</td>
      </tr>`;
  }
  // Bulk view: a line for each bulk with what it cost; pressing it opens the cards that came in it.
  // Which bulks are open is remembered while the app is open. A search opens every bulk with a match.
  const openCostLots = new Set();
  function lotHead(l, m, open) {
    // m is the cards shown (after the filters); the figures on the line are for every card in the bulk
    const ids = m.map(x => x.id).join(','), all = lotMembers(l), n = lotCount(l), inStock = all.filter(C.inStock).length;
    const each = n ? `${money(lotEach(l))} a card` : `${money(lotCost(l) / all.length)} each on average`;
    const sub = [fdate(l.date), `${money(lotCost(l))} paid`, each, n ? `${all.length} of ${n} cards added` : plural(all.length, 'card', 'cards'), `${inStock} in stock`].join(' · ');
    return `
      <tr class="lot-head" data-lot-head="${l.id}">
        <td class="c-star"><input type="checkbox" data-pick="${ids}" ${m.every(x => selected.has(x.id)) ? 'checked' : ''} aria-label="Select every card in ${esc(l.name)}"></td>
        <td colspan="6"><button type="button" class="lot-toggle" data-lot-toggle="${l.id}" aria-expanded="${open}">
          <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          <span class="lh-text"><b>${esc(l.name)}</b><span class="sub">${sub}</span></span>
        </button></td>
      </tr>`;
  }
  // bulks you closed while a search was holding them all open
  const shutCostLots = new Set();
  function renderRows() {
    const list = shown();
    const items = []; // one entry per line of the table: a bulk's own line, or a card (copies of it share a line)
    if (f.kind === 'bulk') {
      const byLot = new Map();
      list.forEach(c => { if (!byLot.has(c.lotId)) byLot.set(c.lotId, []); byLot.get(c.lotId).push(c); });
      const lots = [...byLot.keys()].map(lotById).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(a.name).localeCompare(String(b.name))));
      lots.forEach(l => {
        const m = byLot.get(l.id), open = openCostLots.has(l.id) || (!!f.q.trim() && !shutCostLots.has(l.id));
        items.push({ lot: l, m, open });
        if (open) groupSame(m).forEach(g => items.push({ g, lot: l }));
      });
    } else {
      groupSame(list).forEach(g => items.push({ g, lot: null }));
    }
    C.longList('costs', $('#costRows'), items, x => (x.g ? cardRow(x.g, x.lot, false) : lotHead(x.lot, x.m, x.open)),
      [f.kind, f.q.trim().toLowerCase(), f.status, f.game, f.missing].join('|'));
    $('#costEmpty').hidden = list.length > 0;
    $('#costEmptyText').textContent = f.kind === 'bulk'
      ? (C.lots.length ? 'No bulk stock cards to show.' : 'No bulk stock yet. Add one on Add stock, under Bulk.')
      : 'No single cards to show.';
    $$('#cKind [data-kind]').forEach(b => b.setAttribute('aria-selected', b.dataset.kind === f.kind));
    const all = $('#costAll');
    all.checked = list.length > 0 && list.every(c => selected.has(c.id));
    all.indeterminate = !all.checked && list.some(c => selected.has(c.id));
    renderBulk();
  }

  function renderBulk() {
    const n = selected.size;
    $('#bulkBar').hidden = !n;
    $('#bulkCount').textContent = `${plural(n, 'card', 'cards')} selected`;
    // ticked cards can go into a bulk stock lot, picked here
    const pick = $('#bulkLot'), was = pick.value;
    const lots = [...C.lots].sort((a, b) => (a.date < b.date ? 1 : -1));
    $('#bulkLotWrap').hidden = !lots.length;
    pick.innerHTML = lots.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
    if (lots.some(l => l.id === was)) pick.value = was;
  }

  /* ---------- Saving typed costs ---------- */
  function setCost(idList, raw) {
    const ids = String(idList).split(',');
    const cards = ids.map(id => C.cards.find(x => x.id === id)).filter(Boolean);
    if (!cards.length) return;
    const v = String(raw).trim();
    cards.forEach(c => { c.cost = v === '' ? null : Math.max(0, parseFloat(v) || 0); });
    editing = true; C.save(); C.render(); editing = false;
    const cell = $(`[data-pct="${ids[0]}"]`);
    if (cell) cell.textContent = pctCell(cards[0]);
  }

  function applyEach() {
    const v = parseFloat($('#bulkEach').value);
    if (!(v >= 0)) return toast('Enter a cost of S$0 or more.');
    const ids = [...selected];
    ids.forEach(id => { C.cards.find(c => c.id === id).cost = v; });
    selected.clear(); $('#bulkEach').value = '';
    C.save(); C.render(); toast(`Set ${money(v)} on ${plural(ids.length, 'card', 'cards')}`);
  }

  // Split a bundle price across the selected cards in proportion to market value (or list price).
  function applySplit() {
    const total = parseFloat($('#bulkTotal').value);
    if (!(total >= 0)) return toast('Enter the bundle total first.');
    const list = [...selected].map(id => C.cards.find(c => c.id === id)).filter(Boolean);
    if (!list.length) return;
    const weights = list.map(marketOf), wsum = sum(weights, w => w);
    let left = Math.round(total * 100);
    list.forEach((c, i) => {
      const share = i === list.length - 1 ? left : Math.round(total * 100 * (wsum ? weights[i] / wsum : 1 / list.length));
      c.cost = share / 100; left -= share;
    });
    selected.clear(); $('#bulkTotal').value = '';
    C.save(); C.render(); toast(`Split ${money(total)} across ${plural(list.length, 'card', 'cards')}`);
  }

  /* ---------- Materials ---------- */
  function renderMaterials() {
    const list = [...C.materials].sort((a, b) => (a.date < b.date ? 1 : -1));
    $('#matList').innerHTML = list.map(m => `<li>
      <span class="mi"><b>${esc(m.item)}</b><span>${fdate(m.date)}${m.qty > 1 ? ` · Qty ${m.qty} · ${money(m.amount / m.qty)} each` : ''}</span></span>
      <span class="ma">${money(m.amount)}</span>
      <button type="button" class="star" data-mat-edit="${m.id}" aria-label="Edit ${esc(m.item)}" title="Edit">${C.icon('pencil')}</button>
      <button type="button" class="star" data-del="${m.id}" aria-label="Delete ${esc(m.item)}" title="Delete"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </li>`).join('') || '<li><span class="sub">No materials yet.</span></li>';
  }

  /* ---------- All materials: a list you read first; the pencil on a line opens it for editing ---------- */
  const eachText = x => ((Number(x.qty) || 1) > 1 ? money(x.amount / x.qty) : '–');
  const matDraft = new Map(); // lines open for editing: id -> { date, item, qty, amount } as typed so far
  const draftOf = m => ({ date: m.date || '', item: m.item, qty: m.qty > 1 ? m.qty : 1, amount: m.amount });
  function renderMatAll() {
    const list = [...C.materials].sort((a, b) => (a.date < b.date ? 1 : -1));
    $('#matAllRows').innerHTML = list.map(m => {
      const d = matDraft.get(m.id), open = !!d;
      const actions = `<td class="c-edit"><span class="row-actions">
        <button type="button" class="star" data-mat-pen="${m.id}" aria-pressed="${open}" aria-label="${open ? 'Stop editing' : 'Edit'} ${esc(m.item)}" title="${open ? 'Stop editing' : 'Edit'}">${C.icon('pencil')}</button>
        <button type="button" class="star" data-mat-del="${m.id}" aria-label="Delete ${esc(m.item)}" title="Delete"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span></td>`;
      if (!open) {
        return `<tr data-mat="${m.id}">
      <td data-label="Date">${fdate(m.date)}</td>
      <td data-label="Item">${esc(m.item)}</td>
      <td data-label="Qty" class="num">${m.qty > 1 ? m.qty : 1}</td>
      <td data-label="Total cost" class="num">${money(m.amount)}</td>
      <td data-label="Each" class="num">${eachText(m)}</td>
      ${actions}</tr>`;
      }
      return `<tr data-mat="${m.id}" class="is-editing">
      <td data-label="Date"><input type="date" data-mf="date" value="${esc(d.date)}" aria-label="Date for ${esc(m.item)}"></td>
      <td data-label="Item"><input type="text" data-mf="item" value="${esc(d.item)}" aria-label="Item" autocomplete="off"></td>
      <td data-label="Qty" class="num"><input type="number" data-mf="qty" min="1" step="1" inputmode="numeric" value="${esc(d.qty)}" aria-label="Qty for ${esc(m.item)}"></td>
      <td data-label="Total cost" class="num"><label class="cost-field">S$<input type="number" data-mf="amount" min="0" step="0.01" inputmode="decimal" value="${esc(d.amount)}" aria-label="Total cost for ${esc(m.item)}"></label></td>
      <td data-label="Each" class="num" data-each="${m.id}">${eachText({ qty: d.qty, amount: parseFloat(d.amount) || 0 })}</td>
      ${actions}</tr>`;
    }).join('');
    $('#matAllEmpty').hidden = list.length > 0;
    $('#matFoot').hidden = !matDraft.size;
  }
  function openMatEdit(id) {
    const m = C.materials.find(x => x.id === id);
    if (m && !matDraft.has(id)) matDraft.set(id, draftOf(m));
  }
  function saveMatDrafts() {
    // Check every open line first, so a mistake does not save half of them
    for (const [id, d] of matDraft) {
      if (!String(d.item).trim()) return toast('Every item needs a name.');
      if (!(parseFloat(d.amount) >= 0)) return toast('Enter a cost of S$0 or more on each line.');
      if (!C.materials.find(x => x.id === id)) matDraft.delete(id);
    }
    const n = matDraft.size;
    matDraft.forEach((d, id) => {
      const m = C.materials.find(x => x.id === id);
      m.item = String(d.item).trim();
      m.amount = parseFloat(d.amount);
      m.qty = Math.max(1, Math.min(1000000, parseInt(d.qty, 10) || 1));
      if (d.date) m.date = d.date;
    });
    matDraft.clear();
    C.setMaterials(C.materials); C.render(); renderMatAll();
    toast(n === 1 ? 'Saved' : 'Materials saved');
  }

  /* ---------- Wiring ---------- */
  function init() {
    // wait for a short pause in typing, so the list is drawn once per word and not once per letter
    let searchTimer = 0;
    $('#cSearch').addEventListener('input', e => { f.q = e.target.value; shutCostLots.clear(); clearTimeout(searchTimer); searchTimer = setTimeout(renderRows, 140); });
    $('#cStatus').addEventListener('change', e => { f.status = e.target.value; renderRows(); });
    $('#cKind').addEventListener('click', e => {
      const b = e.target.closest('[data-kind]');
      if (!b || b.dataset.kind === f.kind) return;
      f.kind = b.dataset.kind;
      localStorage.setItem(KIND_KEY, f.kind);
      selected.clear();
      renderRows();
    });
    // Pressing a bulk's line opens or closes the cards in it
    $('#costRows').addEventListener('click', e => {
      const t = e.target.closest('[data-lot-toggle]');
      if (!t) return;
      const id = t.dataset.lotToggle, open = t.getAttribute('aria-expanded') !== 'true';
      if (open) { openCostLots.add(id); shutCostLots.delete(id); } else { openCostLots.delete(id); shutCostLots.add(id); }
      renderRows();
      const again = $(`[data-lot-toggle="${id}"]`);
      if (again) again.focus({ preventScroll: true });
    });
    document.addEventListener('crew:view', () => {
      if (C.current !== 'costs-matlist') matDraft.clear();
      if (C.current.startsWith('costs')) { renderKpis(); renderRows(); renderMatAll(); }
    });
    $('#cMissing').addEventListener('click', () => { f.missing = !f.missing; renderKpis(); renderRows(); });

    $('#costRows').addEventListener('change', e => {
      if (e.target.matches('[data-cost]')) setCost(e.target.dataset.cost, e.target.value);
      if (e.target.matches('[data-pick]')) {
        e.target.dataset.pick.split(',').forEach(id => { if (e.target.checked) selected.add(id); else selected.delete(id); });
        const list = shown(), all = $('#costAll');
        all.checked = list.length > 0 && list.every(c => selected.has(c.id));
        all.indeterminate = !all.checked && list.some(c => selected.has(c.id));
        renderBulk();
      }
    });
    $('#costRows').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('[data-cost]')) {
        e.preventDefault();
        // the next box you can type in: not inside a closed bulk, and not one whose cost comes from its bulk
        const open = () => $$('#costRows [data-cost]').filter(x => !x.readOnly && !x.closest('tr').hidden);
        const i = open().indexOf(e.target);
        e.target.blur();
        const next = open()[i + 1];
        if (next) next.focus();
      }
    });
    $('#costAll').addEventListener('change', e => {
      shown().forEach(c => { if (e.target.checked) selected.add(c.id); else selected.delete(c.id); });
      renderRows();
    });
    $('#bulkApplyEach').addEventListener('click', applyEach);
    $('#bulkSplit').addEventListener('click', applySplit);
    $('#bulkClear').addEventListener('click', () => { selected.clear(); renderRows(); });
    // Put the ticked cards into a bulk stock lot; their costs are worked out from what the lot cost
    $('#bulkLotAdd').addEventListener('click', () => {
      const lot = lotById($('#bulkLot').value);
      if (!lot) return toast('Add bulk stock first, on the Add stock page.');
      const picked = [...selected].map(x => C.cards.find(c => c.id === x)).filter(Boolean);
      if (!picked.length) return;
      const prev = new Set(picked.map(c => c.lotId).filter(l => l && l !== lot.id));
      picked.forEach(c => { c.lotId = lot.id; });
      allocateLot(lot.id); prev.forEach(allocateLot);
      selected.clear(); C.save(); C.render();
      toast(`${plural(picked.length, 'card', 'cards')} put in ${lot.name}. Costs worked out from ${money(lotCost(lot))}.`);
    });

    // Bulk stock lots
    $('#lotForm').elements.date.value = isoDaysAgo(0);
    $('#lotForm').addEventListener('submit', e => {
      e.preventDefault();
      const d = new FormData(e.target), total = parseFloat(d.get('total')), count = Math.floor(Number(d.get('count')) || 0);
      if (!(total >= 0)) return toast('Enter what you paid in total.');
      if (!(count >= 1)) return toast('Enter how many cards are in the bulk.');
      const shipping = Math.max(0, parseFloat(d.get('shipping')) || 0);
      const lot = { id: 'l' + Date.now(), name: String(d.get('name')).trim(), date: d.get('date') || isoDaysAgo(0), total, shipping, count, method: 'equal' };
      C.setLots([...C.lots, lot]);
      e.target.reset(); e.target.elements.date.value = isoDaysAgo(0);
      C.render(); toast(`Bulk stock added. Each card in it costs ${money(lotEach(lot))}. Add cards to it below.`);
    });
    $('#lotList').addEventListener('click', e => {
      const add = e.target.closest('[data-lot-add]'), del = e.target.closest('[data-lot-del]');
      // Adding to bulk stock goes straight to the online search, on the same game and language as the cards already in it,
      // or Japanese Pokémon for a new one (most bulk is Japanese Pokémon)
      if (add) {
        const lot = lotById(add.dataset.lotAdd), first = lot && lotMembers(lot)[0];
        C.addToLot(add.dataset.lotAdd, first ? first.game : 'pk', first ? (first.lang || 'en') : 'ja');
      }
      else if (del) {
        const lot = lotById(del.dataset.lotDel);
        C.ask({ title: `Are you sure you want to delete ${lot.name}?`, message: 'Its cards keep the costs they have now.', ok: 'Delete' }).then(yes => {
          if (!yes) return;
          C.cards.forEach(c => { if (c.lotId === lot.id) delete c.lotId; });
          C.setLots(C.lots.filter(l => l.id !== lot.id)); C.save(); C.render();
        });
      }
    });
    // remember which bulk card lists are open
    $('#lotList').addEventListener('toggle', e => {
      const d = e.target.closest && e.target.closest('[data-lot-cards]');
      if (!d) return;
      if (d.open) { openLotCards.add(d.dataset.lotCards); fillLotCards(d.dataset.lotCards); } else openLotCards.delete(d.dataset.lotCards);
    }, true);
    $('#lotList').addEventListener('change', e => {
      const ship = e.target.closest('[data-lot-ship]');
      if (ship) {
        const lot = lotById(ship.dataset.lotShip);
        if (!lot) return;
        lot.shipping = Math.max(0, parseFloat(ship.value) || 0);
        C.setLots(C.lots); allocateLot(lot.id); C.save(); C.render();
        return toast(lot.shipping ? `Shipping set to ${money(lot.shipping)}. Costs re-split.` : 'Shipping removed. Costs re-split.');
      }
      const cnt = e.target.closest('[data-lot-count]');
      if (cnt) {
        const lot = lotById(cnt.dataset.lotCount);
        if (!lot) return;
        const n = Math.floor(Number(cnt.value) || 0);
        if (n >= 1) lot.count = n; else delete lot.count;
        C.setLots(C.lots); allocateLot(lot.id); C.save(); C.render();
        return toast(n >= 1 ? `${lot.name} has ${plural(n, 'card', 'cards')}. Each costs ${money(lotEach(lot))}.` : 'Number of cards removed.');
      }
      const sel = e.target.closest('[data-lot-method]');
      if (!sel) return;
      const lot = lotById(sel.dataset.lotMethod);
      lot.method = sel.value; C.setLots(C.lots);
      allocateLot(lot.id); C.save(); C.render();
      toast(`Costs re-split ${sel.value === 'equal' ? 'equally' : 'by market value'}`);
    });

    $('#matAllRows').addEventListener('input', e => {
      const t = e.target.closest('[data-mf]'), tr = e.target.closest('[data-mat]');
      const d = tr && matDraft.get(tr.dataset.mat);
      if (!t || !d) return;
      d[t.dataset.mf] = t.value;
      const cell = $(`[data-each="${tr.dataset.mat}"]`);
      if (cell) cell.textContent = eachText({ qty: d.qty, amount: parseFloat(d.amount) || 0 });
    });
    $('#matAllRows').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-mf]')) { e.preventDefault(); saveMatDrafts(); } });
    $('#matAllRows').addEventListener('click', e => {
      const pen = e.target.closest('[data-mat-pen]'), del = e.target.closest('[data-mat-del]');
      if (pen) {
        const id = pen.dataset.matPen;
        if (matDraft.has(id)) matDraft.delete(id); else openMatEdit(id);
        renderMatAll();
        const first = matDraft.has(id) && $(`[data-mat="${id}"] [data-mf="item"]`);
        if (first) first.focus();
      } else if (del) {
        const m = C.materials.find(x => x.id === del.dataset.matDel);
        if (!m) return;
        C.ask({ title: `Are you sure you want to delete ${m.item}?`, message: `${money(m.amount)} will be taken off your material cost. This can't be undone.`, ok: 'Delete' }).then(yes => {
          if (!yes) return;
          matDraft.delete(m.id);
          C.setMaterials(C.materials.filter(x => x.id !== m.id)); C.render(); renderMatAll();
        });
      }
    });
    $('#matSave').addEventListener('click', saveMatDrafts);
    $('#matCancel').addEventListener('click', () => { matDraft.clear(); renderMatAll(); });

    $('#matList').addEventListener('click', e => {
      const pen = e.target.closest('[data-mat-edit]');
      if (pen) { openMatEdit(pen.dataset.matEdit); C.go('costs-matlist'); return; }
      const del = e.target.closest('[data-del]');
      if (!del) return;
      const m = C.materials.find(x => x.id === del.dataset.del);
      if (!m) return;
      C.ask({ title: `Are you sure you want to delete ${m.item}?`, message: `${money(m.amount)} will be taken off your material cost. This can't be undone.`, ok: 'Delete' }).then(yes => {
        if (!yes) return;
        C.setMaterials(C.materials.filter(x => x.id !== m.id)); C.render();
      });
    });
    $('#matForm').addEventListener('submit', e => {
      e.preventDefault();
      const d = new FormData(e.target), amount = parseFloat(d.get('amount'));
      if (!(amount >= 0)) return toast('Enter a cost of S$0 or more.');
      const qty = Math.max(1, Math.min(1000000, parseInt(d.get('qty'), 10) || 1));
      C.setMaterials([...C.materials, { id: 'm' + Date.now(), item: String(d.get('item')).trim(), qty, amount, date: isoDaysAgo(0) }]);
      e.target.reset(); C.render(); toast('Expense added');
    });
  }

  // Every card in a bulk that has a number of cards costs (what you paid + shipping) / number of cards.
  // A card saved with another cost (typed in before the cost came from the bulk, or synced from an older copy) is put right here.
  function fixLotCosts() {
    let fixed = 0;
    C.lots.forEach(l => {
      if (!lotCount(l)) return;
      const each = lotEach(l);
      lotMembers(l).forEach(c => { if (!(Math.abs(Number(c.cost) - each) < 0.005)) { c.cost = each; fixed++; } });
    });
    return fixed;
  }

  C.views.push({
    key: 'costs',
    init,
    // runs before every draw: costs put right here change what the other pages show, so everything is drawn again after it
    check() { if (fixLotCosts()) { C.save(); setTimeout(C.render); return true; } return false; },
    render() { renderKpis(); renderMaterials(); renderLots(); if (!editing) { renderRows(); renderMatAll(); } },
    reset() { selected.clear(); },
  });
})();
