const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../site/admin/publish.js');

const memory = (seed = {}) => {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; } };
};
/* A small stand-in for data.js, so hiding can be tested without touching the real catalogue. */
const shop = () => {
  const AUTHORS = [{ id: 'meera', name: 'Meera' }, { id: 'arjun', name: 'Arjun' }];
  const BOOKS = [{ id: 'salt', title: 'Salt', author: 'Meera', prices: { paperback: 1 } }, { id: 'ferry', title: 'Ferry', author: 'Arjun', prices: { paperback: 1 } }];
  return { AUTHORS, BOOKS };
};

test('a saved record is read back, and damaged storage is ignored', () => {
  const store = memory();
  P.save('books', { id: 'salt', title: 'New' }, store);
  assert.equal(P.read(store).books.salt.title, 'New');
  assert.deepEqual(P.read(memory({ 'if-published': '{nonsense' })), { books: {}, authors: {}, pages: {} });
  P.save('pages', { id: 'about', title: 'About', body: 'Hello' }, store);
  assert.equal(P.read(store).pages.about.body, 'Hello');
});

test('only real image data is accepted from storage', () => {
  const store = memory();
  P.save('books', { id: 'a', cover: 'data:image/png;base64,AAAA' }, store);
  P.save('authors', { id: 'b', photo: 'x" onerror="alert(1)' }, store);
  assert.equal(P.read(store).books.a.cover, 'data:image/png;base64,AAAA');
  assert.equal(P.read(store).authors.b.photo, undefined);
});

test('the store lists live records, hides drafts, and can still look a draft up', () => {
  const D = shop();
  const store = memory();
  P.save('books', { id: 'salt', title: 'Salt, revised', author: 'Meera', prices: { paperback: 2 }, status: 'live' }, store);
  P.save('books', { id: 'ferry', title: 'Ferry', author: 'Arjun', prices: { paperback: 1 }, status: 'draft' }, store);
  P.save('books', { id: 'fresh', title: 'Fresh', author: 'Meera', prices: { paperback: 3 }, status: 'live' }, store);
  const list = D.BOOKS;
  P.applyStore(D, store);
  assert.equal(D.BOOKS, list, 'the same array, because other code holds on to it');
  assert.deepEqual(D.BOOKS.map((b) => b.title), ['Salt, revised', 'Fresh']);
  assert.equal(D.bookById('ferry').status, 'draft');
  assert.deepEqual(D.AUTHORS.map((a) => a.id), ['meera'], 'an author with no live book is not listed');
  assert.equal(D.authorByName('Arjun').id, 'arjun');
});

test('the admin keeps drafts in its lists', () => {
  const D = shop();
  const store = memory();
  P.save('books', { id: 'ferry', title: 'Ferry', author: 'Arjun', status: 'draft' }, store);
  P.applyAdmin(D, store);
  assert.equal(D.BOOKS.length, 2);
  assert.equal(D.BOOKS[1].status, 'draft');
});

test('an author cannot be hidden while their books are live, or go live without a photo', () => {
  const books = shop().BOOKS;
  const base = { name: 'Meera', from: 'Bhuj', writes: 'Fiction', status: 'live', photo: 'data:image/png;base64,AA' };
  assert.deepEqual(P.authorErrors(base, [], books), []);
  assert.match(P.authorErrors({ ...base, status: 'draft' }, [], books).join(), /1 live book/);
  assert.match(P.authorErrors({ ...base, name: 'New', photo: '' }, [], books).join(), /photo/);
  assert.match(P.authorErrors({ ...base, name: ' ' }, [], books).join(), /name/);
  assert.match(P.authorErrors({ ...base, id: 'x', name: 'arjun' }, [{ id: 'arjun', name: 'Arjun' }], books).join(), /already/);
});

test('a book cannot go live under a hidden author', () => {
  const authors = [{ name: 'New', status: 'draft' }];
  assert.match(P.liveBlockers({ author: 'New', status: 'live' }, authors).join(), /author/);
  assert.deepEqual(P.liveBlockers({ author: 'New', status: 'draft' }, authors), []);
});
