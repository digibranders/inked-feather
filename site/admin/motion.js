/* How the dashboard moves: a page's blocks arrive one after another, figures count up, and the
   highlight in the second sidebar slides to the view chosen. Nothing moves for someone who has asked
   for less motion. */
(function (root) {
  'use strict';
  const { document } = root;
  const main = document.getElementById('main');
  const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
  const EASE = 'cubic-bezier(.16, 1, .3, 1)';
  const rise = (el, delay, duration, distance) => el.animate(
    [{ opacity: 0, translate: `0 ${distance}px` }, { opacity: 1, translate: '0 0' }],
    { duration, delay, easing: EASE, fill: 'backwards' },
  );
  /* A tab that is not being painted can hold an animation at its first frame. Nothing may stay hidden. */
  const finishBy = (running, ms) => root.setTimeout(() => running.forEach((animation) => animation.finish()), ms);

  function countUp() {
    main.querySelectorAll('[data-count]').forEach((el) => {
      const goal = Number(el.dataset.count);
      const write = (v) => { el.textContent = `${el.dataset.format === 'money' ? '₹' : ''}${Math.round(v).toLocaleString('en-IN')}`; };
      const started = root.performance.now();
      const step = (now) => {
        const done = Math.min((now - started) / 800, 1);
        write(goal * (1 - (1 - done) ** 3));
        if (done < 1 && el.isConnected) root.requestAnimationFrame(step);
      };
      root.requestAnimationFrame(step);
      root.setTimeout(() => write(goal), 900);
    });
  }

  function arrive() {
    const blocks = [...main.querySelectorAll(':scope > .head, .ov-stat, .ov-flow, .panel, .wa-main, .wa-panel, .table-wrap, .strip')];
    const running = [...document.querySelectorAll('#sub:not([hidden]) > *'), ...(blocks.length ? blocks : main.children)]
      .map((el, i) => rise(el, Math.min(i, 10) * 45, 600, 8));
    finishBy(running, 1700);
    countUp();
  }

  /* A page arrives once. Redrawing it, or changing its view, does not replay the motion. */
  let shown = null;
  new root.MutationObserver(() => {
    const page = root.location.hash.split('?')[0];
    if (page === shown || !main.firstElementChild) return;
    shown = page;
    if (!calm.matches) arrive();
  }).observe(main, { childList: true });

  /* The admin redraws the second sidebar and the list at once, so the highlight is carried across by a
     stand-in. Listening on the way down means the old position is read before anything changes. */
  document.addEventListener('click', (event) => {
    if (calm.matches || !event.target.closest('#sub [role="tab"]')) return;
    const bar = document.getElementById('sub');
    const chosen = () => bar.querySelector('[role="tab"][aria-selected="true"]');
    const from = chosen()?.getBoundingClientRect();
    if (!from) return;
    /* The admin's own click handler has run by the time this does. */
    root.setTimeout(() => {
      const item = chosen();
      const to = item?.getBoundingClientRect();
      if (!to || Math.abs(to.top - from.top) < 1) return;
      bar.querySelectorAll('.sub-glide').forEach((old) => old.remove());
      const glide = document.createElement('span');
      glide.className = 'sub-glide';
      glide.style.cssText = `top:${item.offsetTop}px;left:${item.offsetLeft}px;width:${item.offsetWidth}px;height:${item.offsetHeight}px`;
      item.offsetParent.append(glide);
      item.classList.add('is-arriving');
      const slide = glide.animate([{ translate: `0 ${from.top - to.top}px` }, { translate: '0 0' }], { duration: 360, easing: EASE, fill: 'backwards' });
      const running = [slide, ...[...main.children].map((el) => rise(el, 0, 360, 6))];
      const settle = () => { glide.remove(); item.classList.remove('is-arriving'); };
      slide.onfinish = settle;
      finishBy(running, 600);
      root.setTimeout(settle, 650);
    }, 0);
  }, true);
})(window);
