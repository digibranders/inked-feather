/* The figures for a range of days, counted with the same code the tests of the page cover. */
'use strict';

const T = require('../site/js/analytics.js');

const LONGEST = 731;
const back = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);

/* Returns null when the dates cannot be read. */
async function buildReport({ store, from, to, group, now = new Date(), extra = [] }) {
  const range = from && to ? T.rangeFor('custom', now, { from, to }) : null;
  if (!range) return null;
  const earliest = back(range.to, LONGEST - 1);
  const first = range.from < earliest ? earliest : range.from;
  const length = Math.round((range.to - first) / 86400000) + 1;
  /* The same number of days before, to show the change. */
  const rows = await store.between(back(first, length), back(range.to, -1));
  return {
    summary: T.summarise(extra.concat(rows), { now, from: first, to: range.to, group }),
    online: await store.online(),
  };
}

module.exports = { buildReport };
