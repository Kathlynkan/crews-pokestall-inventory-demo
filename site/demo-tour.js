// The inventory app's walkthrough
(() => {
  const $ = (selector) => document.querySelector(selector);
  const rail = (view) => `.rail-btn[data-view="${view}"]`;
  const page = () => location.hash.slice(1);

  // What the visitor has pressed, so the step they are on can tell it is done
  const pressed = {};
  const watch = { bar: '#ovLine [data-b]', card: '#view-inventory .gcard', buyer: '#buyerRows tr', bill: '#btnBillAll' };
  document.addEventListener('click', (event) => {
    for (const [name, selector] of Object.entries(watch)) if (event.target.closest(selector)) pressed[name] = true;
  }, true);

  // The newest bar in the chart, aimed at the coloured part rather than the whole column
  const chartBar = () => {
    if (page() && page() !== 'overview') return null;
    const column = [...document.querySelectorAll('#ovLine [data-b]')].pop();
    if (!column) return null;
    const parts = [...column.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().height > 1);
    return parts.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] || column;
  };

  // A short chat export, in the shape Telegram Desktop writes
  function sampleChat() {
    const messages = [];
    const say = (id, from, text, replyTo) => messages.push({
      id, type: 'message', date: new Date(Date.now() - (20 - id) * 600000).toISOString().slice(0, 19), from, text,
      ...(replyTo ? { reply_to_message_id: replyTo } : {})
    });
    const shop = "The Crew's Pokestall";
    say(1, shop, 'Pikachu\nQty: 2\nS$3\n\nComment "mine" to claim');
    say(2, 'Amira T.', 'mine', 1);
    say(3, 'Ben L.', 'mine please', 1);
    say(4, 'Wei Jie', 'mine', 1);
    say(5, shop, 'Charizard ex\nQty: 1\nS$45\n\nComment "mine" to claim');
    say(6, 'Priya N.', 'offer $40', 5);
    say(7, 'Ben L.', 'is it in mint condition?', 5);
    return JSON.stringify({ name: 'Demo channel', type: 'private_supergroup', id: 1000, messages });
  }

  // A visitor has no chat export to choose, so the demo adds a button that hands the app one
  let loadedChat = false;
  const chatButton = document.createElement('button');
  chatButton.type = 'button';
  chatButton.id = 'demoChatBtn';
  chatButton.className = 'btn btn-primary';
  chatButton.textContent = 'Use sample chat';
  chatButton.addEventListener('click', () => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([sampleChat()], 'result.json', { type: 'application/json' }));
    const input = $('#tgFiles');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    loadedChat = true;
  });
  $('#tgDrop .file-btn').after(chatButton);

  const reviewing = () => loadedChat && !$('#claimReview').hidden;
  const imported = () => loadedChat && $('#claimReview').hidden;

  window.DemoTour.start([
    {
      title: 'Welcome',
      text: 'Thank you for your interest in our inventory app. It keeps track of all the stock, sales and costs of our business, selling Pokémon and One Piece cards on Telegram. The data here is made up.'
    },
    {
      title: 'Sales and spending',
      text: 'The Overview shows how the business is doing at a glance. Press a bar in the chart to see what was sold and bought that day.',
      point: [chartBar, rail('overview')],
      done: () => pressed.bar && !$('dialog[open]')
    },
    {
      title: 'Stock',
      text: 'Each card records what we paid, what we ask and what it is worth on the market. Open Stock and press a card.',
      point: ['#view-inventory .gcard', rail('inventory')],
      done: () => pressed.card && !$('dialog[open]')
    },
    {
      title: 'Orders from Telegram',
      text: 'Buyers claim cards by commenting on our posts. The app reads the chat, so no one copies orders by hand. Open Claims and press "Use sample chat".',
      point: ['#demoChatBtn', rail('claims')],
      done: () => loadedChat
    },
    {
      title: 'Offers',
      text: 'The app works out who claimed first and holds any offer for us to decide. Press Accept or Decline.',
      point: ['#claimReview [data-accept]', '#demoChatBtn', rail('claims')],
      done: () => reviewing() && !$('#claimReview [data-accept]') || imported()
    },
    {
      title: 'Nothing gets missed',
      text: 'Replies that are not claims, like Ben\'s question, are flagged for a person to check. Press Dismiss, then Done at the bottom.',
      point: ['#claimReview [data-flagdismiss]', '#reviewImport', '#demoChatBtn', rail('claims')],
      done: imported
    },
    {
      title: 'Collecting payment',
      text: 'The bell shows who still has to pay. Press "Bill buyers" and the app writes out each buyer\'s total.',
      point: ['#btnBillAll', '#btnBell'],
      done: () => pressed.bill && !$('dialog[open]')
    },
    {
      title: 'Customers',
      text: 'Open Buyers and press a name to see what they have bought. That is the end of the tour. Thank you for your time.',
      point: ['#buyerRows tr', rail('buyers')],
      done: () => pressed.buyer && !$('dialog[open]')
    }
  ]);
})();
