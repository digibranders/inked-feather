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

test('a book added in the admin starts with no ratings or reviews, not made-up ones', () => {
  const fresh = data.reviewData({ id: 'the-lamp-at-low-tide', title: 'The Lamp at Low Tide', seed: 0, added: true });
  assert.equal(fresh.ratingCount, 0);
  assert.equal(fresh.reviewCount, 0);
  assert.deepEqual(fresh.reviews, []);
  assert.equal(fresh.isDemo, false);
  assert.ok(fresh.distribution.every((row) => row.count === 0));
  /* Books saved before the flag existed were all given seed 0. */
  assert.equal(data.reviewData({ id: 'older-one', title: 'Older one', seed: 0 }).ratingCount, 0);
  assert.ok(data.reviewData(data.bookById('salt-road')).ratingCount > 0);
});

test('newest first puts the latest year first, and a book the publisher just added ahead of the rest of its year', () => {
  const books = [
    { id: 'old', year: 2024 }, { id: 'same-year', year: 2026 }, { id: 'added-early', year: 2026, added: true, addedAt: '2026-12-10T09:00:00Z' },
    { id: 'added-late', year: 2026, added: true, addedAt: '2026-12-17T09:00:00Z' }, { id: 'added-older-save', year: 2026, seed: 0 },
  ];
  assert.deepEqual([...books].sort(data.newestFirst).map((b) => b.id), ['added-late', 'added-early', 'added-older-save', 'same-year', 'old']);
});

test('real ratings of a book take the place of its samples', () => {
  const book = { ...data.bookById('salt-road'), ratings: [1, 0, 0, 0, 3] };
  const real = data.reviewData(book);
  assert.deepEqual([real.average, real.ratingCount, real.isDemo, real.reviews.length], [4, 4, false, 0]);
  assert.deepEqual(real.distribution.map((d) => [d.rating, d.count]), [[5, 3], [4, 0], [3, 0], [2, 0], [1, 1]]);
});

test('an edition can be sold on another website: printed and e-book are chosen separately', () => {
  const b = { id: 'x', prices: { hardcover: 500, paperback: 300, ebook: 100 }, stock: {}, sales: { print: { url: 'https://www.amazon.in/dp/B0TEST', label: '' } } };
  assert.deepEqual(data.outsideSale(b, 'paperback'), { url: 'https://www.amazon.in/dp/B0TEST', label: 'Amazon', shop: 'amazon' });
  assert.deepEqual(data.outsideSale(b, 'hardcover'), data.outsideSale(b, 'paperback'));
  assert.equal(data.outsideSale(b, 'ebook'), null);
  assert.equal(data.outsideSale({ id: 'y', prices: {} }, 'paperback'), null);
});

test('the shop name comes from the publisher, or else from the address, and only web addresses count', () => {
  const at = (url, label) => data.outsideSale({ sales: { ebook: { url, label } } }, 'ebook');
  assert.equal(at('https://www.flipkart.com/p/1', '').label, 'Flipkart');
  assert.equal(at('https://books.example.org/p/1', '').label, 'books.example.org');
  assert.equal(at('https://books.example.org/p/1', ' Kindle Store ').label, 'Kindle Store');
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', '//evil.example', 'amazon.in/dp/1', '', 'https://user:pass@example.org/x']) assert.equal(at(bad, ''), null, bad);
});

test('the shop decides the colours: chosen by the publisher, else read from the address, else our own', () => {
  const at = (url, shop) => data.outsideSale({ sales: { print: { url, shop } } }, 'paperback');
  assert.equal(at('https://www.flipkart.com/p/1').shop, 'flipkart');
  assert.equal(at('https://amzn.in/d/abc').shop, 'amazon');
  assert.deepEqual(at('https://books.example.org/p'), { url: 'https://books.example.org/p', label: 'books.example.org', shop: '' });
  /* A short link hides the shop, so the publisher names it. */
  assert.deepEqual([at('https://bit.ly/x', 'flipkart').shop, at('https://bit.ly/x', 'flipkart').label], ['flipkart', 'Flipkart']);
  assert.equal(at('https://www.amazon.in/dp/1', 'other').shop, '');
  assert.equal(at('https://books.example.org/p', 'nonsense').shop, '');
  assert.deepEqual(data.cleanSales({ print: { url: 'https://bit.ly/x', shop: 'flipkart' }, ebook: { url: 'https://bit.ly/y', shop: '<b>' } }),
    { print: { url: 'https://bit.ly/x', label: '', shop: 'flipkart' }, ebook: { url: 'https://bit.ly/y', label: '' } });
});

test('a first-order offer is used up once the customer has an order that was not cancelled', () => {
  const offer = { code: 'FIRSTPAGE10', firstOrder: true };
  assert.equal(data.offerUsedUp(offer, []), false);
  assert.equal(data.offerUsedUp(offer, [{ status: 'cancelled' }]), false);
  assert.equal(data.offerUsedUp(offer, [{ status: 'cancelled' }, { status: 'delivered' }]), true);
  assert.equal(data.offerUsedUp({ code: 'MONSOON', firstOrder: false }, [{ status: 'delivered' }]), false);
  assert.equal(data.offerUsedUp(offer, null), false);
  assert.equal(data.OFFER.firstOrder, true, 'the standing offer is for a first order');
});
