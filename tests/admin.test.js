const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');
const A = require('../site/admin/model.js');

const order = (status, extra = {}) => ({ status, events: [], payment: 'UPI', total: 500, lines: [], ...extra });

test('sample orders are deterministic and keep the price paid', () => {
  const a = A.createStore(D);
  assert.deepEqual(a.orders, A.createStore(D).orders);
  for (const o of a.orders) {
    const sum = o.lines.reduce((total, line) => total + line.unit * line.qty, 0);
    assert.equal(o.subtotal, sum);
    assert.equal(o.total, sum - o.discount + o.shipping);
    if (o.warehouse && ['shipped', 'delivered'].includes(o.status)) assert.ok(o.shipment.tracking);
    if (o.status === 'return_requested') assert.ok(o.return.reason);
  }
});

test('a parcel cannot be marked shipped without a courier and tracking number', () => {
  const o = order('paid');
  assert.equal(A.advance(o).status, 'packed');
  assert.throws(() => A.advance(o), /courier/);
  assert.throws(() => A.ship(o, { courier: 'Pigeon', tracking: 'AB12345678' }), /courier/);
  assert.throws(() => A.ship(o, { courier: 'Delhivery', tracking: '12' }), /tracking/);
  assert.equal(A.ship(o, { courier: 'Delhivery', tracking: ' ab12345678 ' }).shipment.tracking, 'AB12345678');
  assert.equal(A.advance(o).status, 'delivered');
  assert.throws(() => A.advance(o), /cannot move/);
});

test('only orders that have not shipped can be cancelled', () => {
  assert.equal(A.cancel(order('packed')).status, 'cancelled');
  assert.throws(() => A.cancel(order('shipped')), /cannot be cancelled/);
});

test('a return is approved, received, then refunded once', () => {
  const o = order('return_requested', { return: { reason: 'Damaged' } });
  assert.throws(() => A.refund(o), /not back/);
  A.approveReturn(o);
  assert.equal(A.receiveReturn(o).status, 'return_received');
  assert.equal(A.refund(o).status, 'refunded');
  assert.throws(() => A.refund(o), /not back/);
});

test('rejecting a return needs a reason and closes it as delivered', () => {
  const o = order('return_requested', { return: { reason: 'Changed mind' } });
  assert.throws(() => A.rejectReturn(o, '  '), /reason/);
  assert.equal(A.rejectReturn(o, 'Outside the 7 day window').status, 'delivered');
});

test('an undelivered parcel comes back; unpaid cash on delivery owes no refund', () => {
  const prepaid = order('shipped');
  A.receiveReturn(A.markUndelivered(prepaid));
  assert.equal(A.refundDue(prepaid), 500);
  const cod = order('shipped', { payment: 'Cash on delivery' });
  A.receiveReturn(A.markUndelivered(cod));
  assert.equal(A.refundDue(cod), 0);
  assert.equal(A.refund(cod).status, 'cancelled');
});

test('a refund keeps back the e-books, which cannot be returned', () => {
  const lines = [{ format: 'paperback', unit: 400, qty: 1 }, { format: 'ebook', unit: 200, qty: 1 }];
  assert.equal(A.refundDue(order('return_received', { lines, subtotal: 600, discount: 60, total: 540 })), 360);
});

test('returned copies go back into the warehouse that shipped them', () => {
  const books = [{ id: 'a', stock: { paperback: [1, 1, 1, 1] } }];
  A.restock(books, { warehouse: 'bom', lines: [{ bookId: 'a', format: 'paperback', qty: 2 }, { bookId: 'a', format: 'ebook', qty: 1 }] }, D.WAREHOUSES);
  assert.deepEqual(books[0].stock.paperback, [1, 3, 1, 1]);
});

test('an invoice splits tax by place of supply and adds up to the order total', () => {
  const store = A.createStore(D);
  for (const o of store.orders.slice(0, 80)) {
    const bill = A.invoice(D, o);
    assert.equal(bill.lines.reduce((sum, l) => sum + l.amount, 0) + bill.shipping, o.total);
    for (const line of bill.lines) assert.ok(Math.abs(line.taxable + line.tax - line.amount) < 0.011);
    if (bill.intraState) assert.equal(bill.igst, 0);
    else assert.equal(bill.cgst + bill.sgst, 0);
    assert.ok(Math.abs(bill.cgst + bill.sgst + bill.igst - bill.lines.reduce((s, l) => s + l.tax, 0)) < 0.011);
  }
});

test('ISBN-13 is checked by its last digit', () => {
  assert.equal(A.validIsbn('978-0-306-40615-7'), true);
  assert.equal(A.validIsbn('9780306406158'), false);
  assert.equal(A.validIsbn('12345'), false);
});

test('a book can be saved as a draft but goes live only when complete', () => {
  const draft = { title: 'New Book', author: 'Meera Raghavan', genre: 'Fiction', prices: { paperback: 299 }, pages: 200, year: 2026, blurb: '', isbn: '', hsn: '4901' };
  assert.deepEqual(A.bookErrors(draft), []);
  assert.deepEqual(A.missingToPublish(draft), ['description', 'cover']);
  assert.deepEqual(A.missingToPublish({ ...draft, blurb: 'A story.', cover: 'data:image/png;base64,AA' }), []);
  assert.match(A.bookErrors({ ...draft, title: ' ' }).join(), /title/);
  assert.match(A.bookErrors({ ...draft, isbn: '123' }).join(), /ISBN/);
  assert.match(A.bookErrors({ ...draft, prices: {} }).join(), /price/);
});

test('stock moves between warehouses without creating or losing copies', () => {
  const stock = { paperback: [20, 4, 0, 9] };
  A.transfer(stock, 'paperback', 0, 2, 5);
  assert.deepEqual(stock.paperback, [15, 4, 5, 9]);
  assert.throws(() => A.transfer(stock, 'paperback', 1, 0, 10), /only 4/);
  assert.throws(() => A.transfer(stock, 'paperback', 1, 1, 1), /two different/);
  assert.throws(() => A.transfer(stock, 'paperback', 0, 1, 0), /at least 1/);
});

test('low stock skips drafts and lists the emptiest first', () => {
  const books = [
    { id: 'a', stock: { paperback: [50, 3] } },
    { id: 'b', stock: { hardcover: [0, 30] } },
    { id: 'c', status: 'draft', stock: { paperback: [0, 0] } },
  ];
  assert.deepEqual(A.lowStock(books, 5).map((row) => [row.bookId, row.warehouse, row.copies]), [['b', 0, 0], ['a', 1, 3]]);
});

test('each role sees only its own work', () => {
  assert.ok(A.can('owner', 'staff'));
  assert.ok(A.can('operations', 'orders.fulfil'));
  assert.ok(!A.can('operations', 'books.edit'));
  assert.ok(!A.can('operations', 'orders.refund'));
  assert.ok(!A.can('operations', 'sales.view'));
  assert.ok(A.can('catalogue', 'books.edit'));
  assert.ok(!A.can('catalogue', 'orders.view'));
  assert.ok(A.can('accounts', 'orders.refund'));
  assert.ok(!A.can('accounts', 'orders.fulfil'));
  assert.ok(!A.can('nobody', 'orders.view'));
});

test('the last active owner cannot be demoted or switched off', () => {
  const staff = [{ id: 's1', role: 'owner', active: true }, { id: 's2', role: 'operations', active: true }];
  assert.throws(() => A.setRole(staff, 's1', 'accounts'), /owner/);
  assert.throws(() => A.setActive(staff, 's1', false), /owner/);
  A.setRole(staff, 's2', 'owner');
  assert.equal(A.setRole(staff, 's1', 'accounts').role, 'accounts');
});

test('an invitation needs a name and a new, valid email', () => {
  const staff = [{ id: 's1', email: 'a@b.in', role: 'owner', active: true }];
  assert.throws(() => A.invite(staff, { name: '', email: 'x@y.in', role: 'catalogue' }), /name/);
  assert.throws(() => A.invite(staff, { name: 'X', email: 'nope', role: 'catalogue' }), /email/);
  assert.throws(() => A.invite(staff, { name: 'X', email: 'A@B.in', role: 'catalogue' }), /already/);
  assert.equal(A.invite(staff, { name: 'X', email: 'x@y.in', role: 'catalogue' }).id, 's2');
});

test('money is tracked until it reaches the bank', () => {
  const today = D.TODAY;
  const ago = (days) => new Date(today.getTime() - days * 86400000).toISOString();
  const cod = (status, days) => ({ payment: 'Cash on delivery', status, placed: ago(days), total: 500, lines: [] });
  assert.equal(A.payment(cod('shipped', 2), today).state, 'to_collect');
  assert.equal(A.payment(cod('delivered', 5), today).state, 'with_courier');
  assert.equal(A.payment(cod('delivered', 20), today).state, 'overdue');
  assert.equal(A.payment({ ...cod('delivered', 20), remittance: { reference: 'UTR1' } }, today).state, 'received');
  assert.equal(A.payment({ payment: 'Card', status: 'paid', placed: ago(1), total: 1000 }, today).state, 'due');
  assert.deepEqual(A.payment({ payment: 'Card', status: 'delivered', placed: ago(6), total: 1000 }, today), { state: 'received', amount: 1000, fee: 20, net: 980 });
  assert.equal(A.payment({ payment: 'UPI', status: 'cancelled', placed: ago(6), total: 1000 }, today).state, 'none');
});

test('a courier payment is accepted only when the amount matches', () => {
  const rows = [
    { id: 'IF-1', total: 500 }, { id: 'IF-2', total: 250 },
  ];
  assert.throws(() => A.recordRemittance(rows, { amount: 700, reference: 'UTR12345' }), /₹750/);
  assert.throws(() => A.recordRemittance(rows, { amount: 750, reference: '  ' }), /reference/);
  assert.throws(() => A.recordRemittance([], { amount: 0, reference: 'UTR12345' }), /at least one/);
  A.recordRemittance(rows, { amount: 750, reference: 'utr12345' });
  assert.equal(rows[1].remittance.reference, 'UTR12345');
});

test('sample data has cash waiting with couriers, some of it overdue', () => {
  const { orders, staff } = A.createStore(D);
  for (const o of orders.filter((x) => x.payment === 'Cash on delivery')) assert.ok(o.warehouse, `${o.id} is a download paid in cash`);
  const states = orders.filter((o) => o.payment === 'Cash on delivery').map((o) => A.payment(o, D.TODAY).state);
  for (const state of ['with_courier', 'overdue', 'received']) assert.ok(states.includes(state), state);
  assert.deepEqual(staff.map((s) => s.role), ['owner', 'operations', 'catalogue', 'accounts', 'author']);
});

test('staff can change their own name, but not to nothing', () => {
  const { staff } = A.createStore(D);
  assert.equal(A.rename(staff, 's2', '  Ramesh K Yadav ').name, 'Ramesh K Yadav');
  assert.throws(() => A.rename(staff, 's2', '   '), /name/);
  assert.throws(() => A.rename(staff, 's2', 'x'.repeat(61)), /60/);
  assert.throws(() => A.rename(staff, 'nobody', 'Someone'), /team/);
});

test('an author can be given their own sign-in, tied to one author, and sees only the author role', () => {
  const { staff } = A.createStore(D);
  assert.throws(() => A.invite(staff, { name: 'Meera', email: 'm@x.in', role: 'author' }), /which author/i);
  const person = A.invite(staff, { name: 'Meera R', email: 'm@x.in', role: 'author', authorId: 'meera-raghavan' });
  assert.equal(person.authorId, 'meera-raghavan');
  assert.ok(A.can('author', 'own'));
  assert.ok(!A.can('author', 'orders.view') && !A.can('author', 'royalties') && !A.can('author', 'overview'));
  assert.ok(A.can('operations', 'overview') && A.can('owner', 'overview'));
  assert.throws(() => A.invite(staff, { name: 'Other', email: 'o@x.in', role: 'accounts', authorId: 'meera-raghavan' }), /only for authors/i);
});

test('a custom role holds only what it is given, and the owner-only powers cannot be handed out', () => {
  const { staff } = A.createStore(D);
  const role = A.defineRole({ label: 'Warehouse lead', permissions: ['orders.view', 'orders.fulfil', 'inventory.view'] });
  assert.ok(A.can(role.key, 'orders.fulfil') && !A.can(role.key, 'orders.refund'));
  assert.match(A.ROLES[role.key].does, /pack and ship/i);
  assert.throws(() => A.defineRole({ label: 'Sneaky', permissions: ['staff'] }), /cannot be given/);
  assert.throws(() => A.defineRole({ label: 'Warehouse lead', permissions: ['orders.view'] }), /already/);
  assert.throws(() => A.defineRole({ label: 'Empty', permissions: [] }), /at least one/);
  assert.throws(() => A.defineRole({ label: 'X', permissions: ['orders.view'] }), /name/);
  A.setRole(staff, 's2', role.key);
  assert.throws(() => A.removeRole(staff, role.key), /still has this role/);
  A.setRole(staff, 's2', 'operations');
  A.removeRole(staff, role.key);
  assert.ok(!A.ROLES[role.key] && !A.can(role.key, 'orders.view'));
  assert.throws(() => A.removeRole(staff, 'owner'), /built in/);
});

test('two-step sign-in can be switched on for a person', () => {
  const { staff } = A.createStore(D);
  assert.equal(A.setTwoStep(staff, 's2', true).twoStep, true);
  assert.equal(A.setTwoStep(staff, 's2', false).twoStep, false);
  assert.throws(() => A.setTwoStep(staff, 'nobody', true), /team/);
});

test('for an order from the server, the money still owed is the server’s own figure', () => {
  assert.equal(A.amountToRefund(order('return_received', { owed: 120, total: 500 })), 120);
  assert.equal(A.amountToRefund(order('delivered', { owed: 0 })), 0);
});

test('courier cash is late a week after the parcel was really delivered', () => {
  const today = new Date('2026-12-28T00:00:00');
  const cash = (deliveredAt) => A.payment(order('delivered', { payment: 'Cash on delivery', placed: '2026-12-01T10:00:00', deliveredAt }), today).state;
  assert.equal(cash('2026-12-24T10:00:00'), 'with_courier');
  assert.equal(cash('2026-12-15T10:00:00'), 'overdue');
});

test('an invoice keeps the title the book had when it was sold', () => {
  const sold = { id: 'IF-1', placed: '2026-12-28T10:00:00', state: 'Goa', warehouse: 'bom', discount: 0, subtotal: 100, shipping: 0, total: 100, lines: [{ bookId: 'gone', title: 'An Old Title', format: 'paperback', qty: 1, unit: 100 }] };
  assert.equal(A.invoice(D, sold).lines[0].title, 'An Old Title');
});

test('every courier has a logo, and every logo the admin names is a real file', () => {
  const { readFileSync, existsSync } = require('node:fs');
  const { join } = require('node:path');
  const { COURIERS } = require('../site/admin/model.js');
  const folder = join(__dirname, '../site/admin');
  const source = readFileSync(join(folder, 'admin.js'), 'utf8');
  for (const courier of COURIERS) assert.match(source, new RegExp(`'${courier}': '\\.\\./assets/couriers/`), courier);
  const logos = [...source.matchAll(/'(\.\.\/assets\/(?:couriers|pay)\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(logos.length >= 9);
  for (const logo of logos) assert.ok(existsSync(join(folder, logo)), logo);
});

test('every sidebar icon has a second colour', () => {
  const { readFileSync, readdirSync } = require('node:fs');
  const { join } = require('node:path');
  const folder = join(__dirname, '..', 'site', 'admin');
  const window = {};
  new Function('window', readFileSync(join(folder, 'icons.js'), 'utf8'))(window);
  const { PATHS, TONES, twoTone } = window.IFIcons;
  /* A sidebar link is written as [page, label, icon] in admin.js, and as link(page, icon) in the other files. */
  const source = readdirSync(folder).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(folder, f), 'utf8')).join('\n');
  const used = [...source.matchAll(/(?:\['[a-z-]+', '[A-Z][^']*', |\blink\('[a-z-]+', )'([a-z]+)'[\])]/g)].map((m) => m[1]).filter((name) => PATHS[name]);
  assert.ok(used.length >= 20, String(used.length));
  for (const name of [...used, 'external']) {
    assert.ok(TONES[name], name);
    assert.match(twoTone(name), /class="tone-(?:fill|line)"/, name);
  }
});

test('printed copies sold on another website are never counted as running low', () => {
  const books = [
    { id: 'here', status: 'live', stock: { paperback: [0, 3] } },
    { id: 'away', status: 'live', stock: { paperback: [0, 0] }, sales: { print: { url: 'https://www.amazon.in/dp/1' } } },
    { id: 'ebook-away', status: 'live', stock: { paperback: [1, 90] }, sales: { ebook: { url: 'https://www.amazon.in/dp/2' } } },
  ];
  assert.deepEqual([...new Set(require('../site/admin/model.js').lowStock(books, 15).map((r) => r.bookId))].sort(), ['ebook-away', 'here']);
});
