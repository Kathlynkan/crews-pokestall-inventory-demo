/* Collection: how each buyer gets their sold cards. Three methods, each with its own details:
   card hold (red once the last purchase is more than 3 months old), meet up (location) and mailing (price, tracking).
   A buyer's cards are collected as one order. Once it is marked done, cards sold to them later are a new order: back in Card hold. */
(() => {
  'use strict';
  const C = window.Crew, T = window.CrewTelegram;
  const { $, $$, esc, money, plural, sum, toast } = C;

  const KEY = 'crew-collect-v1';
  const METHODS = [
    ['hold', 'Card hold'],
    ['meetup', 'Meet up'],
    ['mail', 'Mailing'],
  ];
  const DONE_TXT = { hold: ['Mark collected', 'Collected · undo'], meetup: ['Mark met up', 'Met up · undo'], mail: ['Mark mailed', 'Mailed · undo'] };
  const HINTS = {
    hold: 'Buyers whose cards you are keeping for them. A hold lasts 3 months after their last purchase, so the time turns red once it passes.',
    meetup: 'Buyers collecting in person. Type where you are meeting.',
    mail: 'Buyers getting their cards by post. Type the mailing price and the tracking number.',
  };

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(info)); if (window.CrewSync) window.CrewSync.touch(); } catch (e) { /* ignore */ } };
  let info = read();          // one record per buyer: { method, location, mailPrice, tracking, done }
  let method = 'hold';        // which list is showing
  let showDone = false;       // also list buyers who already collected
  const opened = new Set();   // buyers whose every card is showing, past the first six

  const keyOf = b => T.norm(b);
  const rec = key => info[key] || {};
  const methodOf = key => rec(key).method || 'hold';

  const soldOf = key => C.cards.filter(c => c.status === 'sold' && keyOf(c.buyer) === key);
  const idsOf = list => list.map(c => c.id);

  /* The order being collected is the buyer's sold cards that have not been handed over yet. Once it is marked done, those cards are
     remembered (closed), so cards sold to the same buyer later start a new order. A finished order is shown as the one that was finished. */
  function orderOf(key, all = soldOf(key)) {
    const r = rec(key), closed = new Set(r.closed || []);
    if (r.done) {
      const last = new Set(r.last || []), mine = all.filter(c => last.has(c.id));
      return mine.length ? mine : all.filter(c => closed.has(c.id));
    }
    return all.filter(c => !closed.has(c.id));
  }
  // A finished order with newer sales behind it starts again in Card hold. What was typed for the old order (mailing, tracking, meet-up) is kept under history.
  function reopen() {
    let changed = false;
    const today = C.isoDaysAgo(0);
    Object.keys(info).forEach(key => {
      const r = info[key];
      if (!r || !r.done) return;
      const all = soldOf(key);
      if (!r.closed) { // marked done before orders were tracked: what sold before today was handed over
        const old = idsOf(all.filter(c => (c.soldAt || '') < today));
        info[key] = { ...r, closed: old, last: old.slice() }; changed = true;
      }
      const now = info[key], closed = new Set(now.closed);
      if (!all.some(c => !closed.has(c.id))) return;
      const was = { ids: now.last || [], method: now.method || 'hold' };
      ['location', 'mailPrice', 'tracking'].forEach(k => { if (now[k] !== undefined && now[k] !== '') was[k] = now[k]; });
      info[key] = { method: 'hold', closed: now.closed, last: [], history: (now.history || []).concat(was) };
      changed = true;
    });
    if (changed) write();
  }
  // Done, or undo: the order's cards are closed or opened again
  function toggleDone(key) {
    const r = rec(key);
    if (r.done) {
      const last = new Set(r.last || []);
      info[key] = { ...r, done: false, closed: (r.closed || []).filter(id => !last.has(id)), last: [] };
    } else {
      const ids = idsOf(orderOf(key));
      info[key] = { ...r, done: true, closed: [...new Set((r.closed || []).concat(ids))], last: ids };
    }
    write();
  }

  // Every buyer with an order to collect, with what is in it and when it was last bought
  function buyers() {
    const map = new Map();
    C.cards.filter(c => c.status === 'sold' && String(c.buyer || '').trim()).forEach(c => {
      const key = keyOf(c.buyer);
      if (!map.has(key)) map.set(key, { key, name: c.buyer, all: [] });
      map.get(key).all.push(c);
    });
    const out = [];
    map.forEach(b => {
      b.cards = orderOf(b.key, b.all).slice().sort((x, y) => ((x.soldAt || '') < (y.soldAt || '') ? 1 : -1));
      if (!b.cards.length) return;
      b.last = b.cards.reduce((m, c) => ((c.soldAt || '') >= m ? (c.soldAt || '') : m), '');
      b.name = (b.cards.find(c => (c.soldAt || '') === b.last) || b.cards[0]).buyer;
      out.push(b);
    });
    return out;
  }

  // True when the date is more than 3 calendar months ago
  const overThreeMonths = iso => {
    if (!iso) return false;
    const d = C.toDate(iso);
    d.setMonth(d.getMonth() + 3);
    return d < new Date();
  };
  const spanText = days => (days < 1 ? 'today' : days < 60 ? plural(days, 'day', 'days') : plural(Math.floor(days / 30), 'month', 'months'));

  const pillBtn = (m, label, on, extra = '') => `<button type="button" class="pill-tog m-${m} ${extra}" data-method="${m}" aria-pressed="${on}">${label}</button>`;

  // What the cards sold for and, when posting with a mailing price typed, that plus mailing. The cards total can be typed over.
  function totalLines(cards, key, mail = rec(key).mailPrice) {
    const items = sum(cards, c => c.soldPrice), n = plural(cards.length, 'card', 'cards');
    const post = methodOf(key) === 'mail' && String(mail ?? '') !== '' ? Math.max(0, parseFloat(mail) || 0) : null;
    const line = (label, v, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${money(v)}</dd></div>`;
    const typed = (label, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd><label class="ct-edit">S$<input type="number" data-total min="0" step="0.01" inputmode="decimal" value="${items.toFixed(2)}" aria-label="Total for ${n} in Singapore dollars"></label></dd></div>`;
    const reset = cards.some(c => c.soldWas != null) ? '<div class="ct-note"><dd>Your total, split across the cards. <button type="button" class="link-btn" data-total-reset>Use card prices</button></dd></div>' : '';
    return (post === null ? typed(`Total for ${n}`, 'all') : typed(n) + line('Mailing', post) + line('Total with mailing', items + post, 'all')) + reset;
  }
  // Redraws the totals while a mailing price is still being typed
  const liveTotal = (e, box) => {
    if (!box || !e.target.matches('[data-f="mailPrice"]')) return;
    const key = box.dataset.key, out = box.querySelector('.ct-total');
    if (out) out.innerHTML = totalLines(orderOf(key), key, e.target.value);
  };

  const priceTag = c => `<bdi data-sold="${esc(c.id)}">${money(c.soldPrice)}</bdi>`;

  // Typing over the total splits it evenly across the buyer's sold cards, like a bundle price in Add sale.
  // Each card's own price is remembered so "Use card prices" can put it back.
  let quiet = false; // true while saving a price, so the box being typed in is not redrawn under your finger
  function savePrices(box, key, msg) {
    quiet = true; C.save(); C.render(); quiet = false;
    const sold = soldOf(key);
    box.querySelectorAll('[data-sold]').forEach(el => { const c = sold.find(x => x.id === el.dataset.sold); if (c) el.textContent = money(c.soldPrice); });
    const out = box.querySelector('.ct-total');
    if (out) out.innerHTML = totalLines(orderOf(key), key);
    const stat = (name, html) => { const el = box.querySelector(`[data-stat="${name}"]`); if (el) el.innerHTML = html; };
    stat('spent', money(sum(sold, c => c.soldPrice)));
    stat('profit', C.signed(sum(sold, C.profit)));
    toast(msg);
  }
  function typeTotal(input, box, key) {
    const sold = orderOf(key), v = Math.round(parseFloat(input.value) * 100) / 100;
    const before = Math.round(sum(sold, c => c.soldPrice) * 100) / 100;
    if (!sold.length || v === before) { input.value = before.toFixed(2); return; }
    if (!(v > 0) || Math.round(v * 100) < sold.length) { input.value = before.toFixed(2); return toast('Type a total above S$0.'); }
    const shares = C.splitTotal(v, sold.length);
    sold.forEach((c, i) => { if (c.soldWas == null) c.soldWas = c.soldPrice; c.soldPrice = shares[i]; });
    savePrices(box, key, `Total for ${sold[0].buyer} is now ${money(v)}`);
  }
  function resetTotal(box, key) {
    orderOf(key).forEach(c => { if (c.soldWas != null) { c.soldPrice = c.soldWas; delete c.soldWas; } });
    savePrices(box, key, 'Back to the card prices');
  }

  function rowHtml(b) {
    const r = rec(b.key), m = methodOf(b.key);
    const all = opened.has(b.key), shown = all ? b.cards : b.cards.slice(0, 6);
    const bought = `<ul class="bought bought-pics" aria-label="What ${esc(b.name)} bought">${shown.map(c => `<li class="bcard">${C.thumb(c)}<b>${esc(c.name)}</b><span>${esc(c.code)} · ${priceTag(c)}</span></li>`).join('')}${b.cards.length > 6 ? `<li class="bmore"><button type="button" class="btn btn-line btn-sm" data-more aria-expanded="${all}">${all ? 'Show less' : `+${b.cards.length - shown.length} more`}</button></li>` : ''}</ul>`;
    let head = '', fields = '';
    if (m === 'hold') {
      const days = C.daysSince(b.last), over = overThreeMonths(b.last);
      head = `<span class="age-pill ${over ? 'over' : ''}" title="${over ? 'Their last purchase was more than 3 months ago' : 'Within the 3 month hold'}">${spanText(days)} since last purchase${over ? ' · over 3 months' : ''}</span>`;
    } else if (m === 'meetup') {
      fields = `<div class="collect-fields one"><label>Meet-up location<input data-f="location" value="${esc(r.location || '')}" placeholder="e.g. Station A, Saturday 3pm" autocomplete="off"></label></div>`;
    } else {
      fields = `<div class="collect-fields"><label>Mailing price (S$)<input data-f="mailPrice" type="number" min="0" step="0.01" value="${esc(r.mailPrice ?? '')}" placeholder="e.g. 2"></label>
        <label>Tracking number<input data-f="tracking" value="${esc(r.tracking || '')}" placeholder="Tracking number" autocomplete="off"></label></div>`;
    }
    const again = !r.done && (r.history || []).length ? '<span class="age-pill new" title="Their earlier order was already collected. These cards are a new order.">New order</span>' : '';
    return `<article class="collect-row m-${m} ${r.done ? 'is-done' : ''}" data-key="${esc(b.key)}">
      <header><h3>${esc(b.name)}</h3>${head}${again}</header>
      ${bought}
      ${fields}
      <dl class="ct-total">${totalLines(b.cards, b.key)}</dl>
      <footer>${m === 'hold' ? `<span class="sub">Collect by</span>${METHODS.filter(([k]) => k !== 'hold').map(([k, l]) => pillBtn(k, l, false, 'pill-sm')).join('')}` : ''}
        ${m === 'hold' ? '' : `<button type="button" class="btn ${r.done ? 'btn-line' : 'btn-primary'} btn-sm" data-done>${r.done ? DONE_TXT[m][1] : '\u2713 ' + DONE_TXT[m][0]}</button>`}</footer>
    </article>`;
  }

  function render() {
    if (!$('#collectList') || quiet) return;
    reopen();
    if (C.current === 'buyer') renderBuyerPage();
    const all = buyers();
    const active = all.filter(b => !rec(b.key).done);
    $('#collectPills').innerHTML = METHODS.map(([k, l, e]) => `<button type="button" class="pill-tog m-${k}" data-method-tab="${k}" aria-pressed="${k === method}">${l}<span class="cnt2">${active.filter(b => methodOf(b.key) === k).length}</span></button>`).join('');
    let list = all.filter(b => methodOf(b.key) === method && (showDone || !rec(b.key).done));
    list.sort(method === 'hold' ? (a, b) => (a.last < b.last ? -1 : 1) : (a, b) => (a.last < b.last ? 1 : -1));
    const doneN = all.filter(b => methodOf(b.key) === method && rec(b.key).done).length;
    $('#collectList').innerHTML = list.map(rowHtml).join('') ||
      `<div class="empty small"><p><strong>No buyers here.</strong></p></div>`;
    const t = $('#collectDone');
    t.hidden = !doneN;
    t.textContent = showDone ? 'Hide collected buyers' : `Show ${plural(doneN, 'collected buyer', 'collected buyers')}`;
    // the sidebar pills reflect what is open
    $$('#sub-sold [data-collection]').forEach(b => b.setAttribute('aria-pressed', String(C.current === 'collection')));
  }


  /* ---------- Buyer page (opened from the Buyers tab) ---------- */
  let curBuyer = '';
  const STATE_TXT = {
    hold: ['On hold', 'Collected'],
    meetup: ['To meet up', 'Met up'],
    mail: ['To mail', 'Mailed'],
  };

  function renderBuyerPage() {
    const host = $('#buyerPage');
    if (!host || !curBuyer) return;
    const key = keyOf(curBuyer);
    reopen();
    const sold = soldOf(key).sort((a, b) => ((a.soldAt || '') < (b.soldAt || '') ? 1 : -1));
    const open = C.cards.filter(c => c.status === 'claimed' && keyOf(c.buyer) === key);
    if (!sold.length && !open.length) { C.go('buyers'); return; }
    const shownName = (sold[0] || open[0]).buyer;
    const spent = sum(sold, c => c.soldPrice), prof = sum(sold, C.profit);
    const orders = new Set(sold.map(c => c.soldAt)).size;
    const last = sold.length ? sold[0].soldAt : '';
    const r = rec(key), m = methodOf(key), done = !!r.done;
    const order = orderOf(key, sold), inOrder = new Set(idsOf(order)), closed = new Set(r.closed || []);
    const orderLast = order.reduce((x, c) => ((c.soldAt || '') > x ? (c.soldAt || '') : x), '');
    // each card shows where its order stands: this order's state, or Fulfilled for an earlier one
    const chipOf = c => (done && inOrder.has(c.id) ? `<span class="b-chip is-done">${STATE_TXT[m][1]}</span>` : closed.has(c.id) ? '<span class="b-chip is-done">Fulfilled</span>' : `<span class="b-chip">${STATE_TXT[m][0]}</span>`);
    const earlier = (r.history || []).map(h => `${plural(h.ids.length, 'card', 'cards')} · ${STATE_TXT[h.method || 'hold'][1]}${h.tracking ? ' · ' + esc(h.tracking) : ''}${h.location ? ' · ' + esc(h.location) : ''}${h.mailPrice !== undefined ? ' · mailing ' + money(h.mailPrice) : ''}`);
    const line = (c, right, extra, status) => `<li>${C.thumb(c)}<span class="who"><b>${esc(c.name)}</b><span>${esc(c.code)} · ${esc(c.cond)}${extra ? ' · ' + extra : ''}</span></span>${status || ''}<span class="gp">${right}</span></li>`;

    let fields = '';
    if (m === 'hold') {
      const over = overThreeMonths(orderLast);
      fields = orderLast ? `<div class="b-field"><span class="sub">Last purchase</span><span class="age-pill ${over ? 'over' : ''}">${spanText(C.daysSince(orderLast))} ago${over ? ' · over 3 months' : ''}</span></div>` : '';
    } else if (m === 'meetup') {
      fields = `<label class="b-field">Meet-up location<input data-f="location" value="${esc(r.location || '')}" placeholder="e.g. Station A, Saturday 3pm" autocomplete="off"></label>`;
    } else {
      fields = `<label class="b-field">Mailing price (S$)<input data-f="mailPrice" type="number" min="0" step="0.01" value="${esc(r.mailPrice ?? '')}" placeholder="e.g. 2"></label>
        <label class="b-field">Tracking number<input data-f="tracking" value="${esc(r.tracking || '')}" placeholder="Tracking number" autocomplete="off"></label>`;
    }

    host.innerHTML = `
      <div class="b-top">
        <button type="button" class="btn btn-line btn-sm" data-back>\u2190 Buyers</button>
        <span class="b-orders">${orders >= 2 ? 'Repeat buyer' : orders === 1 ? 'New buyer' : 'Claiming'}</span>
      </div>
      <div class="b-stats">
        <div class="b-stat"><span>Spent</span><b data-stat="spent">${money(spent)}</b></div>
        <div class="b-stat"><span>Profit</span><b data-stat="profit">${C.signed(prof)}</b></div>
        <div class="b-stat"><span>Orders</span><b>${orders}</b></div>
        <div class="b-stat"><span>Cards bought</span><b>${sold.length}</b></div>
        <div class="b-stat"><span>Last order</span><b>${last ? C.fdate(last) : '\u2013'}</b></div>
      </div>
      <div class="buyer-cols">
        <div class="buyer-main">
          <section class="box b-sec"><h3>Purchased (${sold.length})</h3>
            ${sold.length ? `<ul class="b-list">${sold.map(c => line(c, priceTag(c), C.fdate(c.soldAt), chipOf(c))).join('')}</ul>` : '<p class="sub">Nothing bought yet.</p>'}</section>
          ${open.length ? `<section class="box b-sec"><h3>Waiting for payment (${open.length})</h3><ul class="b-list">${open.map(c => line(c, money(C.claimValue(c)), 'claimed')).join('')}</ul></section>` : ''}
        </div>
        <section class="box b-sec b-collect-box m-${m}" data-key="${esc(key)}"><h3>Collection</h3>
          ${sold.length ? `
            <div class="b-field"><span class="sub">Collect by</span>
              <div class="b-methods">${METHODS.map(([k, l]) => pillBtn(k, l, k === m, 'pill-sm')).join('')}</div></div>
            ${fields}
            <dl class="ct-total">${totalLines(order, key)}</dl>
            ${earlier.length ? `<div class="b-field"><span class="sub">Earlier orders</span><span class="b-hist">${earlier.join('<br>')}</span></div>` : ''}
            <div class="b-field"><span class="sub">Status</span><span>${done ? (m === 'mail' ? 'Mailed' : m === 'meetup' ? 'Met up' : 'Collected') + ' \u2713' : (m === 'hold' ? 'Cards still on hold' : m === 'mail' ? 'Not mailed yet' : 'Not met up yet')}</span></div>
            <button type="button" class="btn ${done ? 'btn-line' : 'btn-primary'}" data-done>${done ? 'Collected \u00b7 undo' : (m === 'mail' ? 'Mark as mailed' : m === 'meetup' ? 'Mark as met up' : 'Mark as collected')}</button>`
          : '<p class="sub">Nothing to collect yet.</p>'}
        </section>
      </div>`;
  }

  function openBuyer(name) {
    const key = keyOf(name);
    if (!C.cards.some(c => (c.status === 'sold' || c.status === 'claimed') && keyOf(c.buyer) === key)) return;
    curBuyer = name;
    $('#view-buyer').dataset.name = C.cards.find(c => keyOf(c.buyer) === key).buyer;
    C.go('buyer');
  }
  C.openBuyer = openBuyer;

  function open(m) {
    if (m) method = m;
    C.go('collection');
    render();
  }

  // The database sync reads and writes these rows (one per buyer)
  C.syncAdapters.collect = {
    all: () => new Map(Object.entries(info).filter(([, v]) => v && Object.keys(v).length)),
    put(id, o) { info[id] = o; },
    del(id) { delete info[id]; },
    after() { try { localStorage.setItem(KEY, JSON.stringify(info)); } catch (e) { /* ignore */ } render(); },
  };

  function init() {
    $('#collectPills').addEventListener('click', e => {
      const b = e.target.closest('[data-method-tab]');
      if (b) { method = b.dataset.methodTab; render(); }
    });
    $('#sub-sold').addEventListener('click', e => {
      if (!e.target.closest('[data-collection]')) return;
      if (innerWidth <= 760) C.setSub(null);
      open();
    });
    $('#collectDone').addEventListener('click', () => { showDone = !showDone; render(); });

    const list = $('#collectList');
    list.addEventListener('click', e => {
      const row = e.target.closest('.collect-row');
      if (!row) return;
      const key = row.dataset.key;
      const m = e.target.closest('[data-method]');
      if (e.target.closest('[data-more]')) { // only this buyer's box is redrawn, so the page stays where it is
        if (!opened.delete(key)) opened.add(key);
        const b = buyers().find(x => x.key === key);
        if (!b) return;
        const at = [...list.children].indexOf(row);
        row.outerHTML = rowHtml(b);
        list.children[at].querySelector('[data-more]').focus({ preventScroll: true });
      }
      else if (e.target.closest('[data-total-reset]')) resetTotal(row, key);
      else if (m) { info[key] = { ...rec(key), method: m.dataset.method }; write(); render(); toast(`Moved to ${METHODS.find(x => x[0] === m.dataset.method)[1]}`); }
      else if (e.target.closest('[data-done]')) { toggleDone(key); render(); }
    });
    list.addEventListener('input', e => liveTotal(e, e.target.closest('.collect-row')));
    list.addEventListener('change', e => {
      const t = e.target.closest('[data-total]');
      if (t) { const box = t.closest('.collect-row'); return typeTotal(t, box, box.dataset.key); }
      const f = e.target.closest('[data-f]'), row = e.target.closest('.collect-row');
      if (!f || !row) return;
      const key = row.dataset.key;
      info[key] = { ...rec(key), [f.dataset.f]: f.dataset.f === 'mailPrice' ? (f.value === '' ? '' : Math.max(0, parseFloat(f.value) || 0)) : f.value.trim() };
      write(); toast('Saved');
    });
    document.addEventListener('crew:view', render);

    // Buyers tab: click a buyer to see what they bought and how they collect
    const rows = $('#buyerRows');
    const pick = e => { const tr = e.target.closest('tr[data-buyer]'); if (tr) openBuyer(tr.dataset.buyer); };
    rows.addEventListener('click', pick);
    rows.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr[data-buyer]')) pick(e); });
    // The buyer page: Back, switch how they collect, type details, mark collected
    const page = $('#view-buyer');
    page.addEventListener('click', e => {
      if (e.target.closest('[data-back]')) return C.go('buyers');
      const box = e.target.closest('.b-collect-box');
      if (!box) return;
      const key = box.dataset.key;
      if (e.target.closest('[data-total-reset]')) return resetTotal(page, key);
      const mb = e.target.closest('[data-method]');
      if (mb) { info[key] = { ...rec(key), method: mb.dataset.method }; write(); renderBuyerPage(); toast(`Collect by ${METHODS.find(x => x[0] === mb.dataset.method)[1]}`); }
      else if (e.target.closest('[data-done]')) { toggleDone(key); renderBuyerPage(); }
    });
    page.addEventListener('input', e => liveTotal(e, e.target.closest('.b-collect-box')));
    page.addEventListener('change', e => {
      const t = e.target.closest('[data-total]');
      if (t) return typeTotal(t, page, t.closest('.b-collect-box').dataset.key);
      const f = e.target.closest('[data-f]'), box = e.target.closest('.b-collect-box');
      if (!f || !box) return;
      const key = box.dataset.key;
      info[key] = { ...rec(key), [f.dataset.f]: f.dataset.f === 'mailPrice' ? (f.value === '' ? '' : Math.max(0, parseFloat(f.value) || 0)) : f.value.trim() };
      write(); toast('Saved');
    });
  }

  C.openCollection = open;
  C.views.push({
    key: 'collect',
    init, render,
    reset() { info = {}; write(); showDone = false; },
  });
})();
