const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../site/admin/calendar.js');

test('a month is laid out in whole weeks from Sunday, with the neighbouring days filling the ends', () => {
  const december = C.gridDays(2026, 11); // 1 December 2026 is a Tuesday
  assert.deepEqual(december.slice(0, 3), ['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.equal(december.length, 35);
  assert.equal(december.at(-1), '2027-01-02');
  assert.equal(C.gridDays(2026, 1).length, 28); // February 2026 starts on a Sunday and fills four weeks exactly
});

test('the first click starts a range and the second ends it, in either order', () => {
  const started = C.pickDay({ from: '', to: '' }, '2026-12-10');
  assert.deepEqual(started, { from: '2026-12-10', to: '' });
  assert.deepEqual(C.pickDay(started, '2026-12-14'), { from: '2026-12-10', to: '2026-12-14' });
  assert.deepEqual(C.pickDay(started, '2026-12-02'), { from: '2026-12-02', to: '2026-12-10' });
  assert.deepEqual(C.pickDay(started, '2026-12-10'), { from: '2026-12-10', to: '2026-12-10' });
  assert.deepEqual(C.pickDay({ from: '2026-12-01', to: '2026-12-05' }, '2026-12-09'), { from: '2026-12-09', to: '' });
});

test('each day knows whether it is an end of the range, inside it, or out of reach', () => {
  const range = { from: '2026-12-10', to: '2026-12-14', today: '2026-12-16' };
  assert.equal(C.dayState('2026-12-10', range), 'start');
  assert.equal(C.dayState('2026-12-12', range), 'inside');
  assert.equal(C.dayState('2026-12-14', range), 'end');
  assert.equal(C.dayState('2026-12-15', range), '');
  assert.equal(C.dayState('2026-12-17', range), 'off');
  assert.equal(C.dayState('2026-12-10', { from: '2026-12-10', to: '', today: '2026-12-16' }), 'single');
});

test('a typed date is read, and nonsense is refused', () => {
  assert.equal(C.readDate('Dec 9, 2026'), '2026-12-09');
  assert.equal(C.readDate('9 December 2026'), '2026-12-09');
  assert.equal(C.readDate('2026-12-09'), '2026-12-09');
  assert.equal(C.readDate('Feb 30, 2026'), null);
  assert.equal(C.readDate('soon'), null);
  assert.equal(C.showDate('2026-12-09'), 'Dec 9, 2026');
});
