/* Set names used for the card popup. The inventory itself starts empty. */

const SETS = {
  // game: op = One Piece, pk = Pokémon (trends are sample figures)
  OP01: { name: 'Romance Dawn',               game: 'op', tone: 'cream',    trend: 1.8 },
  OP05: { name: 'Awakening of the New Era',   game: 'op', tone: 'lavender', trend: 4.2 },
  OP06: { name: 'Wings of the Captain',       game: 'op', tone: 'blue',     trend: -0.9 },
  OP09: { name: 'Emperors in the New World',  game: 'op', tone: 'mint',     trend: 2.6 },
  OBF:  { name: 'Obsidian Flames',            game: 'pk', tone: 'mint',     trend: 3.1 },
  MEW:  { name: '151',                        game: 'pk', tone: 'cream',    trend: 2.2 },
  PAR:  { name: 'Paradox Rift',               game: 'pk', tone: 'lavender', trend: -1.4 },
  SVI:  { name: 'Scarlet & Violet',           game: 'pk', tone: 'blue',     trend: 0.6 },
  SSP:  { name: 'Surging Sparks',             game: 'pk', tone: 'mint',     trend: 5.3 },
  PRE:  { name: 'Prismatic Evolutions',       game: 'pk', tone: 'lavender', trend: -2.1 },
};

// The app starts empty: no sample cards.
const SEED = [];

// The app starts empty: no sample materials.
const MATERIALS_SEED = [];

// One-time clean slate (20 Nov 2026): the first time this version opens in a browser, everything entered so far is cleared:
// cards, buyers (they come from the sold and claimed cards), collection choices, bulk stock, materials and the list of imported claims.
// Settings (bill wording, language, layout) and the saved card database are kept. It never runs a second time.
(function () {
  const FLAG = 'crew-clean-slate-2026-11-20';
  try {
    if (localStorage.getItem(FLAG)) return;
    if (localStorage.getItem('crew-sync-v1')) { localStorage.setItem(FLAG, '1'); return; } // already syncing: this data is real, never clear it
    ['crew-inventory-v3', 'crew-inventory-v2', 'crew-materials-v2', 'crew-materials-v1', 'crew-lots-v1', 'crew-claims-imported-v1', 'crew-collect-v1', 'crew-sync-v1']
      .forEach(k => localStorage.removeItem(k));
    localStorage.setItem(FLAG, '1');
  } catch (e) { /* storage not available */ }
})();

