/* Search with live suggestions: a dropdown under the header field, or inside a sheet on phones. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { esc, money, icon, cover } = U;
  const LIMIT = 5;

  function matches(query) {
    const q = query.trim().toLowerCase();
    if (!q) return D.BOOKS.filter((b) => b.year === 2026).slice(0, 4);
    return D.BOOKS.filter((b) => `${b.title} ${b.author} ${b.genre}`.toLowerCase().includes(q));
  }

  /* The field and its list. `id` keeps the two copies (header and sheet) apart. */
  const markup = (id) => `<form class="search-box" role="search" data-search="${id}">
    <label class="sr-only" for="${id}">Search books and authors</label>${icon('search')}
    <input id="${id}" name="q" type="search" placeholder="Search books and authors" autocomplete="off"
      role="combobox" aria-expanded="false" aria-controls="${id}-list" aria-autocomplete="list">
    <div class="suggest" id="${id}-list" role="listbox" hidden></div></form>`;

  function listHtml(id, query) {
    const found = matches(query);
    const heading = query.trim() ? `${found.length} ${found.length === 1 ? 'book' : 'books'}` : 'New this season';
    if (!found.length) return `<p class="suggest-head">No book matches “${esc(query.trim())}”.</p>`;
    const rows = found.slice(0, LIMIT).map((b, i) => `<a class="suggest-row" id="${id}-${i}" role="option" aria-selected="false" href="#/book/${b.id}">
      <span class="suggest-cover">${cover(b)}</span>
      <span class="suggest-text"><strong>${esc(b.title)}</strong><span>${esc(b.author)} · ${esc(b.genre)}</span></span>
      <span class="suggest-price">${money(Math.min(...Object.values(b.prices)))}</span></a>`).join('');
    const all = query.trim() ? `<button type="submit" class="suggest-all">See all results</button>` : '';
    return `<p class="suggest-head">${heading}</p>${rows}${all}`;
  }

  /* onSubmit receives the typed query when no suggestion is highlighted. */
  function attach(form, onSubmit, { persistent = false } = {}) {
    const input = form.elements.q;
    const list = form.querySelector('.suggest');
    let active = -1;

    const rows = () => [...list.querySelectorAll('.suggest-row')];
    const setActive = (index) => {
      const items = rows();
      active = items.length ? (index + items.length) % items.length : -1;
      items.forEach((row, i) => row.setAttribute('aria-selected', String(i === active)));
      if (active >= 0) input.setAttribute('aria-activedescendant', items[active].id);
      else input.removeAttribute('aria-activedescendant');
    };
    const open = () => {
      list.innerHTML = listHtml(input.id, input.value);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      setActive(-1);
    };
    const close = () => {
      if (persistent) return;
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };

    input.addEventListener('focus', open);
    input.addEventListener('input', open);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (list.hidden) open();
        setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'Escape' && !persistent) {
        close();
      } else if (event.key === 'Enter' && active >= 0) {
        event.preventDefault();
        rows()[active].click();
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
      input.blur();
      onSubmit(input.value.trim());
    });
    form.addEventListener('focusout', (event) => {
      if (!form.contains(event.relatedTarget)) close();
    });
    /* Keep focus in the field while a suggestion is being clicked. */
    list.addEventListener('mousedown', (event) => event.preventDefault());
    list.addEventListener('click', (event) => {
      if (event.target.closest('a')) {
        close();
        input.blur();
      }
    });
    if (persistent) open();
  }

  root.IFSearch = { markup, attach };
})(window);
