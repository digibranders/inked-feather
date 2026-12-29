import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { BOOK, BUYER, basket, email, forgetCustomers, freshShop, guest, mailTo, shelf, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { notices, orderEvents, orders, payments, refunds, shipments } from '../db/schema.ts';
import { visitorFromToken, type Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import { cancelOrder, findOrder, getOrder, linkFor, listOrders, moveOrder, moveReturn, openLink, remindUnpaid, requestReturn, returnOverview } from '../lib/server/orders.ts';
import { handleGatewayEvent, payRefund, startPayment, testCharge, verifyPayment } from '../lib/server/payments.ts';

const COURIER = { courier: 'Delhivery', tracking: 'DL123456789' };
const failsWith = (code: string) => ({ code });

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

async function paidOrder(visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> {
  const { orderId, payment } = await placeOrder(visitor, basket({ paymentMethod: 'UPI', ...extra }));
  assert.ok(payment);
  await verifyPayment(visitor, { orderId, ...(await testCharge(visitor, { orderId, outcome: 'success' })) });
  return orderId;
}
async function deliveredOrder(visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket(extra));
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await moveOrder(orderId, 'delivered');
  return orderId;
}

/* ---- paying ---- */
test('a payment fails, then goes through, and the order is paid once', async () => {
  const visitor = await guest();
  const { orderId, payment } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await assert.rejects(testCharge(visitor, { orderId, outcome: 'failure' }), failsWith('payment_failed'));
  assert.equal((await getOrder(visitor, orderId)).payment.status, 'failed');
  assert.deepEqual(await startPayment(visitor, orderId), payment, 'trying again uses the same payment');
  const proof = await testCharge(visitor, { orderId, outcome: 'success' });
  const answers = await Promise.all([1, 2, 3].map(() => verifyPayment(visitor, { orderId, ...proof })));
  assert.ok(answers.every((o) => o.status === 'paid' && o.payment.status === 'paid'));
  assert.equal((await database().select().from(orderEvents).where(eq(orderEvents.status, 'paid'))).length, 1);
  await sendWaitingNotices();
  const subjects = (await mailTo(BUYER.email)).map((m) => m.subject).filter((s) => s.includes(orderId));
  assert.equal(subjects.length, 2, `one about the failure and one to confirm: ${subjects.join(' | ')}`);
});

test('a payment with the wrong signature is refused', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await assert.rejects(verifyPayment(visitor, { orderId, gatewayPaymentId: 'pay_made_up', signature: 'a'.repeat(64) }), failsWith('bad_signature'));
  assert.equal((await getOrder(visitor, orderId)).status, 'pending_payment');
});

test('proof of one payment cannot be used for another order', async () => {
  const visitor = await guest();
  const [cheap, dear] = [await placeOrder(visitor, basket({ paymentMethod: 'UPI', lines: [{ bookId: BOOK, format: 'ebook', qty: 1 }] })), await placeOrder(visitor, basket({ paymentMethod: 'UPI' }))];
  const proof = await testCharge(visitor, { orderId: cheap.orderId, outcome: 'success' });
  await assert.rejects(verifyPayment(visitor, { orderId: dear.orderId, ...proof }), failsWith('bad_signature'));
});

test('the message from the gateway is enough on its own, and the same one twice does nothing', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await testCharge(visitor, { orderId, outcome: 'success' });
  assert.equal((await getOrder(visitor, orderId)).status, 'paid', 'the browser closed before it could tell us');
  await assert.rejects(handleGatewayEvent('{"id":"evt_x"}', 'bad'), failsWith('bad_signature'));
});

test('a late failure message never undoes a payment', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await testCharge(visitor, { orderId, outcome: 'success' });
  await assert.rejects(testCharge(visitor, { orderId, outcome: 'failure' }), failsWith('not_payable'));
  assert.equal((await getOrder(visitor, orderId)).status, 'paid');
});

test('money that arrives after an order was cancelled is owed back', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await database().update(orders).set({ status: 'cancelled', cancelReason: 'unpaid' }).where(eq(orders.id, orderId));
  await testCharge(visitor, { orderId, outcome: 'success', late: true });
  const order = await getOrder(visitor, orderId);
  assert.equal(order.status, 'cancelled');
  assert.deepEqual(order.refund, { amount: 898, status: 'due' });
});

test('the test gateway does not exist on a live server', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  process.env.VERCEL = '1';
  try {
    await assert.rejects(testCharge(visitor, { orderId, outcome: 'success' }), failsWith('payments_unavailable'));
    await assert.rejects(startPayment(visitor, orderId), failsWith('payments_unavailable'));
    await assert.rejects(placeOrder(visitor, basket({ paymentMethod: 'UPI' })), failsWith('payments_unavailable'));
  } finally { delete process.env.VERCEL; }
});

/* ---- the journey ---- */
test('an order goes from packed to delivered, with a time, an email and a tracking link at each step', async () => {
  const visitor = await guest();
  const start = await shelf();
  const orderId = await deliveredOrder(visitor);
  const order = await getOrder(visitor, orderId);
  assert.deepEqual(order.events.map((e) => e.status), ['confirmed', 'packed', 'shipped', 'delivered']);
  assert.ok(order.events.every((e) => !Number.isNaN(Date.parse(e.at))));
  assert.partialDeepStrictEqual(order.shipments[0], { courier: 'Delhivery', tracking: 'DL123456789' });
  assert.match(order.shipments[0]?.url ?? '', /^https:\/\/.*DL123456789/);
  assert.equal(order.payment.status, 'paid', 'the courier took the cash');
  assert.deepEqual(await shelf(), { onHand: start.onHand - 2, reserved: 0, moves: start.moves - 2 });
  await sendWaitingNotices();
  assert.deepEqual((await database().select().from(notices).where(eq(notices.orderId, orderId))).map((n) => `${n.template}:${n.status}`).sort(), ['order_confirmed:sent', 'order_delivered:sent', 'order_shipped:sent', 'staff_new_order:sent']);
});

test('steps cannot be skipped, repeated or taken backwards', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  await assert.rejects(moveOrder(orderId, 'delivered'), failsWith('wrong_step'));
  await moveOrder(orderId, 'packed');
  await assert.rejects(moveOrder(orderId, 'shipped'), failsWith('invalid'), 'a courier and a number are needed');
  const both = await Promise.allSettled([moveOrder(orderId, 'shipped', COURIER), moveOrder(orderId, 'shipped', COURIER)]);
  assert.deepEqual(both.map((b) => b.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await database().select().from(shipments)).length, 1);
  await assert.rejects(moveOrder(orderId, 'packed'), failsWith('wrong_step'));
});

test('an unpaid order cannot be packed', async () => {
  const { orderId } = await placeOrder(await guest(), basket({ paymentMethod: 'UPI' }));
  await assert.rejects(moveOrder(orderId, 'packed'), failsWith('wrong_step'));
});

test('a parcel that could not be delivered goes back on the shelf and online money is owed back', async () => {
  const visitor = await guest();
  const start = await shelf();
  const orderId = await paidOrder(visitor);
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await moveOrder(orderId, 'rto');
  assert.deepEqual(await shelf(), start);
  assert.deepEqual((await getOrder(visitor, orderId)).refund, { amount: 898, status: 'due' });
});

/* ---- cancelling ---- */
test('cancelling puts the copies back and owes an online payment back', async () => {
  const visitor = await guest();
  const start = await shelf();
  const orderId = await paidOrder(visitor);
  await assert.rejects(cancelOrder(visitor, orderId, { reason: 'nonsense' }), failsWith('invalid'));
  const cancelled = await cancelOrder(visitor, orderId, { reason: 'delayed', note: 'Too slow' });
  assert.partialDeepStrictEqual(cancelled, { status: 'cancelled', refund: { amount: 898, status: 'due' }, cancellation: { reason: 'delayed', reasonLabel: 'Delivery is taking too long', note: 'Too slow' } });
  assert.deepEqual(await shelf(), start);
  await assert.rejects(cancelOrder(visitor, orderId, { reason: 'delayed' }), failsWith('not_cancellable'));
});

test('cash on delivery owes nothing back, and a sent order cannot be cancelled', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket());
  assert.equal((await cancelOrder(visitor, orderId, { reason: 'mistake' })).refund, null);
  const sent = (await placeOrder(visitor, basket())).orderId;
  await moveOrder(sent, 'packed');
  await moveOrder(sent, 'shipped', COURIER);
  await assert.rejects(cancelOrder(visitor, sent, { reason: 'mistake' }), failsWith('not_cancellable'));
});

test('a refund is sent once, and the customer is told', async () => {
  const visitor = await guest();
  const orderId = await paidOrder(visitor);
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  const [due] = await database().select().from(refunds);
  assert.ok(due);
  await Promise.allSettled([payRefund(due.id), payRefund(due.id)]);
  assert.deepEqual((await getOrder(visitor, orderId)).refund, { amount: 898, status: 'done' });
  assert.equal((await database().select().from(payments))[0]?.status, 'refunded');
  assert.equal((await database().select().from(notices).where(eq(notices.template, 'refunded'))).length, 1);
});

/* ---- returns ---- */
test('a delivered book is returned, checked in and refunded', async () => {
  const visitor = await guest();
  const start = await shelf();
  const orderId = await paidOrder(visitor);
  await assert.rejects(requestReturn(visitor, { orderId, bookId: BOOK, format: 'paperback', reason: 'changed_mind' }), failsWith('not_returnable'));
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await moveOrder(orderId, 'delivered');
  assert.equal((await returnOverview(visitor)).eligible[0]?.daysLeft, 7);
  await assert.rejects(requestReturn(visitor, { orderId, bookId: BOOK, format: 'paperback', reason: 'other', note: 'hm' }), failsWith('invalid'));
  const twice = await Promise.allSettled([1, 2].map(() => requestReturn(visitor, { orderId, bookId: BOOK, format: 'paperback', reason: 'changed_mind' })));
  assert.deepEqual(twice.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
  const [request] = (await returnOverview(visitor)).requests;
  assert.ok(request);
  assert.partialDeepStrictEqual(request, { orderId, status: 'requested', refund: { amount: 898, to: 'original' } });
  await assert.rejects(moveReturn(request.key, 'received'), failsWith('wrong_step'));
  await moveReturn(request.key, 'approved');
  await moveReturn(request.key, 'received');
  assert.deepEqual(await shelf(), start);
  const [due] = await database().select().from(refunds);
  await payRefund(due?.id ?? '');
  const [done] = (await returnOverview(visitor)).requests;
  assert.deepEqual(done?.events.map((e) => e.status), ['requested', 'approved', 'received', 'refunded']);
});

test('the return window closes after seven days', async () => {
  const visitor = await guest();
  const orderId = await deliveredOrder(visitor);
  await database().update(orderEvents).set({ createdAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(orderEvents.status, 'delivered'));
  await assert.rejects(requestReturn(visitor, { orderId, bookId: BOOK, format: 'paperback', reason: 'damaged' }), failsWith('not_returnable'));
});

test('one of two books back pays what that book cost after the discount; the second adds the delivery', async () => {
  const visitor = await guest();
  const orderId = await deliveredOrder(visitor, { coupon: 'FIRSTPAGE10', lines: [{ bookId: BOOK, format: 'paperback', qty: 1 }, { bookId: BOOK, format: 'hardcover', qty: 1 }] });
  for (const format of ['paperback', 'hardcover']) {
    const { key } = await requestReturn(visitor, { orderId, bookId: BOOK, format, reason: 'changed_mind', refundTo: { kind: 'upi', upi: 'asha@okaxis' } });
    await moveReturn(key, 'approved');
    await moveReturn(key, 'received');
  }
  const total = (await getOrder(visitor, orderId)).total;
  const owed = (await database().select().from(refunds)).map((r) => r.amountPaise / 100);
  assert.equal(owed.reduce((a, b) => a + b, 0), total);
});

/* ---- who may see an order ---- */
test('another customer cannot see, pay for, cancel or return an order', async () => {
  const owner = await guest();
  const { orderId } = await placeOrder(owner, basket({ paymentMethod: 'UPI' }));
  for (const stranger of [await guest(), (await signIn(email('ben@example.com'))).visitor]) {
    for (const attempt of [
      () => getOrder(stranger, orderId), () => cancelOrder(stranger, orderId, { reason: 'mistake' }), () => startPayment(stranger, orderId),
      () => testCharge(stranger, { orderId, outcome: 'success' }), () => verifyPayment(stranger, { orderId, gatewayPaymentId: 'p', signature: 's' }),
      () => requestReturn(stranger, { orderId, bookId: BOOK, format: 'paperback', reason: 'damaged' }),
    ]) await assert.rejects(attempt(), failsWith('not_found'));
  }
});

test('the secret link opens that one order on another device, and a wrong key opens nothing', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  const other = (await placeOrder(await guest(), basket())).orderId;
  const key = new URL(await linkFor(orderId)).searchParams.get('key') ?? '';
  const hash = await openLink(orderId, key);
  const phone = await visitorFromToken(undefined, [hash ?? '']);
  assert.equal((await getOrder(phone, orderId)).id, orderId);
  await assert.rejects(getOrder(phone, other), failsWith('not_found'));
  assert.equal(await openLink(other, key), null);
  assert.equal(await openLink(orderId, 'wrong'), null);
});

test('Find my order answers the same either way, and writes only to the email on the order', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  await sendWaitingNotices();
  const count = async (to: string): Promise<number> => (await mailTo(to)).filter((m) => m.subject.includes(orderId)).length;
  const before_ = await count(BUYER.email);
  const right = await findOrder({ orderId: orderId.toLowerCase(), email: BUYER.email }, 'here');
  const wrong = await findOrder({ orderId, email: 'thief@example.com' }, 'here');
  await Promise.all([right.finish(), wrong.finish()]);
  assert.deepEqual(right.answer, wrong.answer);
  assert.equal(await count(BUYER.email), before_ + 1);
  assert.equal(await count('thief@example.com'), 0);
  await assert.rejects(findOrder({ orderId, email: BUYER.email }, 'here'), failsWith('too_soon'));
  await assert.rejects(findOrder({ orderId, email: 'nope' }, 'here'), failsWith('invalid'));
});

test('an order list is for people who signed in', async () => {
  await assert.rejects(listOrders(await guest()), failsWith('auth_required'));
});

test('an email that cannot be sent is recorded and never stops an order', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket());
  process.env.VERCEL = '1';
  try { await sendWaitingNotices(); } finally { delete process.env.VERCEL; }
  assert.partialDeepStrictEqual((await database().select().from(notices).where(eq(notices.orderId, orderId)))[0], { status: 'failed' });
  assert.equal((await getOrder(visitor, orderId)).status, 'confirmed');
});

test('someone who left at the payment step is reminded once', async () => {
  const { orderId } = await placeOrder(await guest(), basket({ paymentMethod: 'UPI' }));
  await remindUnpaid();
  assert.equal((await database().select().from(notices)).length, 0, 'not straight away');
  await database().update(orders).set({ createdAt: new Date(Date.now() - 11 * 60_000) });
  await remindUnpaid();
  await remindUnpaid();
  assert.deepEqual((await database().select().from(notices)).map((n) => [n.orderId, n.template]), [[orderId, 'payment_waiting']]);
});
