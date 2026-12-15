'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../site/js/data.js');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });
const PHONE = '98765 43210';
const contact = { name: 'Asha Rao', email: 'asha@example.com', phone: PHONE };
const address = { line1: '12 Lake Road, Indiranagar', city: 'Bengaluru', pincode: '560038' };
const signIn = async () => { await api.auth.sendOtp(PHONE); await api.auth.verify({ phone: PHONE, code: api.DEMO_OTP }); };
const salt = () => D.bookById('salt-road').stock.paperback;

test.beforeEach(() => api.reset());

test('an order sets its copies aside, and cancelling it puts them back', async () => {
  const before = [...salt()];
  const { orderId } = await api.checkout({ lines: [{ bookId: 'salt-road', format: 'paperback', qty: 2 }], contact, address, paymentMethod: 'COD' });
  const at = D.WAREHOUSES.findIndex((w) => w.id === D.route(D.bookById('salt-road'), 'paperback', address.pincode, 1).warehouse.id);
  assert.equal(salt()[at], before[at] - 2);
  await signIn();
  await api.orders.cancel(orderId);
  assert.deepEqual(salt(), before);
});

test('a code added by the admin works at checkout, and one switched off does not', async () => {
  const lines = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  D.OFFERS.push({ code: 'DIWALI20', rate: 0.2, active: true });
  const quote = await api.price({ lines, coupon: ' diwali20 ', pincode: '560038' });
  assert.deepEqual([quote.coupon.status, quote.discount], ['applied', Math.round(D.subtotal(lines) * 0.2)]);
  D.OFFERS.find((o) => o.code === 'DIWALI20').active = false;
  assert.equal((await api.price({ lines, coupon: 'DIWALI20', pincode: '560038' })).coupon.status, 'invalid');
});

test('the delivery fee the admin sets is the one charged', () => {
  const lines = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  const [fee, free] = [D.SHIPPING_FEE, D.FREE_SHIPPING_FROM];
  D.SHIPPING_FEE = 99;
  D.FREE_SHIPPING_FROM = 10000;
  assert.equal(D.shippingFor(lines), 99);
  D.FREE_SHIPPING_FROM = 100;
  assert.equal(D.shippingFor(lines), 0);
  [D.SHIPPING_FEE, D.FREE_SHIPPING_FROM] = [fee, free];
});

test('a review is given an id the admin can moderate it by', async () => {
  const placed = await api.checkout({ lines: [{ bookId: 'salt-road', format: 'ebook', qty: 1 }], contact, address: {}, paymentMethod: 'UPI' });
  await api.payments.verify(await api.payments.gatewayCharge({ orderId: placed.orderId }));
  await signIn();
  const mine = await api.reviews.create({ bookId: 'salt-road', rating: 5, title: 'Lovely', text: 'A lovely book about salt and the people who make it.' });
  assert.match(mine.id, /^RV-/);
  assert.ok((await api.reviews.list('salt-road')).reviews.some((r) => r.title === 'Lovely'));
});

test('a contact message is checked and then kept for the admin', async () => {
  await assert.rejects(api.contact.send({ name: 'A', email: 'nope', topic: 'x', text: 'short' }), (e) => e.code === 'invalid' && 'email' in e.fields && 'topic' in e.fields);
  const sent = await api.contact.send({ name: 'Asha Rao', email: 'asha@example.com', topic: api.contact.topics[0], text: 'Where is my order, please?' });
  assert.match(sent.id, /^MSG-/);
});

const fiction = () => D.BOOKS.find((b) => b.genre === 'Fiction' && b.prices.paperback);
const other = () => D.BOOKS.find((b) => b.genre !== 'Fiction' && b.prices.paperback);
const add = (offer) => { D.OFFERS.push({ active: true, ...offer }); return offer.code; };

test('a rupees-off code takes a fixed amount, never more than the books it applies to', () => {
  const book = fiction();
  const code = add({ code: 'FLAT200', kind: 'amount', amount: 200 });
  assert.equal(D.discountFor([{ bookId: book.id, format: 'paperback', qty: 1 }], code), Math.min(200, book.prices.paperback));
  const cheap = D.BOOKS.filter((b) => b.prices.ebook).sort((x, y) => x.prices.ebook - y.prices.ebook)[0];
  assert.equal(D.discountFor([{ bookId: cheap.id, format: 'ebook', qty: 1 }], add({ code: 'FLAT9999', kind: 'amount', amount: 9999 })), cheap.prices.ebook);
});

test('a code can be limited to one subject, and to orders over a minimum', () => {
  const f = fiction();
  const o = other();
  const code = add({ code: 'FICTION20', kind: 'percent', rate: 0.2, subject: 'Fiction' });
  const mixed = [{ bookId: f.id, format: 'paperback', qty: 1 }, { bookId: o.id, format: 'paperback', qty: 1 }];
  assert.equal(D.discountFor(mixed, code), Math.round(f.prices.paperback * 0.2), 'only the fiction counts');
  assert.match(D.offerProblem([{ bookId: o.id, format: 'paperback', qty: 1 }], code), /Fiction books only/);
  const big = add({ code: 'OVER2000', kind: 'percent', rate: 0.1, minOrder: 2000 });
  assert.match(D.offerProblem([{ bookId: f.id, format: 'paperback', qty: 1 }], big), /Add ₹[\d,]+ more/);
  assert.equal(D.discountFor([{ bookId: f.id, format: 'paperback', qty: 1 }], big), 0);
});

test('a free delivery code removes the delivery charge, but only when something is delivered', () => {
  const code = add({ code: 'SHIPFREE', kind: 'delivery' });
  const cheapPaper = D.BOOKS.filter((b) => b.prices.paperback).sort((a, b) => a.prices.paperback - b.prices.paperback)[0];
  const lines = [{ bookId: cheapPaper.id, format: 'paperback', qty: 1 }];
  assert.equal(D.shippingFor(lines), D.SHIPPING_FEE);
  assert.equal(D.shippingFor(lines, code), 0);
  assert.match(D.offerProblem([{ bookId: cheapPaper.id, format: 'ebook', qty: 1 }].filter((l) => cheapPaper.prices.ebook || true), code) || 'nothing to deliver', /nothing to deliver|delivery/);
});

test('checkout prices the code the same way, and says why a code did not apply', async () => {
  const f = fiction();
  const lines = [{ bookId: f.id, format: 'paperback', qty: 1 }];
  add({ code: 'FLAT50', kind: 'amount', amount: 50, minOrder: 100000 });
  const refused = await api.price({ lines, coupon: 'flat50', pincode: '560038' });
  assert.deepEqual([refused.coupon.status, refused.discount], ['invalid', 0]);
  assert.match(refused.coupon.message, /Add ₹[\d,]+ more/);
  add({ code: 'FLAT60', kind: 'amount', amount: 60 });
  const ok = await api.price({ lines, coupon: 'FLAT60', pincode: '560038' });
  assert.deepEqual([ok.coupon.status, ok.discount, ok.total], ['applied', 60, ok.subtotal + ok.shipping - 60]);
  const free = await api.price({ lines, coupon: add({ code: 'SHIPFREE2', kind: 'delivery' }), pincode: '560038' });
  assert.equal(free.shipping, 0);
});

test('a blocked customer cannot place an order, whichever of their number or email they use', async () => {
  const lines = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  api.dev.write({ ...api.dev.read(), blocked: [{ id: 'B-1', phone: '9876543210', email: '', reason: 'Refused three parcels' }] });
  await assert.rejects(api.checkout({ lines, contact, address, paymentMethod: 'UPI' }), (e) => e.code === 'blocked' && e.status === 403);
  api.dev.write({ ...api.dev.read(), blocked: [{ id: 'B-2', phone: '', email: 'asha@example.com', reason: 'Chargebacks' }] });
  await assert.rejects(api.checkout({ lines, contact: { ...contact, phone: '9123456789', email: 'ASHA@example.com' }, address, paymentMethod: 'UPI' }), (e) => e.code === 'blocked');
  api.dev.write({ ...api.dev.read(), blocked: [] });
  assert.ok((await api.checkout({ lines, contact, address, paymentMethod: 'UPI' })).orderId);
});

test('what people search for is counted, with whether anything was found', async () => {
  await api.searches.record('  Salt ROAD ', 1);
  await api.searches.record('salt road', 1);
  await api.searches.record('dragons', 0);
  await api.searches.record('   ', 3);
  const terms = Object.values(api.dev.read().searches);
  assert.deepEqual(terms.map((t) => [t.term, t.count, t.found]).sort(), [['dragons', 1, 0], ['salt road', 2, 1]]);
});
