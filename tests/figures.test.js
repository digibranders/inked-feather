const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../site/admin/figures.js');

test('the change on last week is a whole percentage, and unknown when there was nothing before', () => {
  assert.equal(F.percentChange(126, 100), 26);
  assert.equal(F.percentChange(74, 100), -26);
  assert.equal(F.percentChange(100, 100), 0);
  assert.equal(F.percentChange(50, 0), null);
});

test('a chart is topped with a round figure that splits into four even steps', () => {
  assert.equal(F.niceCeiling(38), 40);
  assert.equal(F.niceCeiling(97), 100);
  assert.equal(F.niceCeiling(8894), 10000);
  assert.equal(F.niceCeiling(1), 4);
  assert.equal(F.niceCeiling(0), 4);
  assert.equal(F.niceCeiling(530) % 4, 0);
});

test('the smooth line passes through every figure and never rises above the highest of them', () => {
  const points = [[0, 100], [10, 20], [20, 20], [30, 90]];
  const path = F.smoothPath(points);
  assert.ok(path.startsWith('M0 100'));
  points.slice(1).forEach(([x, y]) => assert.ok(path.includes(` ${x} ${y}`), `passes through ${x},${y}`));
  const heights = path.match(/-?\d+(\.\d+)? -?\d+(\.\d+)?/g).map((pair) => Number(pair.split(' ')[1]));
  assert.ok(Math.min(...heights) >= 20 && Math.max(...heights) <= 100);
});

test('a single figure draws no line', () => {
  assert.equal(F.smoothPath([[0, 1]]), '');
});

test('an address in the store is named as people know it', () => {
  const books = { 'salt-road': { id: 'salt-road', title: 'The Salt Road' } };
  const find = (id) => books[id];
  assert.deepEqual(F.describePage('/', find), { name: 'Home page' });
  assert.deepEqual(F.describePage('/books', find), { name: 'All books' });
  assert.deepEqual(F.describePage('/book/salt-road', find), { name: 'The Salt Road', bookId: 'salt-road' });
  assert.deepEqual(F.describePage('/info/shipping', find), { name: 'Shipping' });
  assert.deepEqual(F.describePage('/book/gone', find), { name: '/book/gone' });
});
