/* Search: one panel for every screen. A wide panel under the header on desktop, a full screen on phones.
   Authors and books appear as you type; Enter or "See all" carries the search to the Books page. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { esc, money, icon, cover } = U;

  const BOOK_LIMIT = 10;
  const TYPING_PAUSE_MS = 130;
  const MOTION = { duration: 320, easing: 'cubic-bezier(.22, 1, .36, 1)' };
  const GENRES = [...new Set(D.BOOKS.map((b) => b.genre))];
  const FORMATS = [['all', 'All formats'], ...Object.entries(D.FORMATS).map(([key, f]) => [key, f.label])];
  const filt = { genres: new Set(), formats: new Set(), authors: new Set(), free: false };
  const isFiltered = () => filt.genres.size || filt.formats.size || filt.authors.size || filt.free;
  const finderChip = (group, value, label, on, glyph = '') => `<button type="button" class="chip finder-filter${glyph ? ' has-icon' : ''}" data-chip="${group}" data-value="${value}" aria-pressed="${on}">${glyph}${esc(label)}</button>`;

  const lower = (text) => text.trim().toLowerCase();
  const fromPrice = (book) => Math.min(...Object.values(book.prices));

  function findBooks(query) {
    const q = lower(query);
    if (!q && !isFiltered()) return D.BOOKS.filter((b) => b.year === 2026).slice(0, 5);
    return D.BOOKS.filter((b) => (!q || `${b.title} ${b.author} ${b.genre}`.toLowerCase().includes(q))
      && (!filt.genres.size || filt.genres.has(b.genre))
      && (!filt.formats.size || [...filt.formats].some((format) => b.prices[format]))
      && (!filt.authors.size || filt.authors.has(b.author))
      && (!filt.free || root.IFReader.has(b.id)));
  }

  function findAuthors(query) {
    const q = lower(query);
    const matches = D.AUTHORS.filter((a) => !q || `${a.name} ${a.writes}`.toLowerCase().includes(q));
    return !q && !filt.authors.size ? matches.slice(0, 6) : matches;
  }

  /* Wrap the typed words where they appear, so a result shows why it matched. */
  const mark = (text, query) => {
    const q = query.trim();
    if (!q) return esc(text);
    const at = text.toLowerCase().indexOf(q.toLowerCase());
    if (at < 0) return esc(text);
    return `${esc(text.slice(0, at))}<mark>${esc(text.slice(at, at + q.length))}</mark>${esc(text.slice(at + q.length))}`;
  };

  const filtersHtml = () => {
    return `<div class="finder-chips" role="group" aria-label="Filter books">
        <div class="finder-filter-row finder-genres" role="group" aria-label="Genre">
          <span class="finder-filter-label">Genre</span>
          <div class="finder-filter-options">
            ${finderChip('genres', 'all', 'All genres', !filt.genres.size, U.genreIcon('All'))}
            ${GENRES.map((genre) => finderChip('genres', genre, genre, filt.genres.has(genre), U.genreIcon(genre))).join('')}
          </div>
        </div>
        <div class="finder-filter-row finder-formats" role="group" aria-label="Format">
          <span class="finder-filter-label">Format</span>
          <div class="finder-filter-options">
            ${FORMATS.map(([format, label]) => finderChip('formats', format, label, format === 'all' ? !filt.formats.size : filt.formats.has(format))).join('')}
            <button type="button" class="finder-free" data-chip="free" data-value="toggle" aria-pressed="${filt.free}"><span class="finder-free-mark" aria-hidden="true"></span>Free to read</button>
          </div>
        </div>
      </div>`;
  };

  const authorHtml = (a, query) => `<button type="button" class="finder-author" data-chip="authors" data-value="${esc(a.name)}" aria-pressed="${filt.authors.has(a.name)}">
      <img src="${a.photo || `assets/authors/${a.id}.webp`}" alt="" width="96" height="96"><span>${mark(a.name, query)}</span>
      ${filt.authors.has(a.name) ? '<span class="finder-author-check" aria-hidden="true">✓</span>' : ''}</button>`;

  const bookHtml = (b, query) => `<a class="finder-item" role="option" aria-selected="false" href="#/book/${b.id}">
      <span class="finder-cover">${cover(b)}</span>
      <span class="finder-text"><strong>${mark(b.title, query)}</strong><span class="finder-by">${U.face(b.author)}${mark(b.author, query)}</span>
        ${U.rating(b)}<span class="finder-price">${money(fromPrice(b))}</span></span></a>`;

  function resultsHtml(query) {
    const q = lower(query);
    const filtered = isFiltered();
    const authors = findAuthors(query);
    const books = findBooks(query);
    const authorBlock = authors.length
      ? `<section class="finder-section" aria-label="Authors"><h3>${q ? 'Authors' : 'Our authors'}</h3><div class="finder-authors">${authors.map((a) => authorHtml(a, query)).join('')}</div></section>` : '';
    if (filtered) {
      const count = books.length;
      const summary = count ? `${count} ${count === 1 ? 'book' : 'books'}` : 'No books match these filters.';
      const all = count ? `<button type="button" class="btn btn-solid finder-all">See all ${count} ${count === 1 ? 'result' : 'results'}</button>` : '';
      return `${filtersHtml()}${authorBlock}<div class="finder-filter-results"><h3 class="finder-filter-count">${summary}</h3>${all}</div>`;
    }

    const active = Boolean(q);
    const bookBlock = books.length
      ? `<section class="finder-section" aria-label="Books"><h3>${active ? `${books.length} ${books.length === 1 ? 'book' : 'books'}` : 'New this season'}</h3>
          <div class="finder-books">${books.slice(0, BOOK_LIMIT).map((b) => bookHtml(b, query)).join('')}</div></section>`
      : `<p class="finder-none">No book matches “${esc(query.trim())}”. Try a title, an author or a subject.</p>`;
    const all = active && books.length ? `<button type="button" class="btn btn-solid finder-all">See all ${books.length} ${books.length === 1 ? 'result' : 'results'}</button>` : '';
    return `${filtersHtml()}${authorBlock}${bookBlock}${all}`;
  }

  const markup = () => `<form class="finder-top" role="search">
      <div class="finder-field">${icon('search')}
        <label class="sr-only" for="finder-q">Search books and authors</label>
        <input id="finder-q" name="q" type="search" placeholder="Search books and authors" autocomplete="off" enterkeyhint="search"
          role="combobox" aria-expanded="true" aria-controls="finder-list" aria-autocomplete="list"></div>
      <button type="button" class="finder-close" data-finder-close aria-label="Close search"><span class="finder-esc">${icon('close')}</span></button>
    </form>
    <div class="finder-body"><div class="finder-inner" id="finder-list" role="listbox" aria-label="Results"></div></div>`;

  function init(onSubmit) {
    const dialog = document.createElement('dialog');
    dialog.className = 'finder';
    dialog.setAttribute('aria-label', 'Search');
    dialog.innerHTML = markup();
    document.body.appendChild(dialog);

    const form = dialog.querySelector('form');
    const input = form.elements.q;
    const list = dialog.querySelector('#finder-list');
    let active = -1;

    const items = () => [...list.querySelectorAll('[role=option]')];
    /* index -1 clears the selection; only the arrow keys wrap around the list. */
    const setActive = (index, wrap = false) => {
      const all = items();
      if (!all.length || index === -1 && !wrap) active = -1;
      else active = (index + all.length) % all.length;
      all.forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
      if (active >= 0) {
        all[active].scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', all[active].id || (all[active].id = `finder-opt-${active}`));
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };
    const render = () => {
      list.innerHTML = resultsHtml(input.value);
      setActive(-1);
    };
    /* Redraw with motion: books and authors that stay slide to their new place, new ones fade up,
       and the panel grows or shrinks instead of jumping. */
    const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
    const cards = () => [...list.querySelectorAll('.finder-item, .finder-author')];
    const cardKey = (el) => el.getAttribute('href') || el.dataset.value;
    let resize = null;
    const update = () => {
      if (calm.matches || !list.animate) {
        render();
        return;
      }
      const before = new Map(cards().map((el) => [cardKey(el), el.getBoundingClientRect()]));
      const fromHeight = dialog.getBoundingClientRect().height;
      const scrolled = list.querySelector('.finder-authors')?.scrollLeft || 0;
      if (resize) resize.cancel();
      render();
      const authors = list.querySelector('.finder-authors');
      if (authors) authors.scrollLeft = scrolled;

      let entering = 0;
      cards().forEach((el) => {
        const old = before.get(cardKey(el));
        if (!old) {
          el.animate([{ opacity: 0, transform: 'translateY(10px) scale(.98)' }, { opacity: 1, transform: 'none' }],
            { ...MOTION, delay: Math.min(entering, 6) * 35, fill: 'backwards' });
          entering += 1;
          return;
        }
        const next = el.getBoundingClientRect();
        const dx = old.left - next.left;
        const dy = old.top - next.top;
        if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], MOTION);
      });
      list.querySelectorAll('.finder-none, .finder-filter-results').forEach((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], MOTION));

      const toHeight = dialog.getBoundingClientRect().height;
      if (Math.abs(toHeight - fromHeight) > 1) resize = dialog.animate([{ height: `${fromHeight}px` }, { height: `${toHeight}px` }], MOTION);
    };

    let pending = 0;
    const cancelPending = () => {
      clearTimeout(pending);
      pending = 0;
    };
    const flush = () => {
      if (!pending) return;
      cancelPending();
      update();
    };
    const open = () => {
      if (dialog.open) return;
      dialog.showModal();
      render();
      /* Always start at the top, whatever was scrolled last time. */
      const body = dialog.querySelector('.finder-body');
      body.scrollTop = 0;
      input.focus({ preventScroll: true });
      input.select();
      requestAnimationFrame(() => { body.scrollTop = 0; });
    };
    const close = () => dialog.open && dialog.close();
    const submitSearch = () => {
      close();
      onSubmit(input.value.trim(), {
        genres: [...filt.genres], formats: [...filt.formats], authors: [...filt.authors], free: filt.free,
      });
    };

    input.addEventListener('input', () => {
      cancelPending();
      pending = setTimeout(flush, TYPING_PAUSE_MS);
    });
    input.addEventListener('keydown', (event) => {
      /* The arrows and Enter act on what was typed, so show those results first. */
      if (['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) flush();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(active + (event.key === 'ArrowDown' ? 1 : -1), true);
      } else if (event.key === 'Enter' && active >= 0) {
        event.preventDefault();
        items()[active].click();
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitSearch();
    });
    list.addEventListener('click', (event) => {
      if (event.target.closest('.finder-all')) {
        submitSearch();
        return;
      }
      const picked = event.target.closest('[data-chip]');
      if (picked) {
        const { chip: group, value } = picked.dataset;
        if (group === 'free') filt.free = !filt.free;
        else if (value === 'all') filt[group].clear();
        else if (filt[group].has(value)) filt[group].delete(value);
        else filt[group].add(value);
        cancelPending();
        update();
        return;
      }
      if (event.target.closest('a')) close();
    });
    dialog.querySelector('[data-finder-close]').addEventListener('click', close);
    /* A click on the dimmed page, outside the panel, closes it. */
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close();
    });
    dialog.addEventListener('mousedown', (event) => {
      if (event.target === dialog) close();
    });
    dialog.addEventListener('close', () => {
      cancelPending();
      input.blur();
    });
    document.addEventListener('keydown', (event) => {
      const typing = /^(input|textarea|select)$/i.test(event.target.tagName) || event.target.isContentEditable;
      if ((event.key === '/' && !typing && !document.querySelector('dialog[open]')) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        open();
      }
    });
    /* The one format picked in the panel, if any: a book opened from here starts on that edition. */
    const pickedFormat = () => (filt.formats.size === 1 ? [...filt.formats][0] : '');
    return { open, close, pickedFormat };
  }

  /* The header shows a field-shaped button that opens the panel. */
  const triggerHtml = () => `<button type="button" class="search-trigger" data-action="open-search"><img class="search-brand" src="assets/logo-feather.webp" alt="" width="22" height="22">${icon('search')}<span class="search-label">Search books and authors</span><span class="search-label-product">Search in Inked Feather</span><kbd aria-hidden="true">/</kbd></button>`;

  /* How many books a typed search finds, ignoring filters. Used to record what readers look for. */
  const countFor = (query) => D.BOOKS.filter((b) => `${b.title} ${b.author} ${b.genre}`.toLowerCase().includes(lower(query))).length;
  root.IFSearch = { init, triggerHtml, countFor };
})(window);
