const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');
const A = require('../site/admin/model.js');
const B = require('../site/admin/business.js');
const bookErrorsStub = (book) => A.bookErrors({ pages: 100, year: 2026, hsn: '4901', ...book });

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
  const shelves = [{ ...books[0], stock: { paperback: [10, 10, 10, 10] } }];
  assert.equal(B.tradeTotal(trade), 2600);
  assert.deepEqual([0, 1, 2, 3].map(() => B.advanceTrade(trade, shelves).status), ['quoted', 'confirmed', 'dispatched', 'paid']);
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
  assert.match(B.settingsErrors({ ...good, tds: NaN }).join(), /Tax deducted/);
  assert.match(B.settingsErrors({ ...good, gstin: 'ABC' }).join(), /GSTIN/);
  assert.deepEqual(B.settingsErrors({ ...good, gstin: '27ABCDE1234F1Z5' }), []);
});

test('the sample records are repeatable and roles guard the new areas', () => {
  const orders = A.createStore(D).orders;
  assert.deepEqual(B.createBusiness(D, orders), B.createBusiness(D, orders));
  assert.equal(B.createBusiness(D, orders).contracts.length, D.AUTHORS.length);
  const empty = B.createBusiness({ ...D, BOOKS: [], AUTHORS: [] }, []);
  assert.deepEqual([empty.contracts, empty.printRuns, empty.trade], [[], [], []], 'a new shop with no books opens too');
  assert.ok(A.can('accounts', 'royalties'));
  assert.ok(A.can('operations', 'print'));
  assert.ok(A.can('catalogue', 'submissions'));
  assert.ok(!A.can('operations', 'royalties'));
  assert.ok(!A.can('catalogue', 'settings'));
  assert.ok(A.can('owner', 'settings'));
});

test('delivery fees and the pincode areas each warehouse serves are checked', () => {
  const good = { shippingFee: 49, freeFrom: 499, tds: 10, gstin: '', zones: { del: ['1', '2'], bom: ['4'] } };
  assert.deepEqual(B.settingsErrors(good), []);
  assert.match(B.settingsErrors({ ...good, shippingFee: -5 }).join(), /Delivery fee/);
  assert.match(B.settingsErrors({ ...good, freeFrom: 1.5 }).join(), /Free delivery/);
  assert.match(B.settingsErrors({ ...good, zones: { del: ['1', '2'], bom: ['2'] } }).join(), /first digit 2/);
  assert.match(B.settingsErrors({ ...good, zones: { del: [], bom: ['4'] } }).join(), /at least one/);
  assert.deepEqual(B.parseZones('1, 2 ,3'), ['1', '2', '3']);
  assert.deepEqual(B.parseZones('12'), ['1', '2'], 'digits written together are still digits');
  assert.deepEqual(B.parseZones('0, a, 1, 1'), ['1'], 'only 1 to 9, each once');
});

test('the GST summary groups by HSN and rate, and splits the tax by where the parcel goes', () => {
  const line = (hsn, rate, taxable, tax) => ({ hsn, rate, taxable, tax });
  const bills = [
    { intraState: true, lines: [line('4901', 0, 400, 0), line('998431', 0.05, 190.48, 9.52)] },
    { intraState: false, lines: [line('998431', 0.05, 95.24, 4.76)] },
  ];
  const s = B.gstSummary(bills);
  const ebook = s.rows.find((r) => r.hsn === '998431');
  assert.deepEqual([ebook.taxable, ebook.cgst, ebook.sgst, ebook.igst, ebook.total], [285.72, 4.76, 4.76, 4.76, 300]);
  assert.deepEqual([s.invoices, s.taxable, s.tax], [2, 685.72, 14.28]);
  assert.deepEqual(s.rows.map((r) => r.hsn), ['4901', '998431'], 'in code order');
});

test('the month filter takes whole calendar months and leaves out orders that are not sales', () => {
  const o = (status, placed) => ({ status, placed });
  const orders = [o('delivered', '2026-12-01T00:30:00'), o('cancelled', '2026-12-05T10:00:00'), o('shipped', '2026-11-30T23:00:00'), o('refunded', '2026-12-03T10:00:00'), o('pending_payment', '2026-12-04T10:00:00')];
  assert.deepEqual(B.monthlyInvoices(orders, 2026, 11).map((x) => x.status), ['delivered']);
  assert.deepEqual(B.monthlyInvoices(orders, 2026, 10).map((x) => x.status), ['shipped']);
});

test('the activity history keeps the newest entries and a fixed number of them', () => {
  const log = [];
  for (let i = 0; i < 305; i += 1) B.logActivity(log, { who: 'A', what: `n${i}`, at: new Date(2026, 11, 1, 0, i).toISOString() });
  assert.equal(log.length, 300);
  assert.equal(log[0].what, 'n304', 'newest first');
  assert.throws(() => B.logActivity(log, { who: '', what: 'x' }), /who/);
});

const shelf = [
  { id: 'a', title: 'Alpha', status: 'live' }, { id: 'b', title: 'Beta Book', status: 'live' }, { id: 'c', title: 'Gamma', status: 'draft' },
  { id: 'd', title: 'Delta', status: 'live' }, { id: 'e', title: 'Epsilon', status: 'live' },
];

test('book titles typed one per line are matched to live books, ignoring case and spacing', () => {
  const r = B.matchTitles('  alpha \n\nBETA   book\nGamma\nNothing Here\nAlpha', shelf);
  assert.deepEqual(r.ids, ['a', 'b'], 'drafts are not found, and a title is used once');
  assert.deepEqual(r.unknown, ['Gamma', 'Nothing Here']);
});

test('the home page settings are checked before they go live', () => {
  const ok = { featured: 'a', picks: ['a', 'b'], collections: [{ title: 'Staff picks', ids: ['a', 'b'] }] };
  assert.deepEqual(B.homeErrors(ok, shelf), []);
  assert.match(B.homeErrors({ ...ok, featured: 'c' }, shelf).join(), /live book/);
  assert.match(B.homeErrors({ ...ok, picks: ['a', 'b', 'd', 'e', 'a', 'b', 'd', 'e', 'a'] }, shelf).join(), /up to 8/);
  assert.match(B.homeErrors({ ...ok, collections: [{ title: 'X', ids: ['a', 'b'] }] }, shelf).join(), /name/);
  assert.match(B.homeErrors({ ...ok, collections: [{ title: 'Summer', ids: ['a'] }] }, shelf).join(), /at least 2/);
  assert.match(B.homeErrors({ ...ok, collections: [1, 2, 3, 4].map((n) => ({ title: `Shelf ${n}`, ids: ['a', 'b'] })) }, shelf).join(), /3 collections/);
});

test('CSV is read the way spreadsheets write it, including quotes and commas inside fields', () => {
  const rows = B.parseCsv('title,author,note\r\n"Salt, the Road",Meera,"She said ""hi"""\nPlain,Arjun,\n\n');
  assert.deepEqual(rows, [{ title: 'Salt, the Road', author: 'Meera', note: 'She said "hi"' }, { title: 'Plain', author: 'Arjun', note: '' }]);
  assert.throws(() => B.parseCsv('title,author\n"unclosed,Meera'), /quote/);
  assert.throws(() => B.parseCsv(''), /empty/);
});

test('an import is planned before anything changes: new, changed and rejected rows are told apart', () => {
  const books = [{ id: 'salt', title: 'The Salt Road', author: 'Meera', genre: 'Fiction', pages: 200, year: 2026, isbn: '', hsn: '4901', prices: { paperback: 399 }, status: 'live' }];
  const rows = [
    { title: 'The Salt Road', author: 'Meera', subject: 'Fiction', pages: '210', year: '2026', paperback: '449', hardcover: '', ebook: '', isbn: '', hsn: '4901' },
    { title: 'New Tide', author: 'Meera', subject: 'Fiction', pages: '120', year: '2026', paperback: '299', hardcover: '', ebook: '149', isbn: '', hsn: '4901' },
    { title: 'Orphan', author: 'Nobody', subject: 'Fiction', pages: '120', year: '2026', paperback: '299', hardcover: '', ebook: '', isbn: '', hsn: '4901' },
    { title: 'No Price', author: 'Meera', subject: 'Fiction', pages: '120', year: '2026', paperback: '', hardcover: '', ebook: '', isbn: '', hsn: '4901' },
  ];
  const plan = B.planImport(rows, books, [{ name: 'Meera' }], bookErrorsStub);
  assert.deepEqual([plan.create.length, plan.update.length, plan.rejected.length], [1, 1, 2]);
  assert.equal(plan.update[0].book.prices.paperback, 449);
  assert.equal(plan.create[0].status, 'draft', 'new books wait as drafts until someone makes them live');
  assert.match(plan.rejected.find((r) => r.row.title === 'Orphan').problems.join(), /author/);
  assert.equal(plan.rejected[0].line, 4, 'line numbers count the header');
  assert.match(B.planImport([{ ...rows[1], title: '=HYPERLINK("x")' }], books, [{ name: 'Meera' }], bookErrorsStub).rejected[0].problems.join(), /formula/);
  assert.match(B.booksCsv(books), /^title,author,subject,pages,year,isbn,hsn,hardcover,paperback,ebook,status\n"?The Salt Road"?,Meera,Fiction,200,2026,,4901,,399,,live/);
});

test('a new discount code is checked before it goes live', () => {
  const ok = { code: 'DIWALI20', kind: 'percent', value: 20, minOrder: 0, subject: '' };
  assert.deepEqual(B.offerErrors(ok), []);
  assert.match(B.offerErrors({ ...ok, code: 'x' }).join(), /4 to 16/);
  assert.match(B.offerErrors({ ...ok, value: 95 }).join(), /1 to 90/);
  assert.match(B.offerErrors({ ...ok, kind: 'amount', value: 0 }).join(), /rupees/);
  assert.deepEqual(B.offerErrors({ code: 'SHIPFREE', kind: 'delivery', value: 0, minOrder: 299, subject: '' }), [], 'free delivery needs no amount');
  assert.match(B.offerErrors({ ...ok, minOrder: -5 }).join(), /minimum/i);
  assert.match(B.offerErrors({ ...ok, kind: 'other' }).join(), /kind/i);
});

test('the same person is one customer, whatever name they typed, matched by phone and then email', () => {
  const o = (customer, phone, email, total) => ({ customer, phone, email, pincode: '411004', city: 'Pune', total, status: 'delivered', placed: '2026-12-02' });
  const orders = [o('Asha Rao', '9876543210', 'a@x.in', 100), o('A. Rao', '9876543210', 'b@x.in', 200), o('Asha R', '', 'c@x.in', 50), o('Asha Rao', '', 'c@x.in', 25)];
  const list = B.customers(orders);
  assert.deepEqual(list.map((c) => [c.orders, c.spent]), [[2, 300], [2, 75]]);
  assert.deepEqual([list[0].phone, list[1].email], ['9876543210', 'c@x.in']);
});

test('a new warehouse needs a short code, a place, and pincode areas nobody else serves', () => {
  const have = [{ id: 'del', zones: ['1', '2'] }, { id: 'bom', zones: ['3', '4'] }];
  const ok = { id: 'pnq', city: 'Pune', state: 'Maharashtra', zones: ['7'], cutoff: '2 pm' };
  assert.deepEqual(B.warehouseErrors(ok, have), []);
  assert.match(B.warehouseErrors({ ...ok, id: 'P' }, have).join(), /2 to 4 letters/);
  assert.match(B.warehouseErrors({ ...ok, id: 'del' }, have).join(), /already/);
  assert.match(B.warehouseErrors({ ...ok, city: '' }, have).join(), /city/);
  assert.match(B.warehouseErrors({ ...ok, state: '' }, have).join(), /state/);
  assert.match(B.warehouseErrors({ ...ok, zones: [] }, have).join(), /at least one/);
  assert.match(B.warehouseErrors({ ...ok, zones: ['4'] }, have).join(), /first digit 4/);
  assert.match(B.warehouseErrors({ ...ok, cutoff: 'soon' }, have).join(), /2 pm/);
});

test('after a partial return the books the customer kept still count as sold, and still appear in the GST month', () => {
  const o = { status: 'refunded', placed: '2026-12-02T10:00:00', discount: 0, subtotal: 700, partialReturn: true, return: { lines: [{ bookId: 'a', format: 'paperback' }] },
    lines: [{ bookId: 'a', format: 'paperback', qty: 1, unit: 400 }, { bookId: 'b', format: 'paperback', qty: 1, unit: 300 }, { bookId: 'b', format: 'ebook', qty: 1, unit: 100 }] };
  assert.deepEqual(B.keptLines(o).map((l) => [l.bookId, l.format]), [['b', 'paperback'], ['b', 'ebook']]);
  assert.equal(B.monthlyInvoices([o], 2026, 11).length, 1);
  assert.equal(B.monthlyInvoices([{ ...o, partialReturn: false }], 2026, 11).length, 0, 'a full return is not a sale');
  const sample = { ...o, return: undefined, partialReturn: undefined };
  assert.deepEqual(B.keptLines(sample).map((l) => l.format), ['ebook'], 'older sample orders keep only the e-book');
});
