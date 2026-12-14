'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });

const PHONE = '98765 43210';
const contact = { name: 'Asha Rao', email: 'asha@example.com', phone: PHONE };
const address = { line1: '12 Lake Road, Indiranagar', city: 'Bengaluru', pincode: '560038' };
const paper = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
const ebook = [{ bookId: 'attar', format: 'ebook', qty: 1 }];

const signIn = async (phone = PHONE) => {
  await api.auth.sendOtp(phone);
  await api.auth.verify({ phone, code: api.DEMO_OTP });
};
const buy = async (lines = paper, extra = {}) => {
  const placed = await api.checkout({ lines, contact, address, paymentMethod: 'UPI', ...extra });
  const paid = await api.payments.gatewayCharge({ orderId: placed.orderId });
  await api.payments.verify(paid);
  return placed.orderId;
};
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

test.beforeEach(() => api.reset());

test('sign-in needs a valid phone and the right code', async () => {
  await rejects(api.auth.sendOtp('12345'), 'bad_phone');
  await rejects(api.auth.verify({ phone: PHONE, code: '123456' }), 'no_code');
  await api.auth.sendOtp(PHONE);
  await rejects(api.auth.verify({ phone: PHONE, code: '000000' }), 'wrong_code');
  assert.deepEqual(await api.auth.verify({ phone: '+91 98765 43210', code: api.DEMO_OTP }), { phone: '9876543210' });
  assert.deepEqual(await api.auth.me(), { phone: '9876543210', email: null });
  await api.auth.signOut();
  assert.deepEqual(await api.auth.me(), { phone: null, email: null });
});

test('the server prices the basket: coupon, shipping and e-book quantity', async () => {
  const small = await api.price({ lines: paper, coupon: '', pincode: '560038' });
  assert.equal(small.shipping, 49);
  assert.equal(small.total, 399 + 49);
  const coupon = await api.price({ lines: paper, coupon: ' firstpage10 ' });
  assert.equal(coupon.discount, 40);
  assert.equal(coupon.coupon.status, 'applied');
  assert.equal((await api.price({ lines: paper, coupon: 'NOPE' })).coupon.status, 'invalid');
  const books = await api.price({ lines: [{ bookId: 'attar', format: 'ebook', qty: 5 }] });
  assert.equal(books.lines[0].qty, 1);
  assert.equal(books.shipping, 0);
});

test('checkout reports each bad field', async () => {
  await assert.rejects(api.checkout({ lines: paper, contact: { name: '', email: 'x', phone: '1' }, address: {}, paymentMethod: 'Cash' }), (e) => {
    assert.equal(e.code, 'invalid');
    assert.deepEqual(Object.keys(e.fields).sort(), ['address', 'city', 'email', 'name', 'payment', 'phone', 'pincode']);
    return true;
  });
  await rejects(api.checkout({ lines: ebook, contact, address: {}, paymentMethod: 'COD' }), 'invalid');
});

test('an unpaid order stays pending, and a failed payment does not mark it paid', async () => {
  const placed = await api.checkout({ lines: paper, contact, address, paymentMethod: 'UPI' });
  assert.equal(placed.status, 'pending_payment');
  await rejects(api.payments.gatewayCharge({ orderId: placed.orderId, outcome: 'fail' }), 'payment_failed');
  assert.equal((await api.orders.get(placed.orderId)).status, 'pending_payment');
  await rejects(api.payments.verify({ orderId: placed.orderId, gatewayPaymentId: 'pay_x', signature: 'forged' }), 'bad_signature');
  assert.equal((await api.orders.get(placed.orderId)).status, 'pending_payment');
});

test('a verified payment marks the order paid', async () => {
  const id = await buy();
  const order = await api.orders.get(id);
  assert.equal(order.status, 'paid');
  assert.equal(order.payment.status, 'paid');
  assert.equal(order.total, 448);
});

test('cash on delivery is confirmed straight away, and only for printed books', async () => {
  const placed = await api.checkout({ lines: paper, contact, address, paymentMethod: 'COD' });
  assert.equal(placed.status, 'confirmed');
  assert.equal(placed.payment, null);
});

test('orders are private: a stranger cannot read one, and the list needs a sign-in', async () => {
  const id = await buy();
  await rejects(api.orders.list(), 'auth_required');
  api.forgetSession();
  await rejects(api.orders.get(id), 'not_found');
  await signIn();
  assert.equal((await api.orders.get(id)).id, id);
  assert.equal((await api.orders.list()).length, 1);
  await api.auth.signOut();
  api.forgetSession();
  await signIn('90000 11111');
  assert.equal((await api.orders.list()).length, 0);
  await rejects(api.orders.get(id), 'not_found');
});

test('an order can be cancelled until it ships', async () => {
  const id = await buy();
  assert.equal((await api.orders.cancel(id)).status, 'cancelled');
  const second = await buy();
  await api.orders.advance(second);
  await api.orders.advance(second);
  await rejects(api.orders.cancel(second), 'not_cancellable');
});

test('reviews: signed-out visitors and non-buyers cannot review', async () => {
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'signed_out');
  await rejects(api.reviews.create({ bookId: 'salt-road', rating: 5, title: 'Lovely', text: 'A lovely book indeed.' }), 'auth_required');
  await signIn();
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'not_purchased');
  await rejects(api.reviews.create({ bookId: 'salt-road', rating: 5, title: 'Lovely', text: 'A lovely book indeed.' }), 'not_eligible');
});

test('reviews: a printed book can be reviewed only once it is delivered', async () => {
  const id = await buy();
  await signIn();
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'awaiting_delivery');
  await rejects(api.reviews.create({ bookId: 'salt-road', rating: 5, title: 'Lovely', text: 'A lovely book indeed.' }), 'not_eligible');
  for (let i = 0; i < 3; i += 1) await api.orders.advance(id);
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'eligible');
  assert.equal((await api.reviews.eligibility('attar')).state, 'not_purchased');
});

test('reviews: an e-book can be reviewed as soon as it is paid', async () => {
  await buy(ebook);
  await signIn();
  assert.equal((await api.reviews.eligibility('attar')).state, 'eligible');
});

test('reviews: a cancelled or unpaid order never counts', async () => {
  const placed = await api.checkout({ lines: paper, contact, address, paymentMethod: 'UPI' });
  await signIn();
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'not_purchased');
  void placed;
  const id = await buy();
  await api.orders.cancel(id);
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'not_purchased');
});

test('reviews: a buyer can review once, and it counts in the totals as a verified review', async () => {
  const id = await buy();
  for (let i = 0; i < 3; i += 1) await api.orders.advance(id);
  await signIn();
  const before = await api.reviews.list('salt-road');
  await rejects(api.reviews.create({ bookId: 'salt-road', rating: 9, title: 'x', text: 'short' }), 'invalid');
  const made = await api.reviews.create({ bookId: 'salt-road', rating: 5, title: 'Stayed with me', text: 'I read it in one sitting and then again.' });
  assert.equal(made.verified, true);
  assert.equal(made.reviewer, 'Asha R.');
  const after = await api.reviews.list('salt-road');
  assert.equal(after.ratingCount, before.ratingCount + 1);
  assert.equal(after.reviews[0].verified, true);
  assert.equal(after.reviews.at(-1).verified, false);
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'already_reviewed');
  await rejects(api.reviews.create({ bookId: 'salt-road', rating: 4, title: 'Again', text: 'Trying to review twice here.' }), 'not_eligible');
});

test('delivery check reports serviceability and a bad pincode', async () => {
  assert.equal((await api.delivery({ pincode: '560038', bookId: 'salt-road', format: 'paperback' })).serviceable, true);
  assert.equal((await api.delivery({ pincode: '560038', bookId: 'attar', format: 'ebook' })).digital, true);
  await assert.rejects(api.delivery({ pincode: '12', bookId: 'salt-road', format: 'paperback' }), (e) => e.code === 'bad_pincode');
});

test('sign-in by email: needs a valid address, then shows the orders and the review gate for that email', async () => {
  await rejects(api.auth.sendOtp('not-an-email@'), 'bad_email');
  await rejects(api.auth.verify({ email: 'asha@example.com', code: '123456' }), 'no_code');
  const id = await buy();
  api.forgetSession();
  await rejects(api.orders.list(), 'auth_required');
  await api.auth.sendOtp('Asha@Example.com');
  await rejects(api.auth.verify({ email: 'asha@example.com', code: '000000' }), 'wrong_code');
  assert.deepEqual(await api.auth.verify({ email: 'ASHA@example.com', code: api.DEMO_OTP }), { email: 'asha@example.com' });
  assert.deepEqual(await api.auth.me(), { phone: null, email: 'asha@example.com' });
  assert.deepEqual((await api.orders.list()).map((o) => o.id), [id]);
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'awaiting_delivery');
  await api.orders.advance(id);
  await api.orders.advance(id);
  await api.orders.advance(id);
  assert.equal((await api.reviews.eligibility('salt-road')).state, 'eligible');
  assert.equal((await api.reviews.eligibility('attar')).state, 'not_purchased');
});
