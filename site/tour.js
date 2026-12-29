// The walk through: a small box with one instruction at a time, the same as the card scanner demo,
// and an arrow that points at what to press. It never presses anything itself.
(() => {
  const make = (tag, className, html) => {
    const node = document.createElement(tag);
    node.className = className;
    if (tag === 'button') node.type = 'button';
    if (html) node.innerHTML = html;
    return node;
  };

  // steps: { title, text, point, done }. point lists what the arrow may aim at, best first:
  // the first one on screen wins, so the same step can show the way there and then the thing itself.
  function start(steps) {
    const box = make('section', 'demo-tour',
      '<button type="button" class="demo-tour-close" aria-label="Close the walk through">✕</button><img src="logo-128.webp" alt=""><div aria-live="polite"><h3></h3><p></p></div><div class="demo-tour-row"><span class="demo-tour-count"></span><button type="button" class="demo-tour-back">Back</button><button type="button" class="demo-tour-next"></button></div>');
    box.setAttribute('aria-label', 'Walk through');
    const arrow = make('div', 'demo-arrow', '<svg viewBox="0 0 40 48"><path d="M13 3h14v22h10L20 45 3 25h10z"/></svg>');
    arrow.setAttribute('aria-hidden', 'true');
    const opener = make('button', 'demo-open', '<img src="logo-128.webp" alt="">Tutorial');
    opener.hidden = true;
    document.body.append(box, arrow, opener);
    const part = (name) => box.querySelector(name);

    let step = 0;
    let timer = null;
    let marked = null;
    // A step moves on by itself only if it still needed doing when it was shown, so Back does not bounce forward again
    let waiting = false;
    let doneAt = null;

    const onScreen = (el) => el && el.getClientRects().length > 0;
    const find = (point) => {
      for (const item of point) {
        const el = typeof item === 'function' ? item() : [...document.querySelectorAll(item)].find(onScreen);
        if (onScreen(el)) return el;
      }
      return null;
    };

    // The app's own menu takes room at the side (computer) or along the bottom (phone)
    function fit() {
      const nav = document.querySelector('.rail-nav')?.closest('nav');
      const r = nav?.getBoundingClientRect();
      const bottom = r && getComputedStyle(nav).position === 'fixed' && r.top > innerHeight / 2;
      document.documentElement.style.setProperty('--demo-lift', bottom ? `${innerHeight - r.top}px` : '0px');
      document.documentElement.style.setProperty('--demo-rail', r && !bottom ? `${r.right}px` : '0px');
    }

    function place() {
      const r = marked?.getBoundingClientRect();
      if (!r || !r.width || r.bottom < 0 || r.top > innerHeight) { arrow.hidden = true; return; }
      let point = 'down';
      let x = r.left + r.width / 2;
      let y = r.top - 32;
      // Sideways only for the side menu; along a phone's bottom menu it points down like anything else
      if (marked.closest('.rail-nav') && r.top < innerHeight - 110) { point = 'left'; x = r.right + 32; y = r.top + r.height / 2; }
      else if (r.top < 64) { point = 'up'; y = r.bottom + 32; }
      arrow.dataset.point = point;
      arrow.style.left = `${Math.max(2, Math.min(innerWidth - 42, x - 20))}px`;
      arrow.style.top = `${y - 24}px`;
      arrow.hidden = false;
    }

    function mark() {
      fit();
      const now = steps[step];
      const done = Boolean(now.done?.());
      box.classList.toggle('is-done', done);
      // Once they have done it, give them a moment to see what happened, then on to the next step (never past the last)
      if (waiting && done && step < steps.length - 1) {
        doneAt ??= Date.now();
        if (Date.now() - doneAt >= 900) { show(step + 1); return; }
      } else doneAt = null;
      // Out of the way while one of the app's pop-ups is open, or once the step is done
      const busy = done || document.querySelector('dialog[open]');
      const target = busy || !now.point ? null : find(now.point);
      if (target !== marked) {
        marked?.classList.remove('demo-target');
        marked = target;
        marked?.classList.add('demo-target');
        if (marked) {
          const r = marked.getBoundingClientRect();
          if (r.top < 70 || r.bottom > box.getBoundingClientRect().top - 12) marked.scrollIntoView({ block: 'center' });
        }
      }
      place();
    }

    function show(next) {
      step = next;
      const { title, text, point } = steps[step];
      part('h3').textContent = title;
      part('p').textContent = text;
      part('.demo-tour-count').textContent = `${step + 1}/${steps.length}`;
      part('.demo-tour-back').hidden = step === 0;
      part('.demo-tour-next').textContent = step === 0 ? 'Start the tour' : step === steps.length - 1 ? 'Done' : 'Next';
      box.hidden = false;
      opener.hidden = true;
      document.body.classList.add('demo-touring');
      if (!point) window.scrollTo(0, 0);
      waiting = !steps[step].done?.();
      doneAt = null;
      mark();
      clearInterval(timer);
      timer = setInterval(mark, 150);
    }

    function close() {
      clearInterval(timer);
      marked?.classList.remove('demo-target');
      marked = null;
      box.hidden = true;
      arrow.hidden = true;
      opener.hidden = false;
      document.body.classList.remove('demo-touring');
    }

    let finished = false;
    part('.demo-tour-next').addEventListener('click', () => {
      if (step < steps.length - 1) return show(step + 1);
      finished = true;
      return close();
    });
    part('.demo-tour-back').addEventListener('click', () => show(step - 1));
    part('.demo-tour-close').addEventListener('click', close);
    // Closed part way: carry on from the same step. Finished: load the sample afresh, so every step can be done again
    opener.addEventListener('click', () => {
      if (!finished) return show(step);
      history.replaceState(null, '', '#overview');
      return location.reload();
    });
    addEventListener('scroll', () => { if (!box.hidden) place(); }, { passive: true, capture: true });
    addEventListener('resize', () => { fit(); if (!box.hidden) place(); });
    // After the app's own scripts have drawn the first page
    if (document.readyState === 'complete') show(0);
    else addEventListener('load', () => show(0));
  }

  window.DemoTour = { start };
})();
