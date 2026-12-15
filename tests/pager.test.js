const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../site/admin/pager.js');

test('a short run of pages is listed in full', () => {
  assert.deepEqual(P.pageList(1, 2), [1, 2]);
  assert.deepEqual(P.pageList(4, 7), [1, 2, 3, 4, 5, 6, 7]);
});

test('a long run keeps the ends and the neighbours, with gaps between', () => {
  assert.deepEqual(P.pageList(1, 10), [1, 2, 3, 4, 5, null, 10]);
  assert.deepEqual(P.pageList(5, 10), [1, null, 4, 5, 6, null, 10]);
  assert.deepEqual(P.pageList(10, 10), [1, null, 6, 7, 8, 9, 10]);
});

test('the range shown on a page stops at the last record', () => {
  assert.deepEqual(P.range(1, 247), { from: 1, to: 25, pages: 10, page: 1 });
  assert.deepEqual(P.range(10, 247), { from: 226, to: 247, pages: 10, page: 10 });
  assert.deepEqual(P.range(9, 30), { from: 26, to: 30, pages: 2, page: 2 });
});
