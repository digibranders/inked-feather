const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../site/admin/publish.js');
const Bridge = require('../site/admin/bridge.js');

const memory = (seed = {}) => {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; } };
};
const shop = () => ({
  AUTHORS: [], TODAY: new Date(2026, 11, 11),
  BOOKS: [{ id: 'salt', title: 'Salt', author: 'Meera', prices: { paperback: 400 }, stock: { paperback: [5, 5, 5, 5] } }],
  WAREHOUSES: [{ id: 'del', city: 'Delhi NCR', zones: ['1', '2'], cutoff: '2 pm' }, { id: 'bom', city: 'Mumbai', zones: ['4'], cutoff: '1 pm' }],
  OFFERS: [{ code: 'FIRSTPAGE10', rate: 0.1, active: true }], SHIPPING_FEE: 49, FREE_SHIPPING_FROM: 499,
});

test('stock changes are kept, and applied to the same arrays', () => {
  const D = shop();
  const store = memory();
  const arrays = D.BOOKS[0].stock.paperback;
  D.BOOKS[0].stock.paperback[1] = 2;
  P.saveStock(D, store);
  D.BOOKS[0].stock.paperback[1] = 9;
  P.applyAdmin(D, store);
  assert.equal(D.BOOKS[0].stock.paperback[1], 2);
  assert.equal(D.BOOKS[0].stock.paperback, arrays, 'other code holds on to this array');
});

test('saving stock from the store does not forget books it cannot see', () => {
  const store = memory();
  const admin = shop();
  admin.BOOKS.push({ id: 'draft', title: 'Draft', author: 'Meera', prices: { paperback: 1 }, stock: { paperback: [7, 0, 0, 0] } });
  P.saveStock(admin, store);
  P.saveStock(shop(), store);
  assert.deepEqual(P.read(store).stock.draft.paperback, [7, 0, 0, 0]);
});

test('delivery fee, free-delivery level, pincode zones and cut-offs reach the store', () => {
  const D = shop();
  const store = memory();
  P.save('settings', { id: 'main', shippingFee: 79, freeFrom: 699, zones: { del: ['1', '2', '3'], bom: ['4', '5'] }, cutoff: { bom: '3 pm' } }, store);
  P.applyAdmin(D, store);
  assert.deepEqual([D.SHIPPING_FEE, D.FREE_SHIPPING_FROM], [79, 699]);
  assert.deepEqual(D.WAREHOUSES.map((w) => w.zones.join('')), ['123', '45']);
  assert.deepEqual(D.WAREHOUSES.map((w) => w.cutoff), ['2 pm', '3 pm']);
});

test('an offer made in the admin works at the store until it ends or is switched off', () => {
  const D = shop();
  const store = memory();
  P.save('offers', { id: 'DIWALI20', code: 'DIWALI20', rate: 0.2, active: true, endsOn: '2026-12-31' }, store);
  P.save('offers', { id: 'OLD5', code: 'OLD5', rate: 0.05, active: true, endsOn: '2026-12-01' }, store);
  P.save('offers', { id: 'OFF9', code: 'OFF9', rate: 0.09, active: false }, store);
  P.applyAdmin(D, store);
  const live = (code) => D.OFFERS.find((o) => o.code === code).active;
  assert.deepEqual([live('DIWALI20'), live('OLD5'), live('OFF9'), live('FIRSTPAGE10')], [true, false, false, true]);
});

const storeOrder = (extra = {}) => ({
  id: 'IF-10481', status: 'confirmed', createdAt: '2026-12-12T09:00:00.000Z',
  lines: [{ bookId: 'salt', format: 'paperback', qty: 2, unit: 400, total: 800, warehouseId: 'bom' }, { bookId: 'salt', format: 'ebook', qty: 1, unit: 200, total: 200, warehouseId: null }],
  subtotal: 1000, shipping: 0, discount: 100, total: 900, coupon: 'FIRSTPAGE10',
  contact: { name: 'Asha Rao', email: 'a@b.in', phone: '9876543210' }, address: { line1: '1 Hill Rd', line2: '', city: 'Pune', pincode: '411004' },
  payment: { method: 'COD', status: 'cash_on_delivery' }, events: [{ status: 'confirmed', at: '2026-12-12T09:00:00.000Z' }], reserved: true, ...extra,
});

test('a store order shows up in the admin the way the admin expects', () => {
  const o = Bridge.fromStoreOrder(storeOrder(), []);
  assert.deepEqual([o.id, o.status, o.payment, o.customer, o.city, o.state, o.warehouse, o.source], ['IF-10481', 'paid', 'Cash on delivery', 'Asha Rao', 'Pune', 'Maharashtra', 'bom', 'store']);
  assert.deepEqual(o.lines.map((l) => [l.format, l.qty, l.unit]), [['paperback', 2, 400], ['ebook', 1, 200]]);
  assert.equal(o.total, 900);
});

test('what staff do in the admin is written back for the store to see', () => {
  const db = { orders: [storeOrder()], returns: [] };
  const [o] = Bridge.syncIn([], db);
  o.status = 'shipped';
  o.shipment = { courier: 'Delhivery', tracking: 'DL12345678' };
  assert.equal(Bridge.writeBack(db, [o]), true);
  assert.equal(db.orders[0].status, 'shipped');
  assert.equal(db.orders[0].shipment.tracking, 'DL12345678');
  assert.equal(db.orders[0].events.at(-1).status, 'shipped');
  assert.equal(Bridge.writeBack(db, [o]), false, 'nothing new to write');
  const [again] = Bridge.syncIn([], db);
  assert.deepEqual([again.status, again.shipment.courier], ['shipped', 'Delhivery']);
});

test('a return asked for at the store is decided in the admin and the store sees the result', () => {
  const db = { orders: [storeOrder({ status: 'delivered' })], returns: [{ id: 'RT-20001', orderId: 'IF-10481', bookId: 'salt', format: 'paperback', qty: 2, status: 'requested', reasonLabel: 'It arrived damaged', note: '', events: [{ status: 'requested', at: 'x' }], refund: { amount: 800 } }] };
  const [o] = Bridge.syncIn([], db);
  assert.deepEqual([o.status, o.return.reason], ['return_requested', 'It arrived damaged']);
  o.status = 'return_approved';
  Bridge.writeBack(db, [o]);
  assert.deepEqual([db.returns[0].status, db.orders[0].status], ['approved', 'delivered']);
  o.status = 'return_received';
  Bridge.writeBack(db, [o]);
  o.status = 'refunded';
  o.refunded = 800;
  Bridge.writeBack(db, [o]);
  assert.equal(db.returns[0].status, 'refunded');
  assert.equal(Bridge.syncIn([], db)[0].refunded, 800);
});

test('sample orders are left alone, and store orders come back newest first', () => {
  const sample = { id: 'IF-50001', source: undefined, status: 'delivered' };
  const db = { orders: [storeOrder({ id: 'IF-10482', createdAt: '2026-12-13T09:00:00.000Z' }), storeOrder()], returns: [] };
  const list = [sample];
  Bridge.syncIn(list, db);
  assert.deepEqual(list.map((o) => o.id), ['IF-10482', 'IF-10481', 'IF-50001']);
  Bridge.writeBack(db, list);
  assert.equal(db.orders.length, 2);
});

test('store reviews are moderated from the admin', () => {
  const db = { reviews: [{ id: 'RV-1', bookId: 'salt', rating: 4, title: 'Good', text: 'Liked it', reviewer: 'Asha', createdAt: '2026-12-12T09:00:00.000Z' }] };
  const list = Bridge.reviewsFrom(db, new Date('2026-12-12T12:00:00.000Z'));
  assert.deepEqual([list[0].id, list[0].state, list[0].hoursAgo, list[0].source], ['RV-1', 'approved', 3, 'store']);
  Bridge.moderate(db, 'RV-1', 'hidden');
  assert.equal(db.reviews[0].hidden, true);
  Bridge.moderate(db, 'RV-1', 'approved');
  assert.equal(db.reviews[0].hidden, false);
});

test('store messages become admin inbox items, and replying marks them answered', () => {
  const db = { messages: [{ id: 'MSG-1', name: 'Asha', email: 'a@b.in', topic: 'Delivery', text: 'Where is my order?', createdAt: '2026-12-12T09:00:00.000Z', status: 'new' }] };
  assert.equal(Bridge.messagesFrom(db)[0].status, 'new');
  Bridge.answer(db, 'MSG-1', 'It ships tomorrow.');
  assert.deepEqual([db.messages[0].status, db.messages[0].reply], ['answered', 'It ships tomorrow.']);
  assert.throws(() => Bridge.answer(db, 'MSG-1', ' '), /reply/);
});

const withOffer = () => ({ ...shop(), OFFER: { code: 'FIRSTPAGE10', rate: 0.1, scope: 'your first order' }, DEFAULT_OFFER: { code: 'FIRSTPAGE10', rate: 0.1, scope: 'your first order' } });

test('the offer chosen for the website is the one the store advertises, until it ends or is switched off', () => {
  const D = withOffer();
  const store = memory();
  P.save('offers', { id: 'DIWALI20', code: 'DIWALI20', rate: 0.2, active: true, promote: true, endsOn: '2026-12-31' }, store);
  P.applyAdmin(D, store);
  assert.deepEqual([D.OFFER.code, D.OFFER.rate, D.OFFER.scope], ['DIWALI20', 0.2, 'your order']);
  P.save('offers', { id: 'DIWALI20', code: 'DIWALI20', rate: 0.2, active: false, promote: true }, store);
  P.applyAdmin(D, store);
  assert.deepEqual([D.OFFER.code, D.OFFER.scope], ['FIRSTPAGE10', 'your first order'], 'back to the usual one');
  P.save('offers', { id: 'OLD', code: 'OLD', rate: 0.5, active: true, promote: true, endsOn: '2026-12-01' }, store);
  P.applyAdmin(D, store);
  assert.equal(D.OFFER.code, 'FIRSTPAGE10', 'an ended offer is not advertised');
});

test('customers are told when their order moves on, and the notice is kept in a log', () => {
  const db = { orders: [storeOrder({ status: 'packed' })], returns: [], outbox: [] };
  const [o] = Bridge.syncIn([], db);
  o.status = 'shipped';
  o.shipment = { courier: 'Delhivery', tracking: 'DL12345678' };
  assert.equal(Bridge.notify(db, [o]), 1);
  assert.deepEqual([db.outbox[0].template, db.outbox[0].to, db.outbox[0].phone, db.outbox[0].orderId], ['shipped', 'a@b.in', '9876543210', 'IF-10481']);
  assert.match(db.outbox[0].text, /DL12345678/);
  Bridge.writeBack(db, [o]);
  assert.equal(Bridge.notify(db, [o]), 0, 'told once, not every time the page refreshes');
  o.status = 'refunded';
  o.refunded = 800;
  assert.match((Bridge.notify(db, [o]), db.outbox[0].text), /₹800/);
  assert.equal(db.outbox.length, 2);
});

test('the log keeps only the latest 300 notices', () => {
  const db = { orders: [storeOrder({ status: 'paid' })], returns: [], outbox: Array.from({ length: 300 }, (_, i) => ({ id: i })) };
  const [o] = Bridge.syncIn([], db);
  o.status = 'packed';
  Bridge.notify(db, [o]);
  assert.equal(db.outbox.length, 300);
  assert.equal(db.outbox[0].template, 'packed');
});

test('a customer can be blocked by number or email with a reason, and unblocked', () => {
  const db = { blocked: [] };
  assert.throws(() => Bridge.block(db, { reason: 'No contact details' }), /number or an email/);
  assert.throws(() => Bridge.block(db, { phone: '9876543210', reason: 'x' }), /reason/);
  const entry = Bridge.block(db, { phone: '9876543210', email: 'Asha@Example.com', reason: 'Refused three parcels' });
  assert.deepEqual([entry.phone, entry.email], ['9876543210', 'asha@example.com']);
  assert.equal(Bridge.isBlocked(db, { phone: '9876543210' }), true);
  assert.equal(Bridge.isBlocked(db, { email: 'asha@example.com' }), true);
  assert.equal(Bridge.isBlocked(db, { phone: '9000000000', email: 'other@x.in' }), false);
  assert.throws(() => Bridge.block(db, { phone: '9876543210', reason: 'Again' }), /already blocked/);
  Bridge.unblock(db, entry.id);
  assert.equal(Bridge.isBlocked(db, { phone: '9876543210' }), false);
});

test('search terms are listed by how often they are used, with the ones that found nothing apart', () => {
  const db = { searches: { a: { term: 'a', count: 2, found: 3, last: 'x' }, b: { term: 'b', count: 5, found: 0, last: 'y' }, c: { term: 'c', count: 1, found: 2, last: 'z' } } };
  assert.deepEqual(Bridge.searchTerms(db).map((t) => t.term), ['b', 'a', 'c']);
  assert.deepEqual(Bridge.searchTerms(db, { empty: true }).map((t) => t.term), ['b']);
});

test('a warehouse added in the admin appears at the store, with empty shelves for every book', () => {
  const D = shop();
  D.BOOKS[0].stock.paperback = [5, 5];
  const store = memory();
  P.save('settings', { id: 'main', extraWarehouses: [{ id: 'pnq', city: 'Pune', state: 'Maharashtra', zones: ['7'], cutoff: '2 pm' }] }, store);
  P.applyAdmin(D, store);
  assert.deepEqual(D.WAREHOUSES.map((w) => [w.id, w.zones.join('')]), [['del', '12'], ['bom', '4'], ['pnq', '7']]);
  assert.deepEqual(D.BOOKS[0].stock.paperback, [5, 5, 0]);
  P.applyAdmin(D, store);
  assert.equal(D.WAREHOUSES.length, 3, 'applying again does not add it twice');
  assert.equal(D.BOOKS[0].stock.paperback.length, 3);
});

test('a customer who sends back one of two books shows as a partial return, and the admin moves every return of the order together', () => {
  const two = storeOrder({ status: 'delivered', lines: [{ bookId: 'salt', format: 'paperback', qty: 1, unit: 400, total: 400, warehouseId: 'bom' }, { bookId: 'attar', format: 'paperback', qty: 1, unit: 300, total: 300, warehouseId: 'bom' }], subtotal: 700, discount: 0, total: 700 });
  const ret = (id, bookId) => ({ id, orderId: 'IF-10481', bookId, format: 'paperback', qty: 1, status: 'requested', reasonLabel: 'Damaged', note: '', events: [{ status: 'requested', at: 'x' }] });
  const db = { orders: [two], returns: [ret('RT-2', 'salt')] };
  let [o] = Bridge.syncIn([], db);
  assert.deepEqual([o.return.lines.map((l) => l.bookId), o.partialReturn], [['salt'], true]);
  db.returns.unshift(ret('RT-3', 'attar'));
  [o] = Bridge.syncIn([], db);
  assert.deepEqual([o.return.lines.length, o.partialReturn], [2, false]);
  o.status = 'return_approved';
  Bridge.writeBack(db, [o]);
  assert.deepEqual(db.returns.map((r) => r.status), ['approved', 'approved']);
});
