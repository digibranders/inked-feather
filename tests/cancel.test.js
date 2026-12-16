'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });
const lines = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
const contact = { name: 'Asha Rao', email: 'a@b.co', phone: '9876543210' };
const address = { line1: '12 Lake Road', city: 'Bengaluru', pincode: '560038' };

test.beforeEach(() => api.reset());

test('cancelling an order paid online records the refund owed', async () => {
  const placed = await api.checkout({ lines, contact, address, paymentMethod: 'UPI' });
  await api.payments.verify(await api.payments.gatewayCharge({ orderId: placed.orderId }));
  const cancelled = await api.orders.cancel(placed.orderId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.refundOwed, cancelled.total);
});

test('cancelling cash on delivery or an unpaid order owes nothing back', async () => {
  const cod = await api.checkout({ lines, contact, address, paymentMethod: 'COD' });
  assert.equal((await api.orders.cancel(cod.orderId)).refundOwed, undefined);
  const unpaid = await api.checkout({ lines, contact, address, paymentMethod: 'UPI' });
  assert.equal((await api.orders.cancel(unpaid.orderId)).refundOwed, undefined);
});

test('the reason and comment are kept with the cancelled order', async () => {
  const placed = await api.checkout({ lines, contact, address, paymentMethod: 'COD' });
  await api.orders.cancel(placed.orderId, { reason: 'mistake', note: '  Sorry  ' });
  const saved = api.dev.read().orders.find((o) => o.id === placed.orderId);
  assert.deepEqual(saved.cancellation, { reason: 'mistake', reasonLabel: api.CANCEL_REASONS.mistake, note: 'Sorry' });
});

test('an unknown reason or an over-long comment is refused and the order stays open', async () => {
  const placed = await api.checkout({ lines, contact, address, paymentMethod: 'COD' });
  await assert.rejects(api.orders.cancel(placed.orderId, { reason: 'nope' }), (e) => e.code === 'invalid' && Boolean(e.fields.reason));
  await assert.rejects(api.orders.cancel(placed.orderId, { reason: 'mistake', note: 'x'.repeat(301) }), (e) => Boolean(e.fields.note));
  assert.notEqual((await api.orders.get(placed.orderId)).status, 'cancelled');
});
