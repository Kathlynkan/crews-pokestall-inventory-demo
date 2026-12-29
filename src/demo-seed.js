// Fills the demo's own browser storage with made-up stock, sales and costs. Buyers are invented.
(() => {
  // Every visit starts from the same sample, so the walkthrough works the second time round too
  Object.keys(localStorage).filter((key) => key.startsWith('crew-')).forEach((key) => localStorage.removeItem(key));
  // The app's one-off background jobs are marked done, so the demo stays as seeded
  localStorage.setItem('crew-clean-slate-2026-11-20', '1');
  localStorage.setItem('crew-autoprice-v1', '1');
  localStorage.setItem('crew-badges-v2', '1');
  localStorage.setItem('crew-finish-from-notes-v1', '1');
  localStorage.setItem('crew-shop-prices-at-v2', String(Date.now()));

  const ago = (days) => new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA');
  // Real card pictures, loaded from the same card sites the app looks cards up on
  const picture = (code) => {
    const [set, number] = code.split('-');
    return set === 'MEW'
      ? `https://images.pokemontcg.io/sv3pt5/${Number(number)}.png`
      : `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/${set}/${code}_EN.webp`;
  };

  let n = 0;
  // name, code, game, rarity, cost, price, market, added (days ago), extra
  const card = (name, code, game, rarity, cost, price, market, added, extra = {}) => {
    n += 1;
    return {
      id: `demo-card-${String(n).padStart(4, '0')}`, name, code, game, rarity, cond: 'NM', lang: 'en', finish: 'normal',
      cost, price, market, watch: false, status: 'listed', addedAt: ago(added),
      image: picture(code), ...extra
    };
  };
  const sold = (buyer, days, soldPrice) => ({ status: 'sold', buyer, soldAt: ago(days), soldPrice });
  const claimed = (buyer, days) => ({ status: 'claimed', buyer, claimedAt: ago(days) });

  const cards = [
    card('Pikachu', 'MEW-025', 'pk', 'AR', 1.5, 3, 3.4, 20),
    card('Pikachu', 'MEW-025', 'pk', 'AR', 1.5, 3, 3.4, 20),
    card('Charizard ex', 'MEW-199', 'pk', 'SAR', 30, 45, 48, 18),
    card('Gengar', 'MEW-094', 'pk', 'R', 1, 2.5, 2.2, 16),
    card('Eevee', 'MEW-133', 'pk', 'C', 0.2, 1, 0.9, 15),
    card('Snorlax', 'MEW-143', 'pk', 'R', 0.8, 2, 2.1, 12),
    card('Luffy', 'OP05-119', 'op', 'SEC', 22, 38, 41, 14),
    card('Zoro', 'OP01-025', 'op', 'SR', 6, 11, 10, 9),
    card('Nami', 'OP01-016', 'op', 'R', 2, 5, 4.6, 9),
    card('Mewtwo', 'MEW-150', 'pk', 'R', 1.2, 3, 3, 27, sold('Amira T.', 24, 3)),
    card('Charizard ex', 'MEW-199', 'pk', 'SAR', 30, 46, 48, 26, sold('Ben L.', 19, 46)),
    card('Luffy', 'OP05-119', 'op', 'SEC', 22, 40, 41, 22, sold('Wei Jie', 13, 40)),
    card('Gengar', 'MEW-094', 'pk', 'R', 1, 2.5, 2.2, 16, sold('Amira T.', 9, 2.5)),
    card('Zoro', 'OP01-025', 'op', 'SR', 6, 12, 10, 9, sold('Priya N.', 4, 12)),
    card('Pikachu', 'MEW-025', 'pk', 'AR', 1.5, 4, 3.4, 20, sold('Ben L.', 2, 4)),
    card('Snorlax', 'MEW-143', 'pk', 'R', 0.8, 2, 2.1, 12, claimed('Priya N.', 1)),
    card('Nami', 'OP01-016', 'op', 'R', 2, 5, 4.6, 9, claimed('Wei Jie', 0))
  ];

  localStorage.setItem('crew-inventory-v3', JSON.stringify(cards));
  localStorage.setItem('crew-materials-v2', JSON.stringify([
    { id: 'demo-mat-1', item: 'Penny sleeves, 500 pack', amount: 6.9, date: ago(23) },
    { id: 'demo-mat-2', item: 'Toploaders, 100 pack', amount: 9.5, date: ago(11) },
    { id: 'demo-mat-3', item: 'Bubble mailers, 50 pack', amount: 7.2, date: ago(5) }
  ]));
  localStorage.setItem('crew-lots-v1', '[]');
})();
