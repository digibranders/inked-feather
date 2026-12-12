'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../site/js/data.js');

const book = (id) => data.bookById(id);

test('routes to the buyer zone warehouse when it has stock', () => {
  const result = data.route(book('salt-road'), 'paperback', '400050');
  assert.equal(result.warehouse.id, 'bom');
  assert.equal(result.days, 3);
});

test('falls back to another warehouse when the zone is out of stock', () => {
  const result = data.route(book('monsoon-ledger'), 'paperback', '400050');
  assert.notEqual(result.warehouse.id, 'bom');
  assert.equal(result.days, 6);
});

test('e-books need no warehouse', () => {
  assert.equal(data.route(book('salt-road'), 'ebook', '560038').digital, true);
});

test('rejects a bad pincode and a missing edition', () => {
  assert.throws(() => data.route(book('salt-road'), 'paperback', '012'), RangeError);
  assert.throws(() => data.route(book('monsoon-ledger'), 'hardcover', '110016'), RangeError);
});

test('charges shipping only on small physical orders', () => {
  assert.equal(data.shippingFor([{ bookId: 'salt-road', format: 'paperback', qty: 1 }]), 49);
  assert.equal(data.shippingFor([{ bookId: 'salt-road', format: 'paperback', qty: 2 }]), 0);
  assert.equal(data.shippingFor([{ bookId: 'salt-road', format: 'ebook', qty: 1 }]), 0);
});

test('the offer code takes ten per cent off, and other codes take nothing', () => {
  const lines = [{ bookId: 'salt-road', format: 'hardcover', qty: 1 }];
  assert.equal(data.discountFor(lines, data.OFFER.code), 70);
  assert.equal(data.discountFor(lines, 'NOPE'), 0);
});

test('every book has an author profile, and every author has a book', () => {
  for (const item of data.BOOKS) assert.ok(data.authorByName(item.author), item.author);
  for (const profile of data.AUTHORS) assert.ok(data.booksBy(profile).length > 0, profile.name);
});

test('every book has clearly marked demo ratings and review copy', () => {
  for (const item of data.BOOKS) {
    const feedback = data.reviewData(item);
    assert.equal(feedback.isDemo, true, item.id);
    assert.ok(feedback.average >= 1 && feedback.average <= 5, item.id);
    assert.ok(feedback.ratingCount > 0, item.id);
    assert.equal(feedback.reviewCount, feedback.reviews.length, item.id);
    assert.equal(feedback.distribution.reduce((sum, row) => sum + row.count, 0), feedback.ratingCount, item.id);
    assert.ok(feedback.reviews.length > 0, item.id);
    assert.match(feedback.reviews[0].text, /Sample review copy/, item.id);
  }
});
