import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeOf, placeProblems } from '../lib/server/pincodes.ts';

test('a pincode gives its state, and its city where one city covers it', () => {
  assert.deepEqual(placeOf('400001'), { states: ['Maharashtra'], city: 'Mumbai' });
  assert.deepEqual(placeOf('560034'), { states: ['Karnataka'], city: 'Bengaluru' });
  assert.deepEqual(placeOf('201301'), { states: ['Uttar Pradesh'], city: 'Noida' });
  assert.deepEqual(placeOf('413102'), { states: ['Maharashtra'], city: '' }, 'many towns, so nothing is guessed');
  assert.deepEqual(placeOf('605001')?.states, ['Puducherry', 'Tamil Nadu'], 'an area shared by two states offers both');
});

test('pincodes that are not in India, or are not delivery pincodes, are refused', () => {
  for (const pin of ['999999', '900056', '290001', '550001', '660001', '400000', '012345', '40000', 'abcdef', '']) assert.equal(placeOf(pin), null, pin);
});

test('a city in another state is refused, under any of its names', () => {
  assert.match(placeProblems({ pincode: '400001', city: 'Chennai', state: 'Maharashtra' }).city ?? '', /Mumbai/);
  assert.match(placeProblems({ pincode: '600001', city: 'bombay', state: 'Tamil Nadu' }).city ?? '', /Chennai/);
  assert.deepEqual(placeProblems({ pincode: '560034', city: 'Bangalore', state: 'Karnataka' }), {});
  assert.deepEqual(placeProblems({ pincode: '413102', city: 'Baramati', state: 'Maharashtra' }), {});
});

test('a state that does not hold the pincode is refused', () => {
  assert.match(placeProblems({ pincode: '400001', city: 'Mumbai', state: 'Kerala' }).state ?? '', /Maharashtra/);
  assert.ok(placeProblems({ pincode: '999999', city: 'Mumbai', state: 'Maharashtra' }).pincode);
});
