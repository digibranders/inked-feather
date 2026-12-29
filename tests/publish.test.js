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

test('a cover picture is judged on its shape and size', () => {
  assert.equal(P.coverAdvice(1600, 2400), '');
  assert.equal(P.coverAdvice(1000, 1500), '');
  assert.match(P.coverAdvice(2400, 1600), /cropped/);
  assert.match(P.coverAdvice(1200, 1200), /cropped/);
  assert.match(P.coverAdvice(400, 600), /small/);
  assert.match(P.coverAdvice(400, 900), /cropped/);
});

test('a book takes its spine and stage colours from its cover, and picks readable ink', () => {
  const navy = P.styleFromColour([30, 60, 90]);
  assert.match(navy.spine, /^#[0-9a-f]{6}$/);
  assert.match(navy.stage, /^#[0-9a-f]{6}$/);
  assert.equal(navy.ink, '#f3e7c8');
  const cream = P.styleFromColour([240, 225, 190]);
  assert.equal(cream.ink, '#241c14');
  assert.notEqual(navy.stage, cream.stage);
  /* Anything that is not a colour falls back to the plain navy. */
  assert.equal(P.styleFromColour(null).spine, P.NEW_BOOK_STYLE.spine);
  assert.equal(P.styleFromColour([999, 'x', -4]).spine, P.NEW_BOOK_STYLE.spine);
});

test('a saved spine colour must be a plain hex colour', () => {
  const store = memory({ 'if-published': JSON.stringify({ books: { a: { id: 'a', spine: '#a1b2c3' }, b: { id: 'b', spine: 'red; background:url(x)' } } }) });
  const { books } = P.read(store, null);
  assert.equal(books.a.spine, '#a1b2c3');
  assert.equal('spine' in books.b, false);
});

test('the framing of a cover always fills the frame, and the sliders move it within the picture', () => {
  const covers = (r, W, H) => r.x <= 0 && r.y <= 0 && r.x + r.w >= W && r.y + r.h >= H;
  for (const [iw, ih] of [[1600, 2400], [2400, 1600], [1200, 1200]]) {
    for (const [zoom, panx, pany] of [[100, 0, 0], [180, -100, 100], [250, 100, -100], [100, 100, 100]]) {
      const r = P.frameRect(iw, ih, 800, 1200, zoom, panx, pany);
      assert.ok(covers(r, 800, 1200), `${iw}x${ih} zoom ${zoom} pan ${panx},${pany}`);
    }
  }
  const middle = P.frameRect(2400, 1600, 800, 1200, 100, 0, 0);
  assert.equal(Math.round(middle.x + middle.w / 2), 400);
  const left = P.frameRect(2400, 1600, 800, 1200, 100, -100, 0);
  const right = P.frameRect(2400, 1600, 800, 1200, 100, 100, 0);
  assert.ok(left.x > right.x);
  /* A picture that already has the right shape has nothing to move at zoom 100. */
  assert.deepEqual(P.frameRect(1600, 2400, 800, 1200, 100, 100, 100), { x: 0, y: 0, w: 800, h: 1200 });
  assert.ok(P.frameRect(1600, 2400, 800, 1200, 200, 0, 0).w > 800);
});

test('a book backdrop keeps only a real colour, a real picture and settings within range', () => {
  const picture = 'data:image/jpeg;base64,/9j/4AAQ';
  assert.equal(P.cleanStage(undefined), undefined);
  assert.equal(P.cleanStage({ color: '', image: '', scale: 100, x: 0, y: 0 }), undefined);
  assert.deepEqual(P.cleanStage({ color: '#aabbcc', image: picture, scale: 120, x: 10, y: -5 }), { color: '#aabbcc', image: picture, scale: 120, x: 10, y: -5 });
  assert.deepEqual(P.cleanStage({ color: 'red; x:y', image: 'http://elsewhere/x.png', scale: 900, x: -900, y: 'up' }), { color: '', image: '', scale: 140, x: -60, y: 0 });
  assert.deepEqual(P.cleanStage({ scale: 10 }), { color: '', image: '', scale: 60, x: 0, y: 0 });
});

test('a saved backdrop is cleaned when it is read back, and the colour of a book follows it', () => {
  const stage = { color: '#102030', image: '', scale: 90, x: 0, y: 0 };
  const store = memory({ 'if-published': JSON.stringify({ books: { a: { id: 'a', stage }, b: { id: 'b', stage: { color: 'bad', scale: 100 } } } }) });
  const { books } = P.read(store, null);
  assert.deepEqual(books.a.stage, stage);
  assert.equal('stage' in books.b, false);
  const Covers = { style: () => null, photo: () => null };
  P.applyArtwork({}, Covers, {}, store);
  assert.equal(Covers.style('a').stage, '#102030');
  assert.equal(Covers.layout('a').scale, 90);
  assert.equal(Covers.layout('b'), null);
});

test('zooming out shows the whole picture, centred, with room around it', () => {
  const r = P.frameRect(2400, 1600, 800, 1200, 50, 0, 0);
  assert.deepEqual([r.w, r.h], [900, 600]);
  assert.deepEqual([r.x, r.y], [-50, 300]);
  const small = P.frameRect(2400, 1600, 800, 1200, 66, 100, -100);
  assert.ok(small.w < 1200 && small.h < 1200);
  /* Panning only matters when the picture is bigger than the frame in that direction. */
  assert.equal(P.frameRect(1600, 2400, 800, 1200, 50, 100, 100).x, 200);
});

test('an e-book is described by the file the publisher uploaded, or by both formats until there is one', () => {
  const store = memory();
  assert.deepEqual(P.ebookKinds('a-book', store), ['EPUB', 'PDF']);
  P.saveEbook('a-book', { name: 'a-book.epub', mime: 'application/epub+zip', size: 10, data: 'data:application/epub+zip;base64,UEs=' }, store);
  assert.deepEqual(P.ebookKinds('a-book', store), ['EPUB']);
  P.saveEbook('a-book', { name: 'A Book.PDF', mime: 'application/pdf', size: 10, data: 'data:application/pdf;base64,JVBERg==' }, store);
  assert.deepEqual(P.ebookKinds('a-book', store), ['PDF']);
});

test('a cover or backdrop may be a picture kept on the server, but only at this site\'s own address', () => {
  const books = { a: { id: 'a', cover: '/api/files/cover/tiffin?v=123', stage: { image: '/api/files/backdrop/tiffin?v=9', scale: 90 } },
    b: { id: 'b', cover: 'http://elsewhere.example/x.jpg' }, c: { id: 'c', cover: '/api/files/cover/../x' }, d: { id: 'd', cover: '/api/files/ebook/tiffin' } };
  const saved = P.read(memory({ 'if-published': JSON.stringify({ books }) }), null).books;
  assert.equal(saved.a.cover, '/api/files/cover/tiffin?v=123');
  assert.equal(saved.a.stage.image, '/api/files/backdrop/tiffin?v=9');
  for (const id of ['b', 'c', 'd']) assert.equal('cover' in saved[id], false, id);
});

test('an e-book kept on the server is found by its address, and the size limit depends on where it is kept', () => {
  const store = memory();
  P.saveEbook('a-book', { name: 'a-book.epub', mime: 'application/epub+zip', size: 5000000, url: '/api/files/ebook/a-book?v=5' }, store);
  assert.equal(P.ebookFile('a-book', store).url, '/api/files/ebook/a-book?v=5');
  P.saveEbook('other', { name: 'o.epub', mime: 'application/epub+zip', size: 5, url: 'https://elsewhere.example/o.epub' }, store);
  assert.equal(P.ebookFile('other', store), null);
  assert.deepEqual(P.ebookErrors({ name: 'big.epub', size: 5 * 1024 * 1024 }), ['The file must be under 2 MB in this preview']);
  assert.deepEqual(P.ebookErrors({ name: 'big.epub', size: 5 * 1024 * 1024 }, 50 * 1024 * 1024), []);
  assert.deepEqual(P.ebookErrors({ name: 'big.epub', size: 60 * 1024 * 1024 }, 50 * 1024 * 1024), ['The file must be under 50 MB']);
});

test('the spine takes the most characteristic colour of a cover, not the muddy average', () => {
  const pixels = (...blocks) => Uint8ClampedArray.from(blocks.flatMap(([count, r, g, b]) => Array.from({ length: count }, () => [r, g, b, 255]).flat()));
  const [r, g, b] = P.dominantColour(pixels([60, 200, 40, 30], [30, 90, 85, 80], [10, 245, 240, 230]));
  assert.ok(r > 150 && g < 90 && b < 90, `${r},${g},${b}`);
  /* Blue sky on a brown cover: the blue wins because it is the stronger colour. */
  const sky = P.dominantColour(pixels([40, 70, 130, 200], [60, 90, 70, 50]));
  assert.ok(sky[2] > sky[0], sky.join());
  /* A grey cover has no characteristic colour, so its average is used. */
  const grey = P.dominantColour(pixels([50, 100, 100, 100], [50, 140, 140, 140]));
  assert.deepEqual(grey.map(Math.round), [120, 120, 120]);
  assert.deepEqual(P.dominantColour(new Uint8ClampedArray(0)), null);
});

test('a spine keeps the hue of its cover but is a deep, rich cloth colour', () => {
  const hsv = ([r, g, b]) => {
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
    const h = !d ? 0 : max === r ? (((g - b) / d) % 6) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
    return { h: (h + 360) % 360, s: max ? d / max : 0, v: max / 255 };
  };
  for (const rgb of [[120, 100, 60], [110, 170, 215], [200, 60, 40], [90, 120, 80]]) {
    const before = hsv(rgb);
    const after = hsv(P.clothColour(rgb));
    assert.ok(Math.abs(after.h - before.h) < 4, `hue ${rgb}`);
    assert.ok(after.s >= 0.42 && after.s <= 0.86, `saturation ${rgb} ${after.s}`);
    assert.ok(after.v >= 0.3 && after.v <= 0.64, `value ${rgb} ${after.v}`);
  }
  const grey = P.clothColour([140, 140, 140]);
  assert.ok(Math.max(...grey) - Math.min(...grey) < 3);
  assert.equal(P.clothColour(null), null);
});

test('a saved link to another website is kept only when it is a real web address', () => {
  const store = memory({ 'if-published': JSON.stringify({ books: {
    a: { id: 'a', sales: { print: { url: 'https://www.amazon.in/dp/1', label: 'Amazon' }, ebook: { url: 'javascript:alert(1)' } } },
    b: { id: 'b', sales: { ebook: { url: 'ftp://x.example/1' } } }, c: { id: 'c', sales: 'nonsense' } } }) });
  const { books } = P.read(store, null);
  assert.deepEqual(books.a.sales, { print: { url: 'https://www.amazon.in/dp/1', label: 'Amazon' } });
  assert.equal('sales' in books.b, false);
  assert.equal('sales' in books.c, false);
});
