'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');

const find = (query) => D.search(D.BOOKS, query, (b) => `${b.title} ${b.author} ${b.genre}`).map((b) => b.id);

test('a spelling mistake still finds the book', () => {
  for (const query of ['salt raod', 'slat road', 'meera ragavan salt', 'SALT, ROAD']) assert.ok(find(query).includes('salt-road'), query);
  assert.ok(find('monson ledger').includes('monsoon-ledger'));
  assert.ok(find('poertry').includes('monsoon-ledger'));
});

test('a word typed correctly is not padded with near misses', () => {
  assert.deepEqual(find('salt road'), ['salt-road']);
  assert.ok(find('salt').every((id) => /salt/i.test(`${D.bookById(id).title} ${D.bookById(id).author}`)));
});

test('nonsense and short words find nothing wrong', () => {
  assert.deepEqual(find('zzzzqqq'), []);
  assert.deepEqual(find('xq'), []);
  assert.equal(find('').length, D.BOOKS.length);
});

test('recommendations put the same author first, then the same subject, and always fill the row', () => {
  const of = D.bookById('salt-road');
  const picks = D.recommend(of);
  assert.equal(picks.length, 4);
  assert.ok(!picks.includes(of));
  assert.equal(picks[0].author, of.author);
  for (const b of D.BOOKS) assert.equal(D.recommend(b).length, 4, b.id);
});

test('what a reader has looked at tips the choice, and is not offered again', () => {
  const of = D.bookById('salt-road');
  const seen = D.BOOKS.filter((b) => b.genre === 'Travel').map((b) => b.id);
  const picks = D.recommend(of, seen);
  assert.ok(picks.every((b) => !seen.includes(b.id)));
});

test('the last ten books looked at are kept, newest first, once each', () => {
  let seen = [];
  for (const b of D.BOOKS.slice(0, 12)) seen = D.remember(seen, b.id);
  seen = D.remember(seen, D.BOOKS[5].id);
  assert.equal(seen.length, 10);
  assert.equal(seen[0], D.BOOKS[5].id);
  assert.equal(new Set(seen).size, 10);
});

test('two carts become one without doubling what is in both', () => {
  const here = [{ bookId: 'attar', format: 'paperback', qty: 1, selected: false }];
  const saved = [{ bookId: 'attar', format: 'paperback', qty: 2 }, { bookId: 'salt-road', format: 'ebook', qty: 1 }];
  assert.deepEqual(D.mergeCarts(here, saved), [{ bookId: 'attar', format: 'paperback', qty: 2, selected: false }, { bookId: 'salt-road', format: 'ebook', qty: 1 }]);
});
