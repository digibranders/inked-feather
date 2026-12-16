const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../site/admin/publish.js');

const memory = (seed = {}) => {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } };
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
  assert.deepEqual(P.read(memory({ 'if-published': '{nonsense' })), { books: {}, authors: {}, pages: {}, settings: {}, offers: {}, stock: {}, home: {} });
  P.save('pages', { id: 'about', title: 'About', body: 'Hello' }, store);
  assert.equal(P.read(store).pages.about.body, 'Hello');
  P.remove('pages', 'about', store);
  assert.deepEqual(P.read(store).pages, {});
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

test('a preview shows an unsaved draft on the store, with its author, and saves nothing', () => {
  const D = shop();
  D.AUTHORS[1].status = 'draft';
  const store = memory();
  const draft = { id: 'unsaved', title: 'Not yet', author: 'Arjun', prices: { paperback: 5 }, status: 'draft' };
  P.applyStore(D, store, draft);
  assert.deepEqual(D.BOOKS.map((b) => b.id), ['salt', 'ferry', 'unsaved']);
  assert.equal(D.bookById('unsaved').status, 'live');
  assert.ok(D.AUTHORS.some((a) => a.id === 'arjun' && a.status === 'live'));
  assert.deepEqual(P.read(store).books, {}, 'nothing reaches storage');
});

test('a preview is only read from the page it was made for, and bad data is ignored', () => {
  const session = (value) => ({ getItem: () => value });
  const here = (search) => ({ search });
  assert.equal(P.previewRecord(session('{"id":"x","title":"T","prices":{"ebook":9}}'), here('')), null, 'a normal store visit');
  assert.equal(P.previewRecord(session('not json'), here('?preview=1')), null);
  assert.equal(P.previewRecord(session('{"id":"x"}'), here('?preview=1')), null, 'no price, no page');
  assert.equal(P.previewRecord(session('{"id":"x","title":"T","prices":{"ebook":9}}'), here('?preview=1')).id, 'x');
  assert.equal(P.previewRecord(session('{"id":"x","title":"T","prices":{"ebook":9},"cover":"javascript:alert(1)"}'), here('?preview=1')).cover, undefined);
});

test('an e-book file must be an EPUB or PDF that fits in the browser, and is kept for the store', () => {
  const file = (name, type, size) => ({ name, type, size });
  assert.deepEqual(P.ebookErrors(file('book.epub', 'application/epub+zip', 900000)), []);
  assert.deepEqual(P.ebookErrors(file('book.pdf', 'application/pdf', 900000)), []);
  assert.deepEqual(P.ebookErrors(file('book.epub', '', 900000)), [], 'some browsers leave the type blank for epub');
  assert.match(P.ebookErrors(file('book.docx', 'application/msword', 1000)).join(), /EPUB or PDF/);
  assert.match(P.ebookErrors(file('big.pdf', 'application/pdf', 3 * 1024 * 1024)).join(), /2 MB/);
  const store = memory();
  P.saveEbook('salt', { name: 'salt.epub', mime: 'application/epub+zip', size: 10, data: 'data:application/epub+zip;base64,QUJD' }, store);
  assert.equal(P.ebookFile('salt', store).name, 'salt.epub');
  assert.equal(P.ebookFile('ferry', store), null);
  assert.equal(P.ebookFile('salt', memory({ 'if-ebooks': '{"salt":{"name":"x","data":"javascript:alert(1)"}}' })), null, 'only real data is served');
  P.removeEbook('salt', store);
  assert.equal(P.ebookFile('salt', store), null);
});

test('a backup holds only this app\'s saved data, and restoring it puts everything back exactly', () => {
  const store = memory({ 'if-published': '{"books":{}}', 'if-ebooks': '{}', 'other-site': 'secret' });
  const backup = P.makeBackup(store, new Date('2026-12-15T10:00:00Z'));
  assert.deepEqual(Object.keys(backup.data).sort(), ['if-ebooks', 'if-published']);
  const target = memory({ 'if-published': 'old', 'if-mock-db': '{"orders":[]}', 'other-site': 'keep' });
  const summary = P.restoreBackup(target, JSON.stringify(backup));
  assert.equal(target.getItem('if-published'), '{"books":{}}');
  assert.equal(target.getItem('if-mock-db'), null, 'what the backup did not hold is cleared');
  assert.equal(target.getItem('other-site'), 'keep', 'other sites are never touched');
  assert.deepEqual([summary.keys, summary.at], [2, '2026-12-15T10:00:00.000Z']);
});

test('a file that is not a backup, or has been tampered with, is refused before anything changes', () => {
  const target = memory({ 'if-published': 'keep' });
  const good = { app: 'inked-feather', version: 1, at: 'x', data: { 'if-published': '{}' } };
  assert.throws(() => P.restoreBackup(target, 'not json'), /not a backup/);
  assert.throws(() => P.restoreBackup(target, JSON.stringify({ ...good, app: 'other' })), /not a backup/);
  assert.throws(() => P.restoreBackup(target, JSON.stringify({ ...good, data: { evil: '{}' } })), /unexpected/);
  assert.throws(() => P.restoreBackup(target, JSON.stringify({ ...good, data: { 'if-published': '{broken' } })), /damaged/);
  assert.throws(() => P.restoreBackup(target, JSON.stringify({ ...good, data: { 'if-published': 'x'.repeat(5 * 1024 * 1024) } })), /too large/);
  assert.equal(target.getItem('if-published'), 'keep');
});

test('an offer is described in plain words, the same way everywhere', () => {
  assert.deepEqual(P.describeOffer({ kind: 'percent', rate: 0.25 }), { headline: '25% off', scope: 'your order', detail: '25% off' });
  assert.deepEqual(P.describeOffer({ kind: 'amount', amount: 200, minOrder: 999, subject: 'Poetry' }), { headline: '₹200 off', scope: 'Poetry books over ₹999', detail: '₹200 off Poetry books over ₹999' });
  assert.equal(P.describeOffer({ kind: 'delivery', minOrder: 299 }).detail, 'Free delivery on orders over ₹299');
  assert.equal(P.describeOffer({ rate: 0.1 }).headline, '10% off', 'older codes had only a rate');
});

test('saved counts for a warehouse that is no longer listed are left out', () => {
  const D = { WAREHOUSES: [{ id: 'del' }, { id: 'bom' }], BOOKS: [{ id: 'b1', stock: { paperback: [5, 6] } }], AUTHORS: [] };
  const store = memory({ 'if-published': JSON.stringify({ stock: { b1: { paperback: [1, 2, 0], hardcover: [3, 4, 9] } } }) });
  P.applyStore(D, store, null);
  assert.deepEqual(D.BOOKS[0].stock, { paperback: [1, 2], hardcover: [3, 4] });
});
