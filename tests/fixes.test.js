const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');
const A = require('../site/admin/model.js');
const B = require('../site/admin/business.js');

const today = new Date('2026-12-11T18:00:00.000Z');
const warehouses = [{ id: 'del', city: 'Delhi NCR' }, { id: 'bom', city: 'Mumbai' }];
const catalogue = () => [{ id: 'b1', title: 'One', author: 'Meera', prices: { paperback: 400, ebook: 200 }, stock: { paperback: [5, 2] } }];
const line = (format, qty, unit) => ({ bookId: 'b1', format, qty, unit });
const order = (extra) => ({
  id: 'IF-1', status: 'paid', payment: 'UPI', warehouse: 'del', placed: '2026-12-01T10:00:00.000Z',
  lines: [line('paperback', 1, 400)], subtotal: 400, discount: 0, shipping: 49, total: 449, events: [], shipment: null, return: null, ...extra,
});

test('cancelling a paid online order leaves a refund to make', () => {
  const o = A.cancel(order());
  assert.equal(A.amountToRefund(o), 449);
  assert.equal(A.payment(o, today).state, 'refund_due');
  A.refund(o);
  assert.deepEqual([o.status, o.refunded, A.amountToRefund(o)], ['refunded', 449, 0]);
  assert.equal(A.payment(o, today).state, 'refunded');
  assert.equal(A.amountToRefund(A.cancel(order({ payment: 'Cash on delivery' }))), 0);
});

test('a partial refund keeps the e-book money, and cash still with a courier stays owed', () => {
  const both = { status: 'return_received', lines: [line('paperback', 1, 400), line('ebook', 1, 200)], subtotal: 600, discount: 60, shipping: 0, total: 540 };
  const online = A.refund(order(both));
  assert.equal(online.refunded, 360);
  assert.deepEqual([A.payment(online, today).state, A.payment(online, today).amount], ['received', 180]);
  const cash = A.refund(order({ status: 'return_received', payment: 'Cash on delivery', shipment: { courier: 'Delhivery' } }));
  assert.ok(['with_courier', 'overdue'].includes(A.payment(cash, today).state));
});

test('shipping takes the copies out of that warehouse, and refuses when they are not there', () => {
  const books = catalogue();
  const parcel = { courier: 'Delhivery', tracking: 'AB12345678' };
  A.ship(order({ status: 'packed', lines: [line('paperback', 2, 400)] }), parcel, books, warehouses);
  assert.deepEqual(books[0].stock.paperback, [3, 2]);
  const short = order({ status: 'packed', warehouse: 'bom', lines: [line('paperback', 3, 400)] });
  assert.throws(() => A.ship(short, parcel, books, warehouses), /Mumbai/);
  assert.deepEqual([short.status, books[0].stock.paperback], ['packed', [3, 2]]);
});

test('an approved return that is never sent can be closed', () => {
  assert.equal(A.closeReturn(order({ status: 'return_approved' })).status, 'delivered');
  assert.throws(() => A.closeReturn(order()), /approved/);
});

test('royalty and sales are counted on the price paid, after the discount', () => {
  const books = catalogue();
  const orders = [order({ status: 'delivered', lines: [line('paperback', 1, 400)], subtotal: 400, discount: 40 })];
  const s = B.statement({ author: 'Meera', rates: { paperback: 10 }, advance: 0, payouts: [] }, books, orders, 0);
  assert.deepEqual([s.rows[0].value, s.earned], [360, 36]);
  assert.equal(B.salesReport(books, orders, { since: new Date('2026-11-01'), by: 'book' })[0].revenue, 360);
});

test('an e-book kept after a return still counts, a cancelled order never does', () => {
  const books = catalogue();
  const lines = [line('paperback', 1, 400), line('ebook', 1, 200)];
  const returned = order({ status: 'refunded', lines, subtotal: 600 });
  const voided = A.refund(A.cancel(order({ lines, subtotal: 600 })));
  const rows = B.salesReport(books, [returned, voided], { since: new Date('2026-11-01'), by: 'format' });
  assert.deepEqual(rows.map((r) => [r.name, r.copies, r.revenue]), [['ebook', 1, 200]]);
});

test('a trade order keeps its quoted price and takes stock when dispatched', () => {
  const books = catalogue();
  books[0].stock.paperback = [8, 4];
  const input = { shop: 'Corner', city: 'Pune', email: 'a@b.in', discount: 0, lines: [{ bookId: 'b1', format: 'paperback', qty: 10 }] };
  const t = B.newTrade(input, books);
  books[0].prices.paperback = 999;
  assert.equal(B.tradeTotal(t), 4000);
  B.advanceTrade(t, books);
  B.advanceTrade(t, books);
  B.advanceTrade(t, books);
  assert.equal(t.status, 'dispatched');
  assert.equal(books[0].stock.paperback[0] + books[0].stock.paperback[1], 2);
  assert.throws(() => B.cancelTrade(t), /dispatched/);
  const second = B.newTrade(input, books);
  B.advanceTrade(second, books);
  B.advanceTrade(second, books);
  assert.throws(() => B.advanceTrade(second, books), /Only 2 copies/);
  assert.equal(second.status, 'confirmed');
  assert.equal(B.cancelTrade(second).status, 'cancelled');
});

test('sample trade orders carry their prices', () => {
  const business = B.createBusiness(D, []);
  assert.ok(business.trade.every((t) => t.lines.every((l) => l.unit > 0)));
  assert.ok(business.contracts.every((c) => c.authorId));
});

test('a print run is only for an edition the book has, due today or later', () => {
  const run = { bookId: 'b1', format: 'hardcover', qty: 100, printer: 'Press', unitCost: 60, due: '2026-12-20' };
  const context = { books: catalogue(), today: '2026-12-11' };
  assert.throws(() => B.newPrintRun(run, context), /hardcover/);
  assert.throws(() => B.newPrintRun({ ...run, format: 'paperback', due: '2020-01-01' }, context), /past/);
  assert.equal(B.newPrintRun({ ...run, format: 'paperback' }, context).status, 'ordered');
});

test('the sample refunds do not show as cash owed by a courier', () => {
  const { orders } = A.createStore(D);
  const refunded = orders.filter((o) => o.status === 'refunded' && o.payment === 'Cash on delivery');
  assert.ok(refunded.every((o) => !['with_courier', 'overdue'].includes(A.payment(o, D.TODAY).state)));
});

test('copies set aside at checkout are not taken a second time, and go back if the order is cancelled', () => {
  const books = catalogue();
  const placed = order({ status: 'packed', reserved: true, source: 'store', lines: [{ ...line('paperback', 2, 400), warehouseId: 'bom' }] });
  A.ship(placed, { courier: 'Delhivery', tracking: 'AB12345678' }, books, warehouses);
  assert.deepEqual(books[0].stock.paperback, [5, 2], 'already taken when the order was placed');
  const open = order({ status: 'paid', reserved: true, source: 'store', lines: [{ ...line('paperback', 2, 400), warehouseId: 'bom' }] });
  A.cancel(open, books, warehouses);
  assert.deepEqual([books[0].stock.paperback, open.reserved], [[5, 4], false]);
});

/* ---- partial returns and credit notes ---- */
const twoBooks = (extra = {}) => order({
  status: 'return_received', state: 'Karnataka', warehouse: 'del', source: 'store',
  lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1, unit: 400, warehouseId: 'del' }, { bookId: 'attar', format: 'paperback', qty: 1, unit: 300, warehouseId: 'bom' }],
  subtotal: 700, discount: 70, shipping: 0, total: 630, ...extra,
});

test('sending back one of two books refunds that book at the price actually paid for it', () => {
  const o = twoBooks({ return: { reason: 'Damaged', lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1, warehouseId: 'del' }] } });
  assert.equal(A.refundDue(o), 360, '400 less its share (40) of the 70 discount');
  assert.equal(A.isPartialReturn(o), true);
  const all = twoBooks({ return: { reason: 'Damaged', lines: twoBooks().lines } });
  assert.equal(A.refundDue(all), 630, 'everything back means everything refunded');
  assert.equal(A.isPartialReturn(all), false);
});

test('only the books that came back go back on the shelf', () => {
  const books = [{ id: 'salt-road', stock: { paperback: [5, 5] } }, { id: 'attar', stock: { paperback: [5, 5] } }];
  const o = twoBooks({ return: { lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1, warehouseId: 'del' }] } });
  A.restock(books, o, warehouses, A.returnedLines(o));
  assert.deepEqual([books[0].stock.paperback, books[1].stock.paperback], [[6, 5], [5, 5]]);
});

test('a credit note reverses the tax on exactly what was refunded, and matches the refund', () => {
  const o = twoBooks({ status: 'refunded', refunded: 360, return: { lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1, warehouseId: 'del' }] } });
  const note = A.creditNote(D, o);
  assert.match(note.number, /^CN\//);
  assert.match(note.invoiceNumber, /^IF\//);
  assert.deepEqual(note.lines.map((l) => l.title), ['The Salt Road']);
  assert.equal(note.total, 360);
  assert.equal(note.shipping, 0);
  const full = twoBooks({ status: 'refunded', shipping: 49, total: 679, refunded: 679, return: { lines: twoBooks().lines } });
  assert.equal(A.creditNote(D, full).total, 679, 'a full return gives the delivery charge back too');
  assert.throws(() => A.creditNote(D, order()), /refund/);
});

test('both discount-sharing routines agree, so reports and refunds never drift apart', () => {
  const o = twoBooks();
  const fromBusiness = require('../site/admin/business.js').netLines(o).map((l) => l.value);
  const fromModel = A.netLines(o).map((l) => l.value);
  assert.deepEqual(fromModel, fromBusiness);
  assert.equal(fromModel.reduce((a, b) => a + b, 0), 630);
});
