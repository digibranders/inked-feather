'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

test.beforeEach(() => api.reset());

test('feedback needs a rating from 1 to 5 and a topic', async () => {
  await rejects(api.feedback.send({ topic: api.feedback.topics[0] }), 'invalid');
  await rejects(api.feedback.send({ rating: 6, topic: api.feedback.topics[0] }), 'invalid');
  await rejects(api.feedback.send({ rating: 4, topic: 'Nonsense' }), 'invalid');
});

test('the note and email are optional, but an email must be valid and the note short', async () => {
  const saved = await api.feedback.send({ rating: 5, topic: api.feedback.topics[1] });
  assert.match(saved.id, /^FB-/);
  await rejects(api.feedback.send({ rating: 3, topic: api.feedback.topics[0], email: 'not-an-email' }), 'invalid');
  await rejects(api.feedback.send({ rating: 3, topic: api.feedback.topics[0], text: 'x'.repeat(1001) }), 'invalid');
  const full = await api.feedback.send({ rating: 2, topic: api.feedback.topics[2], text: ' Slow delivery ', email: 'a@b.co', page: '#/books' });
  assert.notEqual(full.id, saved.id);
});

test('the reviews of a book with none are an empty list, not a broken average', async () => {
  const D = require('../site/js/data.js');
  D.BOOKS.push({ id: 'brand-new', title: 'Brand New', author: 'A', genre: 'Fiction', pages: 100, year: 2026, seed: 0, added: true, prices: { ebook: 99 }, stock: {} });
  try {
    const none = await api.reviews.list('brand-new');
    assert.deepEqual([none.average, none.ratingCount, none.reviewCount], [0, 0, 0]);
  } finally { D.BOOKS.pop(); }
});

test('someone can ask to be told when a sold-out book is back, with a real email', async () => {
  const D = require('../site/js/data.js');
  const book = D.bookById('salt-road');
  const format = Object.keys(book.stock)[0];
  await rejects(api.stockAlerts.ask({ bookId: book.id, format, email: 'nope' }), 'invalid');
  await rejects(api.stockAlerts.ask({ bookId: book.id, format, email: 'a@b.co' }), 'in_stock');
  const kept = book.stock[format];
  book.stock[format] = kept.map(() => 0);
  try {
    await api.stockAlerts.ask({ bookId: book.id, format, email: 'a@b.co' });
    await api.stockAlerts.ask({ bookId: book.id, format, email: 'a@b.co' });
    assert.equal(api.dev.read().stockAlerts.length, 1);
  } finally { book.stock[format] = kept; }
});
