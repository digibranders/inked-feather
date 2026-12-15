/* Shows the dashboard's tables 25 rows at a time. Drawers and printed documents are left whole. */
(function (root) {
  'use strict';

  const SIZE = 25;

  const range = (wanted, total) => {
    const pages = Math.max(1, Math.ceil(total / SIZE));
    const page = Math.min(Math.max(1, wanted), pages);
    return { from: (page - 1) * SIZE + 1, to: Math.min(page * SIZE, total), pages, page };
  };

  /* Page numbers to offer, with null where some are skipped. At most seven, so the row never jumps. */
  function pageList(page, pages) {
    const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    if (pages <= 7) return span(1, pages);
    if (page <= 4) return [...span(1, 5), null, pages];
    if (page >= pages - 3) return [1, null, ...span(pages - 4, pages)];
    return [1, null, ...span(page - 1, page + 1), null, pages];
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { SIZE, range, pageList }; return; }

  const main = document.getElementById('main');
  /* One entry per table position: which records it holds, and the page being read. */
  const kept = [];

  const rowKey = (row) => row.dataset.open || [...row.cells].find((c) => !c.classList.contains('sr') && c.textContent.trim())?.textContent.trim() || '';

  const button = (label, page, { current = false, disabled = false, name = `Page ${page}` } = {}) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pager-btn';
    el.innerHTML = label;
    el.dataset.page = String(page);
    el.setAttribute('aria-label', name);
    if (current) el.setAttribute('aria-current', 'page');
    el.disabled = disabled;
    return el;
  };

  function show(table, state, nav) {
    const rows = [...table.tBodies[0].rows];
    const { from, to, page, pages } = range(state.page, rows.length);
    state.page = page;
    rows.forEach((row, i) => { row.hidden = i < from - 1 || i >= to; });

    const count = document.createElement('span');
    count.className = 'pager-count num';
    count.textContent = `${from}–${to} of ${rows.length}`;
    const controls = document.createElement('div');
    controls.className = 'pager-pages';
    controls.append(
      button(root.IFIcons.icon('chevron'), page - 1, { disabled: page === 1, name: 'Previous page' }),
      ...pageList(page, pages).map((n) => (n === null ? Object.assign(document.createElement('span'), { className: 'pager-gap', textContent: '…' }) : button(String(n), n, { current: n === page }))),
      button(root.IFIcons.icon('chevron'), page + 1, { disabled: page === pages, name: 'Next page' }),
    );
    controls.firstChild.classList.add('is-previous');
    nav.replaceChildren(count, controls);

    /* "Select all" speaks for the rows on screen. */
    const all = table.querySelector('[data-pick-all]');
    if (all) all.checked = rows.slice(from - 1, to).every((row) => row.querySelector('[data-pick]')?.checked);
  }

  function paginate(table, position) {
    table.dataset.paged = 'true';
    const body = table.tBodies[0];
    if (!body || body.rows.length <= SIZE) return;
    const signature = `${location.hash}|${body.rows.length}|${rowKey(body.rows[0])}|${rowKey(body.rows[body.rows.length - 1])}`;
    /* Ticking a box redraws the same records, so the page is kept; a new filter or tab starts again. */
    if (!kept[position] || kept[position].signature !== signature) kept[position] = { signature, page: 1 };
    const state = kept[position];
    const box = table.closest('.table-wrap') || table;
    const nav = document.createElement('nav');
    nav.className = 'pager';
    nav.setAttribute('aria-label', 'Table pages');
    nav.addEventListener('click', (event) => {
      const target = event.target.closest('button[data-page]');
      if (!target) return;
      state.page = Number(target.dataset.page);
      show(table, state, nav);
      if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' });
    });
    box.after(nav);
    show(table, state, nav);
  }

  const run = () => main.querySelectorAll('table').forEach((table, position) => { if (!table.dataset.paged) paginate(table, position); });
  new MutationObserver(run).observe(main, { childList: true, subtree: true });
  run();
  root.IFPager = { SIZE, range, pageList };
})(typeof window !== 'undefined' ? window : globalThis);
