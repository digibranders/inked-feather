/* Search: one panel for every screen. A wide panel under the header on desktop, a full screen on phones.
   Authors and books appear as you type; Enter or "See all" carries the search to the Books page. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { esc, money, icon, cover } = U;

  const BOOK_LIMIT = 10;
  const GENRES = ['All', ...new Set(D.BOOKS.map((b) => b.genre))];
  const FORMATS = [['all', 'All formats'], ...Object.entries(D.FORMATS).map(([key, f]) => [key, f.label])];
  const filt = { genre: 'All', format: 'all', free: false };
  const isFiltered = () => filt.genre !== 'All' || filt.format !== 'all' || filt.free;

  const lower = (text) => text.trim().toLowerCase();
  const fromPrice = (book) => Math.min(...Object.values(book.prices));

  function findBooks(query) {
    const q = lower(query);
    if (!q && !isFiltered()) return D.BOOKS.filter((b) => b.year === 2026).slice(0, 5);
    return D.BOOKS.filter((b) => (!q || `${b.title} ${b.author} ${b.genre}`.toLowerCase().includes(q))
      && (filt.genre === 'All' || b.genre === filt.genre)
      && (filt.format === 'all' || b.prices[filt.format])
      && (!filt.free || root.IFReader.has(b.id)));
  }

  function findAuthors(query) {
    const q = lower(query);
    if (!q) return D.AUTHORS.slice(0, 6);
    return D.AUTHORS.filter((a) => `${a.name} ${a.writes}`.toLowerCase().includes(q));
  }

  /* Wrap the typed words where they appear, so a result shows why it matched. */
  const mark = (text, query) => {
    const q = query.trim();
    if (!q) return esc(text);
    const at = text.toLowerCase().indexOf(q.toLowerCase());
    if (at < 0) return esc(text);
    return `${esc(text.slice(0, at))}<mark>${esc(text.slice(at, at + q.length))}</mark>${esc(text.slice(at + q.length))}`;
  };

  const chip = (group, value, label, on) => `<button type="button" class="chip" data-chip="${group}" data-value="${value}" aria-pressed="${on}">${esc(label)}</button>`;

  const drop = (group, label, options, current) => `<div class="dropdown" data-finder-drop="${group}">
      <button type="button" class="dropdown-button" aria-expanded="false">${esc(label)}</button>
      <div class="dropdown-menu" hidden>${options.map(([v, text]) => `<button type="button" class="dropdown-option" data-chip="${group}" data-value="${v}" aria-selected="${current === v}">${esc(text)}</button>`).join('')}</div>
    </div>`;

  const filtersHtml = () => {
    const genreLabel = filt.genre === 'All' ? 'All subjects' : filt.genre;
    const formatLabel = FORMATS.find(([v]) => v === filt.format)?.[1] || 'All formats';
    return `<div class="finder-selects" role="group" aria-label="Narrow by subject and format">
        ${drop('genre', genreLabel, GENRES.map((g) => [g, g === 'All' ? 'All subjects' : g]), filt.genre)}
        ${drop('format', formatLabel, FORMATS, filt.format)}
        <button type="button" class="chip chip-free" data-chip="free" data-value="toggle" aria-pressed="${filt.free}">Free to read</button>
      </div>
      <div class="finder-chips" role="group" aria-label="Narrow by subject and format">
        ${GENRES.map((g) => chip('genre', g, g, filt.genre === g)).join('')}
        <span class="finder-gap" aria-hidden="true"></span>
        ${FORMATS.map(([v, label]) => chip('format', v, label, filt.format === v)).join('')}${chip('free', 'toggle', 'Free to read', filt.free)}
      </div>`;
  };

  const authorHtml = (a, query) => `<a class="finder-author" role="option" aria-selected="false" href="#/author/${a.id}">
      <img src="assets/authors/${a.id}.webp" alt="" width="96" height="96"><span>${mark(a.name, query)}</span></a>`;

  const bookHtml = (b, query) => `<a class="finder-item" role="option" aria-selected="false" href="#/book/${b.id}">
      <span class="finder-cover">${cover(b)}</span>
      <span class="finder-text"><strong>${mark(b.title, query)}</strong><span class="finder-by">${U.face(b.author)}${mark(b.author, query)}</span>
        <span class="finder-price">${money(fromPrice(b))}</span></span></a>`;

  function resultsHtml(query) {
    const q = lower(query);
    const active = Boolean(q) || isFiltered();
    const authors = findAuthors(query);
    const books = findBooks(query);
    const authorBlock = authors.length
      ? `<section class="finder-section" aria-label="Authors"><h3>${q ? 'Authors' : 'Our authors'}</h3><div class="finder-authors">${authors.map((a) => authorHtml(a, query)).join('')}</div></section>` : '';
    const bookBlock = books.length
      ? `<section class="finder-section" aria-label="Books"><h3>${active ? `${books.length} ${books.length === 1 ? 'book' : 'books'}` : 'New this season'}</h3>
          <div class="finder-books">${books.slice(0, BOOK_LIMIT).map((b) => bookHtml(b, query)).join('')}</div></section>`
      : `<p class="finder-none">No book matches “${esc(query.trim())}”. Try a title, an author or a subject.</p>`;
    const all = active && books.length ? `<button type="submit" class="btn btn-solid finder-all">See all ${books.length} ${books.length === 1 ? 'result' : 'results'}</button>` : '';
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
    const setActive = (index) => {
      const all = items();
      active = all.length ? (index + all.length) % all.length : -1;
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
    const open = () => {
      if (dialog.open) return;
      dialog.showModal();
      render();
      input.focus();
      input.select();
    };
    const close = () => dialog.open && dialog.close();

    input.addEventListener('input', render);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'Enter' && active >= 0) {
        event.preventDefault();
        items()[active].click();
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close();
      onSubmit(input.value.trim(), { ...filt });
    });
    list.addEventListener('click', (event) => {
      const dropBtn = event.target.closest('[data-finder-drop] .dropdown-button');
      if (dropBtn) {
        const box = dropBtn.closest('.dropdown');
        const menu = box.querySelector('.dropdown-menu');
        const openNext = menu.hidden;
        list.querySelectorAll('[data-finder-drop]').forEach((d) => {
          d.querySelector('.dropdown-menu').hidden = true;
          d.querySelector('.dropdown-button').setAttribute('aria-expanded', 'false');
        });
        menu.hidden = !openNext;
        dropBtn.setAttribute('aria-expanded', String(openNext));
        return;
      }
      const picked = event.target.closest('[data-chip]');
      if (picked) {
        const { chip: group, value } = picked.dataset;
        if (group === 'free') filt.free = !filt.free;
        else filt[group] = value;
        render();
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
    dialog.addEventListener('close', () => input.blur());
    document.addEventListener('keydown', (event) => {
      const typing = /^(input|textarea|select)$/i.test(event.target.tagName) || event.target.isContentEditable;
      if ((event.key === '/' && !typing && !document.querySelector('dialog[open]')) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        open();
      }
    });
    return { open, close };
  }

  /* The header shows a field-shaped button that opens the panel. */
  const triggerHtml = () => `<button type="button" class="search-trigger" data-action="open-search"><img class="search-brand" src="assets/logo-feather.webp" alt="" width="22" height="22">${icon('search')}<span class="search-label">Search books and authors</span><span class="search-label-product">Search in Inked Feather</span><kbd aria-hidden="true">/</kbd></button>`;

  root.IFSearch = { init, triggerHtml };
})(window);
