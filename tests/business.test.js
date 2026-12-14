const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');
const A = require('../site/admin/model.js');
const B = require('../site/admin/business.js');

const books = [{ id: 'b1', title: 'One', author: 'Meera', prices: { hardcover: 500, paperback: 200, ebook: 100 }, stock: { paperback: [10, 10, 10, 10] } }];
const sale = (status, lines, placed = '2026-12-01T10:00:00.000Z') => ({ status, lines, placed, discount: 0, subtotal: 0 });
const line = (format, qty, unit, bookId = 'b1') => ({ bookId, format, qty, unit });

test('royalty counts delivered copies only, at the rate for each format', () => {
  const orders = [
    sale('delivered', [line('hardcover', 2, 500), line('ebook', 4, 100)]),
    sale('return_received', [line('hardcover', 5, 500)]),
    sale('cancelled', [line('paperback', 9, 200)]),
    sale('shipped', [line('paperback', 2, 200)]),
  ];
  const s = B.statement({ author: 'Meera', rates: { hardcover: 10, paperback: 8, ebook: 25 }, advance: 0, payouts: [] }, books, orders, 10);
  assert.deepEqual(s.rows.map((r) => [r.format, r.copies, r.royalty]), [['hardcover', 2, 100], ['ebook', 4, 100]]);
  assert.equal(s.earned, 200);
  assert.equal(s.tds, 20);
  assert.equal(s.payable, 180);
});

test('an advance is earned back before anything is paid, and nothing is paid twice', () => {
  const orders = [sale('delivered', [line('hardcover', 20, 500)])];
  const contract = { author: 'Meera', rates: { hardcover: 10, paperback: 8, ebook: 25 }, advance: 600, payouts: [] };
  const first = B.statement(contract, books, orders, 0);
  assert.deepEqual([first.earned, first.recouped, first.payable], [1000, 600, 400]);
  assert.throws(() => B.pay(contract, { amount: 401, reference: 'UTR123456' }, first), /₹400/);
  assert.throws(() => B.pay(contract, { amount: 400, reference: '' }, first), /reference/);
  B.pay(contract, { amount: 400, reference: 'utr123456', date: '2026-12-11' }, first);
  assert.equal(B.statement(contract, books, orders, 0).payable, 0);
});

test('royalty rates must be sensible percentages', () => {
  assert.match(B.contractErrors({ rates: { hardcover: 90, paperback: 8, ebook: 25 }, advance: 0 }).join(), /0 to 60/);
  assert.match(B.contractErrors({ rates: { hardcover: 10, paperback: 8, ebook: 25 }, advance: -1 }).join(), /advance/);
  assert.deepEqual(B.contractErrors({ rates: { hardcover: 10, paperback: 8, ebook: 25 }, advance: 0 }), []);
});

test('customers are gathered from their orders', () => {
  const orders = [
    { customer: 'A', pincode: '1', city: 'X', total: 100, status: 'delivered', placed: '2026-12-02' },
    { customer: 'A', pincode: '1', city: 'X', total: 300, status: 'cancelled', placed: '2026-12-05' },
    { customer: 'B', pincode: '2', city: 'Y', total: 900, status: 'return_requested', placed: '2026-12-01' },
  ];
  assert.deepEqual(B.customers(orders).map((c) => [c.name, c.orders, c.spent, c.returns, c.last]), [['B', 1, 900, 1, '2026-12-01'], ['A', 2, 100, 0, '2026-12-05']]);
});

test('the sales report adds up whichever way it is grouped, within the dates', () => {
  const orders = [
    sale('delivered', [line('paperback', 2, 200)], '2026-12-10T10:00:00.000Z'),
    sale('delivered', [line('ebook', 1, 100)], '2026-11-01T10:00:00.000Z'),
  ];
  for (const by of ['book', 'author', 'format']) {
    const rows = B.salesReport(books, orders, { since: new Date('2026-12-01'), by });
    assert.deepEqual(rows.map((r) => [r.copies, r.revenue]), [[2, 400]], by);
  }
});

test('a print run adds exactly the copies ordered, once', () => {
  const stockBooks = [{ id: 'b1', stock: { paperback: [1, 1, 1, 1] } }];
  assert.throws(() => B.newPrintRun({ bookId: 'b1', format: 'ebook', qty: 10 }), /printed/);
  assert.throws(() => B.newPrintRun({ bookId: 'b1', format: 'paperback', qty: 0 }), /copies/);
  const run = B.newPrintRun({ bookId: 'b1', format: 'paperback', qty: 100, printer: 'Press', unitCost: 60, due: '2026-12-20' });
  assert.throws(() => B.receivePrintRun(stockBooks, run, [50, 40, 0, 0]), /100/);
  B.receivePrintRun(stockBooks, run, [50, 50, 0, 0]);
  assert.deepEqual(stockBooks[0].stock.paperback, [51, 51, 1, 1]);
  assert.throws(() => B.receivePrintRun(stockBooks, run, [50, 50, 0, 0]), /already/);
});

test('a trade order has a minimum, a discount and moves one step at a time', () => {
  const input = { shop: 'Corner Books', city: 'Pune', email: 'a@b.in', discount: 35, lines: [{ bookId: 'b1', format: 'paperback', qty: 20 }] };
  assert.throws(() => B.newTrade({ ...input, lines: [{ bookId: 'b1', format: 'paperback', qty: 3 }] }, books), /10 copies/);
  assert.throws(() => B.newTrade({ ...input, discount: 80 }, books), /discount/);
  const trade = B.newTrade(input, books);
  assert.equal(B.tradeTotal(trade, books), 2600);
  assert.deepEqual([B.advanceTrade(trade).status, B.advanceTrade(trade).status, B.advanceTrade(trade).status, B.advanceTrade(trade).status], ['quoted', 'confirmed', 'dispatched', 'paid']);
  assert.throws(() => B.advanceTrade(trade), /finished/);
});

test('declining a manuscript needs a note to the writer', () => {
  const script = { status: 'new' };
  assert.equal(B.decide(script, 'reading').status, 'reading');
  assert.throws(() => B.decide(script, 'declined', ' '), /note/);
  assert.equal(B.decide(script, 'declined', 'Not for our list.').note, 'Not for our list.');
  assert.throws(() => B.decide(script, 'offer'), /closed/);
});

test('settings are checked before they are saved', () => {
  const good = { shippingFee: 49, freeFrom: 499, tds: 10, gstin: '', address: '' };
  assert.deepEqual(B.settingsErrors(good), []);
  assert.match(B.settingsErrors({ ...good, shippingFee: -1 }).join(), /Delivery fee/);
  assert.match(B.settingsErrors({ ...good, gstin: 'ABC' }).join(), /GSTIN/);
  assert.deepEqual(B.settingsErrors({ ...good, gstin: '27ABCDE1234F1Z5' }), []);
});

test('the sample records are repeatable and roles guard the new areas', () => {
  const orders = A.createStore(D).orders;
  assert.deepEqual(B.createBusiness(D, orders), B.createBusiness(D, orders));
  assert.equal(B.createBusiness(D, orders).contracts.length, D.AUTHORS.length);
  assert.ok(A.can('accounts', 'royalties'));
  assert.ok(A.can('operations', 'print'));
  assert.ok(A.can('catalogue', 'submissions'));
  assert.ok(!A.can('operations', 'royalties'));
  assert.ok(!A.can('catalogue', 'settings'));
  assert.ok(A.can('owner', 'settings'));
});
