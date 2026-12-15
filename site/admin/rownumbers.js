/* Gives every table a "Sr. no." column: screens, drawers and printed documents alike.
   Screens redraw by replacing their markup, so new tables are numbered as they appear. */
(function () {
  'use strict';

  const cellWith = (tag, text) => {
    const cell = document.createElement(tag);
    cell.className = 'sr';
    cell.textContent = text;
    return cell;
  };

  /* A tick box stays in the first column, with the number beside it. */
  const insert = (row, cell) => {
    const first = row.cells[0];
    row.insertBefore(cell, first && first.querySelector('input[type=checkbox]') ? row.cells[1] : first || null);
  };

  function number(table) {
    table.dataset.numbered = 'true';
    for (const head of table.tHead ? table.tHead.rows : []) insert(head, cellWith('th', 'Sr. no.'));
    let n = 0;
    for (const body of table.tBodies) {
      for (const row of body.rows) {
        /* A single cell across the table is a message, not a record. */
        if (row.cells.length === 1 && row.cells[0].colSpan > 1) { row.cells[0].colSpan += 1; continue; }
        n += 1;
        insert(row, cellWith('td', String(n)));
      }
    }
  }

  const run = () => document.querySelectorAll('table:not([data-numbered])').forEach(number);
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
})();
