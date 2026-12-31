import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { basket, forgetCustomers, freshShop, guest } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { orders as orderRows, payments, refunds } from '../db/schema.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { cancelOrder, getOrder, releaseExpired } from '../lib/server/orders.ts';
import { gateway, handleGatewayEvent, payRefund, startPayment, verifyPayment } from '../lib/server/payments.ts';

const SECRET = 'cashfree-test-secret';
const failsWith = (code: string) => ({ code });

/* Stands in for Cashfree's servers: it keeps the orders it was given and answers from them. */
interface Call { method: string; path: string; headers: Record<string, string>; body: Record<string, unknown> }
let calls: Call[] = [];
let orders = new Map<string, number>();
let attempts: { payment_status: string; payment_amount: number }[] = [];
let refundStatus = 'SUCCESS';
const realFetch = globalThis.fetch;
const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fakeCashfree: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  const path = url.pathname.replace('/pg', '');
  calls.push({ method, path, headers: init?.headers as Record<string, string>, body });
  const [, , id = '', part, refundId] = path.split('/');
  if (method === 'POST' && path === '/orders') {
    const key = String(body.order_id);
    if (orders.has(key)) return answer(409, { message: 'order with same id is already present' });
    orders.set(key, Number(body.order_amount));
    return answer(200, { order_id: key, order_amount: body.order_amount, order_status: 'ACTIVE', payment_session_id: `session_${key}` });
  }
  if (part === 'payments') return answer(200, attempts.map((a, i) => ({ cf_payment_id: 9000 + i, order_id: id, ...a })));
  if (method === 'POST' && part === 'refunds') return answer(200, { cf_refund_id: 'cfr_1', refund_id: body.refund_id, refund_status: refundStatus });
  if (part === 'refunds') return answer(200, { cf_refund_id: 'cfr_1', refund_id: refundId, refund_status: refundStatus });
  if (orders.has(id)) return answer(200, { order_id: id, order_amount: orders.get(id), order_status: 'ACTIVE', payment_session_id: `session_${id}` });
  return answer(404, { message: 'order not found' });
};

const ENV = ['CASHFREE_APP_ID', 'CASHFREE_SECRET_KEY', 'CASHFREE_ENV', 'VERCEL', 'VERCEL_ENV'];
before(freshShop);
after(async () => { globalThis.fetch = realFetch; ENV.forEach((name) => delete process.env[name]); await closeDatabase(); });
beforeEach(async () => {
  await forgetCustomers();
  ENV.forEach((name) => delete process.env[name]);
  Object.assign(process.env, { CASHFREE_APP_ID: 'app_test', CASHFREE_SECRET_KEY: SECRET });
  calls = []; orders = new Map(); attempts = []; refundStatus = 'SUCCESS';
  globalThis.fetch = fakeCashfree;
});

async function upiOrder(visitor: Visitor): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  orders.has(orderId) || assert.fail('Cashfree was not told about the order');
  return orderId;
}
const message = (orderId: string, type: string, status: string, amount = 898, at = '1730000000000') => {
  const body = JSON.stringify({ type, data: { order: { order_id: orderId }, payment: { cf_payment_id: 777, payment_status: status, payment_amount: amount } } });
  return { body, at, signature: createHmac('sha256', SECRET).update(at + body).digest('base64') };
};

test('an online order is made at Cashfree and the shop is given its session', async () => {
  const placed = await placeOrder(await guest(), basket({ paymentMethod: 'UPI' }));
  assert.partialDeepStrictEqual(placed.payment, { gateway: 'cashfree', gatewayOrderId: placed.orderId, sessionId: `session_${placed.orderId}`, mode: 'sandbox', amount: 898 });
  const [made] = calls;
  assert.partialDeepStrictEqual(made?.body, { order_id: placed.orderId, order_amount: 898, order_currency: 'INR', order_meta: { payment_methods: 'upi' } });
  assert.partialDeepStrictEqual(made?.headers, { 'x-client-id': 'app_test', 'x-client-secret': SECRET, 'x-api-version': '2026-01-01' });
  const customer = made?.body.customer_details as Record<string, string>;
  assert.match(customer.customer_id ?? '', /^[A-Za-z0-9]{3,50}$/);
  assert.match(customer.customer_phone ?? '', /^\d{10}$/);
});

test('trying again opens the same Cashfree order', async () => {
  const visitor = await guest();
  const orderId = await upiOrder(visitor);
  const again = await startPayment(visitor, orderId);
  assert.equal(again.sessionId, `session_${orderId}`);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('an order is paid only when Cashfree says so', async () => {
  const visitor = await guest();
  const orderId = await upiOrder(visitor);
  await assert.rejects(verifyPayment(visitor, { orderId }), failsWith('payment_failed'));
  attempts = [{ payment_status: 'PENDING', payment_amount: 898 }];
  await assert.rejects(verifyPayment(visitor, { orderId }), failsWith('payment_pending'));
  attempts = [{ payment_status: 'SUCCESS', payment_amount: 1 }];
  await assert.rejects(verifyPayment(visitor, { orderId }), failsWith('payment_failed'));
  assert.equal((await getOrder(visitor, orderId)).status, 'pending_payment');
  attempts = [{ payment_status: 'FAILED', payment_amount: 898 }, { payment_status: 'SUCCESS', payment_amount: 898 }];
  assert.equal((await verifyPayment(visitor, { orderId })).status, 'paid');
});

test('a signed message from Cashfree pays the order once', async () => {
  const visitor = await guest();
  const orderId = await upiOrder(visitor);
  const { body, at, signature } = message(orderId, 'PAYMENT_SUCCESS_WEBHOOK', 'SUCCESS');
  await assert.rejects(handleGatewayEvent(body, 'wrong', at), failsWith('bad_signature'));
  await assert.rejects(handleGatewayEvent(body, signature, '1'), failsWith('bad_signature'));
  assert.deepEqual(await handleGatewayEvent(body, signature, at), { handled: true });
  assert.deepEqual(await handleGatewayEvent(body, signature, at), { handled: false });
  assert.equal((await getOrder(visitor, orderId)).status, 'paid');
});

test('a dropped or failed message does not pay the order', async () => {
  const visitor = await guest();
  const orderId = await upiOrder(visitor);
  for (const [type, status] of [['PAYMENT_USER_DROPPED_WEBHOOK', 'USER_DROPPED'], ['PAYMENT_FAILED_WEBHOOK', 'FAILED']] as const) {
    const { body, at, signature } = message(orderId, type, status);
    await handleGatewayEvent(body, signature, at);
  }
  assert.equal((await getOrder(visitor, orderId)).status, 'pending_payment');
  const [payment] = await database().select().from(payments).where(eq(payments.orderId, orderId));
  assert.equal(payment?.status, 'failed');
});

async function dueRefund(visitor: Visitor): Promise<{ id: string; orderId: string }> {
  const orderId = await upiOrder(visitor);
  attempts = [{ payment_status: 'SUCCESS', payment_amount: 898 }];
  await verifyPayment(visitor, { orderId });
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  const [due] = await database().select().from(refunds).where(eq(refunds.status, 'due'));
  assert.ok(due);
  return { id: due.id, orderId };
}

test('a refund is sent to the order at Cashfree', async () => {
  const { id, orderId } = await dueRefund(await guest());
  refundStatus = 'PENDING';
  await payRefund(id);
  const sent = calls.find((c) => c.method === 'POST' && c.path === `/orders/${orderId}/refunds`);
  assert.partialDeepStrictEqual(sent?.body, { refund_amount: 898, refund_id: id.replaceAll('-', '') });
  const [done] = await database().select().from(refunds).where(eq(refunds.id, id));
  assert.partialDeepStrictEqual(done, { status: 'done', gatewayRefundId: 'cfr_1' });
});

test('a refund Cashfree rejects stays open', async () => {
  const { id } = await dueRefund(await guest());
  refundStatus = 'REJECTED';
  await assert.rejects(payRefund(id), failsWith('refund_refused'));
  const [left] = await database().select().from(refunds).where(eq(refunds.id, id));
  assert.equal(left?.status, 'failed');
});

test('a live shop never takes test money, and test keys work on a preview', () => {
  process.env.VERCEL = '1';
  process.env.VERCEL_ENV = 'preview';
  assert.equal(gateway()?.name, 'cashfree');
  process.env.VERCEL_ENV = 'production';
  assert.equal(gateway(), null);
  process.env.CASHFREE_ENV = 'production';
  assert.equal(gateway()?.name, 'cashfree');
});

test('an answer from Cashfree that makes no sense is its problem, not the customer’s', async () => {
  globalThis.fetch = async () => answer(200, { surprise: true });
  await assert.rejects(placeOrder(await guest(), basket({ paymentMethod: 'UPI' })), failsWith('payments_unavailable'));
});

/* ---- before an unpaid order is let go ---- */
async function runOut(visitor: Visitor, hoursOld = 1): Promise<string> {
  const orderId = await upiOrder(visitor);
  await database().update(orderRows).set({ holdUntil: new Date(Date.now() - 60_000), createdAt: new Date(Date.now() - hoursOld * 3_600_000) }).where(eq(orderRows.id, orderId));
  return orderId;
}
const row = async (orderId: string) => (await database().select().from(orderRows).where(eq(orderRows.id, orderId)))[0];

test('an order whose money arrived unnoticed is kept and marked paid, not cancelled', async () => {
  const visitor = await guest();
  const orderId = await runOut(visitor);
  attempts = [{ payment_status: 'SUCCESS', payment_amount: 898 }];
  assert.equal(await releaseExpired(), 0);
  assert.equal((await getOrder(visitor, orderId)).status, 'paid');
});

test('an order Cashfree has no money for is let go', async () => {
  const orderId = await runOut(await guest());
  assert.equal(await releaseExpired(), 1);
  assert.equal((await row(orderId))?.status, 'cancelled');
});

test('a payment still with the bank holds the order, and Cashfree is not asked again at once', async () => {
  const orderId = await runOut(await guest());
  attempts = [{ payment_status: 'PENDING', payment_amount: 898 }];
  assert.equal(await releaseExpired(), 0);
  const asked = calls.length;
  assert.equal(await releaseExpired(), 0);
  assert.equal(calls.length, asked);
  const order = await row(orderId);
  assert.equal(order?.status, 'pending_payment');
  assert.ok((order?.holdUntil?.getTime() ?? 0) > Date.now());
});

test('when Cashfree cannot be reached the order waits, and nothing breaks', async () => {
  const orderId = await runOut(await guest());
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal(await releaseExpired(), 0);
  assert.equal((await row(orderId))?.status, 'pending_payment');
});

test('copies are not held for ever: after a day the order is let go whatever the answer', async () => {
  const orderId = await runOut(await guest(), 25);
  attempts = [{ payment_status: 'PENDING', payment_amount: 898 }];
  assert.equal(await releaseExpired(), 1);
  assert.equal((await row(orderId))?.status, 'cancelled');
});
