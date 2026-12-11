/* The free-pages reader: an open book with a 3D leaf turn. Two pages on wide screens, one on phones. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { esc, money, icon } = U;
  const FREE_PAGES = 10;

  const state = { bookId: null, pages: [], at: 0, busy: false };
  const wide = () => root.matchMedia('(min-width: 820px)').matches;
  const still = () => root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const host = () => document.getElementById('reader');

  /* Ten free pages, then a closing page that offers the book. */
  function buildPages(book) {
    const sample = root.IFSamples[book.id];
    const title = `<div class="pg-centre"><h3 class="pg-title">${esc(book.title)}</h3><p class="pg-by">${esc(book.author)}</p><p class="pg-press">Inked Feather Publication</p></div>`;
    const imprint = `<div class="pg-foot"><p>First published ${book.year} by Inked Feather Publication.</p><p>© ${esc(book.author)}. All rights reserved.</p><p>This is a sample edition for a design mockup.</p></div>`;
    const dedication = `<div class="pg-centre"><p class="pg-dedication">${esc(sample.dedication)}</p></div>`;
    const contents = `<h4 class="pg-head">Contents</h4><ol class="pg-contents">${sample.chapters.map((c, i) => `<li><span>${esc(c)}</span><span>${[1, 23, 58, 91][i]}</span></li>`).join('')}</ol>`;
    const text = sample.paragraphs.map((p, i) => (i === 0
      ? `<h4 class="pg-chapter"><small>Chapter one</small>${esc(sample.chapters[0])}</h4><p class="pg-text pg-first">${esc(p)}</p>`
      : `<p class="pg-text">${esc(p)}</p>`));
    const offer = `<div class="pg-centre pg-end"><h3>That was your ${FREE_PAGES} free pages.</h3><p>Keep reading ${esc(book.title)} in the format you like.</p>
      ${Object.entries(book.prices).map(([f, price]) => `<button type="button" class="btn ${f === 'paperback' ? 'btn-solid' : 'btn-line'}" data-action="buy-from-reader" data-book="${book.id}" data-format="${f}">${D.FORMATS[f].label}, ${money(price)}</button>`).join('')}</div>`;
    return [title, imprint, dedication, contents, ...text, offer];
  }

  const page = (index, side) => {
    const html = state.pages[index];
    if (html === undefined) return `<div class="sheet-page ${side} blank"></div>`;
    const number = index < FREE_PAGES ? `<span class="pg-number">${index + 1}</span>` : '';
    return `<div class="sheet-page ${side}">${html}${number}</div>`;
  };

  const step = () => (wide() ? 2 : 1);
  const lastStart = () => (wide() ? Math.floor((state.pages.length - 1) / 2) * 2 : state.pages.length - 1);

  function spread(at) {
    return wide() ? page(at, 'left') + page(at + 1, 'right') : page(at, 'right');
  }

  function label() {
    if (state.at >= FREE_PAGES) return 'End of free pages';
    const to = Math.min(state.at + step(), FREE_PAGES);
    return to - state.at > 1 ? `Pages ${state.at + 1}–${to} of ${FREE_PAGES} free` : `Page ${state.at + 1} of ${FREE_PAGES} free`;
  }

  function chrome() {
    const el = host();
    el.querySelector('.reader-label').textContent = label();
    el.querySelector('.reader-progress span').style.width = `${(Math.min(state.at + step(), FREE_PAGES) / FREE_PAGES) * 100}%`;
    el.querySelector('[data-step="-1"]').disabled = state.at === 0;
    el.querySelector('[data-step="1"]').disabled = state.at >= lastStart();
  }

  /* Turn one leaf. The pages underneath are swapped so the moving leaf reveals the right ones. */
  function turn(direction) {
    const next = state.at + direction * step();
    if (state.busy || next < 0 || next > lastStart()) return;
    const stage = host().querySelector('.pages');
    const from = state.at;
    state.at = next;
    chrome();
    if (still()) {
      stage.innerHTML = spread(next);
      return;
    }
    state.busy = true;
    const forward = direction > 0;
    let under;
    let front;
    let back;
    if (wide()) {
      under = forward ? page(from, 'left') + page(next + 1, 'right') : page(next, 'left') + page(from + 1, 'right');
      front = forward ? page(from + 1, 'right') : page(from, 'left');
      back = forward ? page(next, 'left') : page(next + 1, 'right');
    } else {
      under = page(forward ? next : from, 'right');
      front = page(forward ? from : next, 'right');
      back = '<div class="sheet-page blank"></div>';
    }
    stage.innerHTML = `${under}<div class="flip ${forward ? 'flip-next' : 'flip-prev'}"><div class="flip-face">${front}</div><div class="flip-face flip-back">${back}</div></div>`;
    const leaf = stage.querySelector('.flip');
    const done = () => {
      if (!state.busy) return;
      state.busy = false;
      stage.innerHTML = spread(state.at);
    };
    leaf.addEventListener('animationend', done, { once: true });
    setTimeout(done, 1100);
  }

  function open(bookId) {
    const book = D.bookById(bookId);
    if (!book || !root.IFSamples[bookId]) return;
    Object.assign(state, { bookId, pages: buildPages(book), at: 0, busy: false });
    const el = host();
    el.innerHTML = `<div class="reader-top"><p><strong>${esc(book.title)}</strong><span>${esc(book.author)}</span></p>
        <button type="button" class="icon-btn" data-action="close-reader" aria-label="Close reader">${icon('close')}</button></div>
      <div class="reader-stage"><button type="button" class="turn-btn" data-action="turn" data-step="-1" aria-label="Previous page">${icon('arrow')}</button>
        <div class="open-book"><div class="pages"></div></div>
        <button type="button" class="turn-btn" data-action="turn" data-step="1" aria-label="Next page">${icon('arrow')}</button></div>
      <div class="reader-foot"><div class="reader-progress"><span></span></div><p class="reader-label" aria-live="polite"></p></div>`;
    el.querySelector('.pages').innerHTML = spread(0);
    chrome();
    el.showModal();
  }

  function close() {
    if (host().open) host().close();
    state.busy = false;
  }

  function bind() {
    const el = host();
    el.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') turn(1);
      if (event.key === 'ArrowLeft') turn(-1);
    });
    let startX = null;
    el.addEventListener('pointerdown', (event) => { startX = event.target.closest('.open-book') ? event.clientX : null; });
    el.addEventListener('pointerup', (event) => {
      if (startX === null || event.target.closest('button')) return;
      const moved = event.clientX - startX;
      if (Math.abs(moved) > 40) turn(moved < 0 ? 1 : -1);
      else {
        const box = el.querySelector('.open-book').getBoundingClientRect();
        turn(event.clientX > box.left + box.width / 2 ? 1 : -1);
      }
      startX = null;
    });
    /* A rotated phone or resized window changes how many pages fit. */
    root.matchMedia('(min-width: 820px)').addEventListener('change', () => {
      if (!el.open) return;
      state.at = wide() ? state.at - (state.at % 2) : state.at;
      el.querySelector('.pages').innerHTML = spread(state.at);
      chrome();
    });
  }

  root.IFReader = { open, close, turn, bind, has: (id) => Boolean(root.IFSamples[id]), FREE_PAGES };
})(window);
