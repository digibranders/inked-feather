'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });

const PHONE = '9876543210';
const DAY = 86400000;
const contact = { name: 'Asha Rao', email: 'asha@example.com', phone: PHONE };
const address = { line1: '12 Lake Road, Indiranagar', city: 'Bengaluru', pincode: '560038' };
const paper = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
const ebook = [{ bookId: 'attar', format: 'ebook', qty: 1 }];

const signIn = async () => {
  await api.auth.sendOtp(PHONE);
  await api.auth.verify({ phone: PHONE, code: api.DEMO_OTP });
};
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

/* Buys and, when asked, walks the order all the way to delivered. */
async function buy(lines = paper, { delivered = false } = {}) {
  const placed = await api.checkout({ lines, contact, address, paymentMethod: 'UPI' });
  await api.payments.verify(await api.payments.gatewayCharge({ orderId: placed.orderId }));
  if (delivered) for (let i = 0; i < 3; i += 1) await api.orders.advance(placed.orderId);
  return placed.orderId;
}

test.beforeEach(() => {
  api.reset();
  api.setClock(null);
});

test('a delivered printed book can be returned within the window', async () => {
  const orderId = await buy(paper, { delivered: true });
  const { eligible } = await api.returns.overview();
  assert.deepEqual(eligible.map((e) => [e.orderId, e.bookId]), [[orderId, 'salt-road']]);
  assert.equal(eligible[0].daysLeft, api.RETURN_DAYS);
  const made = await api.returns.request({ orderId, bookId: 'salt-road', reason: 'damaged' });
  assert.equal(made.status, 'requested');
  assert.equal(made.refund.amount, (await api.orders.get(orderId)).lines[0].total);
  assert.deepEqual((await api.returns.overview()).eligible, []);
});

test('only delivered printed books can be returned', async () => {
  const onTheWay = await buy(paper);
  await rejects(api.returns.request({ orderId: onTheWay, bookId: 'salt-road', reason: 'damaged' }), 'not_returnable');
  const digital = await buy(ebook, { delivered: true });
  await rejects(api.returns.request({ orderId: digital, bookId: 'attar', reason: 'changed_mind' }), 'not_returnable');
  assert.deepEqual((await api.returns.overview()).eligible, []);
});

test('the return window closes after seven days', async () => {
  const orderId = await buy(paper, { delivered: true });
  api.setClock(() => Date.now() + (api.RETURN_DAYS - 1) * DAY);
  assert.equal((await api.returns.overview()).eligible.length, 1);
  api.setClock(() => Date.now() + (api.RETURN_DAYS + 1) * DAY);
  assert.equal((await api.returns.overview()).eligible.length, 0);
  await rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'damaged' }), 'not_returnable');
});

test('a book can only be returned once per order', async () => {
  const orderId = await buy(paper, { delivered: true });
  await api.returns.request({ orderId, bookId: 'salt-road', reason: 'changed_mind' });
  await rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'changed_mind' }), 'not_returnable');
});

test('the reason is checked, and "something else" needs a few words', async () => {
  const orderId = await buy(paper, { delivered: true });
  await assert.rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'because' }), (e) => Boolean(e.fields.reason));
  await assert.rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'other', note: 'no' }), (e) => Boolean(e.fields.note));
  await assert.rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'damaged', note: 'x'.repeat(301) }), (e) => Boolean(e.fields.note));
  assert.equal((await api.returns.overview()).eligible.length, 1);
});

test('a return cannot be made on someone else\'s order', async () => {
  const orderId = await buy(paper, { delivered: true });
  api.forgetSession();
  await rejects(api.returns.request({ orderId, bookId: 'salt-road', reason: 'damaged' }), 'not_found');
  assert.deepEqual((await api.returns.overview()).requests, []);
});

test('a return moves from requested to refunded, and no further', async () => {
  const orderId = await buy(paper, { delivered: true });
  const { id } = await api.returns.request({ orderId, bookId: 'salt-road', reason: 'wrong_book' });
  const steps = [];
  for (let i = 0; i < 3; i += 1) steps.push((await api.returns.advance(id)).status);
  assert.deepEqual(steps, ['approved', 'received', 'refunded']);
  await rejects(api.returns.advance(id), 'not_advanceable');
  const { requests } = await api.returns.overview();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].events.length, 4);
});

test('cash on delivery refunds are sent to a UPI ID or bank account, not the original payment', async () => {
  const placed = await api.checkout({ lines: paper, contact, address, paymentMethod: 'COD' });
  for (let i = 0; i < 3; i += 1) await api.orders.advance(placed.orderId);
  const made = await api.returns.request({ orderId: placed.orderId, bookId: 'salt-road', reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okaxis' } });
  assert.equal(made.refund.to, 'upi_or_bank');
});

test('an e-book library lists paid e-books for the person who bought them', async () => {
  await signIn();
  await rejects(api.library.download('attar'), 'not_owned');
  const orderId = await buy(ebook);
  const items = await api.library.list();
  assert.deepEqual(items.map((i) => [i.bookId, i.orderId]), [['attar', orderId]]);
  assert.deepEqual(items[0].formats, ['EPUB', 'PDF']);
  const file = await api.library.download('attar');
  assert.match(file.filename, /attar/);
  assert.match(file.content, /A Measure of Attar/);
});

test('the library needs a sign-in, and an unpaid or cancelled e-book is not in it', async () => {
  await rejects(api.library.list(), 'auth_required');
  await signIn();
  const pending = await api.checkout({ lines: ebook, contact, address, paymentMethod: 'UPI' });
  assert.deepEqual(await api.library.list(), []);
  await api.payments.verify(await api.payments.gatewayCharge({ orderId: pending.orderId }));
  assert.equal((await api.library.list()).length, 1);
  await api.orders.cancel(pending.orderId);
  assert.deepEqual(await api.library.list(), []);
  await rejects(api.library.download('attar'), 'not_owned');
});

test('printed books are not in the library, and a book bought twice appears once', async () => {
  await signIn();
  await buy(paper);
  await buy(ebook);
  await buy(ebook);
  assert.deepEqual((await api.library.list()).map((i) => i.bookId), ['attar']);
});

test('another customer sees none of it', async () => {
  await signIn();
  await buy(ebook);
  await api.auth.signOut();
  await api.auth.sendOtp('9123456780');
  await api.auth.verify({ phone: '9123456780', code: api.DEMO_OTP });
  assert.deepEqual(await api.library.list(), []);
  await rejects(api.library.download('attar'), 'not_owned');
});

test('a cash order asks where to send the refund, and shows it partly hidden', async () => {
  await signIn();
  const { orderId } = await api.checkout({ lines: paper, contact, address, paymentMethod: 'COD' });
  for (let i = 0; i < 3; i += 1) await api.orders.advance(orderId);
  const ask = { orderId, bookId: 'salt-road', reason: 'damaged' };
  await assert.rejects(api.returns.request(ask), (e) => Boolean(e.fields.upi));
  await assert.rejects(api.returns.request({ ...ask, refundTo: { kind: 'bank', name: 'A', account: '12', ifsc: 'x' } }), (e) => Object.keys(e.fields).length === 3);
  const made = await api.returns.request({ ...ask, refundTo: { kind: 'upi', upi: 'asha.rao@okaxis' } });
  assert.equal(made.refund.where, 'UPI ID as***@okaxis');
});
