/* Online payments. A gateway is a small set of functions. Cashfree (cashfree.ts) is the real one; the test one below is for
   this computer only. */
import { createHmac } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { gatewayEvents, orders, payments, refunds, returns } from '../../db/schema.ts';
import type { Tx, Visitor } from './customer-auth.ts';
import { cashfreeGateway, cashfreeKeys, type CashfreeMode } from './cashfree.ts';
import { queueNotice } from './customer-notices.ts';
import { alertAboutOrder } from './staff-alerts.ts';
import { rupees } from './customer-pricing.ts';
import { ApiError } from './errors.ts';
import { issueInvoice } from './invoice-make.ts';
import { localMail } from './mail.ts';
import { addEvent, getOrder, lockOrder, owePaymentBack, ownOrder, tellPaymentWaiting, type Also, type CustomerOrder } from './orders.ts';
import { hashPrivate, sameHash } from './secrets.ts';

export interface GatewayEvent {
  id: string;
  type: 'payment.captured' | 'payment.failed' | 'other';
  name: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  amountPaise: number;
  failure: string;
}
export interface NewGatewayOrder {
  orderId: string;
  amountPaise: number;
  method: 'UPI' | 'Card' | 'COD';
  buyer: { name: string; email: string; phone: string };
  /* When the copies held for this order are let go. */
  expiresAt: Date | null;
}
/* "unproven" means the browser's claim was not signed; "unpaid" means the gateway has taken no money. */
export type Confirmation = { status: 'paid'; gatewayPaymentId: string } | { status: 'pending' | 'unpaid' | 'unproven' };
export interface Gateway {
  name: 'test' | 'cashfree';
  mode?: CashfreeMode;
  /* The session opens the gateway's own payment window. */
  createOrder: (order: NewGatewayOrder) => Promise<{ gatewayOrderId: string; sessionId?: string }>;
  resume: (gatewayOrderId: string) => Promise<{ sessionId?: string }>;
  /* Whether the order has really been paid, whatever the customer's browser says. */
  confirm: (check: { gatewayOrderId: string; amountPaise: number; gatewayPaymentId: string; signature: string }) => Promise<Confirmation>;
  /* A message sent straight to our server. Null when its signature is wrong. */
  readEvent: (body: string, signature: string, timestamp: string) => GatewayEvent | null;
  /* The key makes asking twice for the same refund send it once. */
  refund: (refund: { gatewayOrderId: string; gatewayPaymentId: string; amountPaise: number; key: string }) => Promise<{ gatewayRefundId: string }>;
}

/* ---- the test gateway: for this computer only. It takes no money ---- */
const testSecret = (): string => hashPrivate('test-gateway');
const signed = (text: string): string => createHmac('sha256', testSecret()).update(text).digest('hex');
const TestEvent = z.object({
  id: z.string().min(1), type: z.string(), gatewayOrderId: z.string(), gatewayPaymentId: z.string(), amountPaise: z.number().int(), failure: z.string().catch(''),
});

const testGateway: Gateway = {
  name: 'test',
  createOrder: async () => ({ gatewayOrderId: `test_order_${crypto.randomUUID().replaceAll('-', '')}` }),
  resume: async () => ({}),
  confirm: async ({ gatewayOrderId, gatewayPaymentId, signature }) => (gatewayPaymentId && sameHash(signed(`${gatewayOrderId}|${gatewayPaymentId}`), signature) ? { status: 'paid', gatewayPaymentId } : { status: 'unproven' }),
  readEvent: (body, signature) => {
    if (!sameHash(signed(body), signature)) return null;
    const event = TestEvent.parse(JSON.parse(body));
    return { ...event, name: event.type, type: event.type === 'payment.captured' || event.type === 'payment.failed' ? event.type : 'other' };
  },
  refund: async ({ key }) => ({ gatewayRefundId: `test_refund_${key}` }),
};

/* Cashfree when its keys are set, otherwise the test gateway on this computer. A live server with no keys takes cash on
   delivery only, and the live shop never runs on test keys, which would hand out books for money that does not exist. */
export function gateway(): Gateway | null {
  const keys = cashfreeKeys();
  if (!keys) return localMail() ? testGateway : null;
  return process.env.VERCEL_ENV === 'production' && keys.mode !== 'production' ? null : cashfreeGateway(keys);
}
export const onlinePayments = (): boolean => gateway() !== null;

export function needGateway(): Gateway {
  const found = gateway();
  if (!found) throw new ApiError('payments_unavailable', 'Online payment is not available right now. Please choose cash on delivery.', 503);
  return found;
}

/* ---- starting and trying again ---- */
export interface PaymentStart { gateway: Gateway['name']; gatewayOrderId: string; amount: number; method: 'UPI' | 'Card' | 'COD'; sessionId?: string; mode?: CashfreeMode }

/* The same payment is used however often it is tried, so an order can never be paid for twice. */
export async function startPayment(visitor: Visitor, orderId: string): Promise<PaymentStart> {
  const own = await ownOrder(database(), visitor, orderId);
  const { name, mode, createOrder, resume } = needGateway();
  const fresh = await getOrder(visitor, orderId);
  if (!fresh.can.pay) throw new ApiError('not_payable', fresh.status === 'cancelled' ? 'This order was cancelled, so it cannot be paid for. Please order again.' : 'This order has already been paid for.', 409);
  const start = (gatewayOrderId: string, sessionId?: string): PaymentStart => ({ gateway: name, gatewayOrderId, amount: rupees(own.totalPaise), method: own.method, ...(sessionId ? { sessionId, mode } : {}) });
  const find = async (db: Tx | ReturnType<typeof database>): Promise<string | null> => (await db.select({ id: payments.gatewayOrderId }).from(payments).where(eq(payments.orderId, orderId)).orderBy(desc(payments.createdAt)).limit(1))[0]?.id ?? null;
  const already = await find(database());
  if (already) return start(already, (await resume(already)).sessionId);
  const buyer = { name: own.name, email: own.email, phone: own.phone };
  const { gatewayOrderId, sessionId } = await createOrder({ orderId, amountPaise: own.totalPaise, method: own.method, buyer, expiresAt: own.holdUntil });
  return database().transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const raced = await find(tx);
    if (raced) return start(raced, sessionId);
    await tx.insert(payments).values({ orderId, gatewayOrderId, status: 'created', amountPaise: own.totalPaise });
    return start(gatewayOrderId, sessionId);
  });
}

/* ---- before an unpaid order is let go ---- */

/* Copies are never held longer than this, whatever the gateway says. Money that arrives later is owed back. */
const LONGEST_HOLD_MS = 24 * 60 * 60 * 1000;

/* Money can arrive without us hearing: the customer closed the page and the gateway's message was lost. So the gateway is
   asked first. "asked" tells the caller a request was made, because a customer may be waiting on it. */
export async function settleExpired(orderId: string, mayAsk: boolean): Promise<{ verdict: 'release' | 'keep' | 'paid'; asked: boolean }> {
  const [found] = await database().select({ payment: payments, orderedAt: orders.createdAt }).from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId)).where(eq(payments.orderId, orderId)).orderBy(desc(payments.createdAt)).limit(1);
  const ask = gateway();
  const gatewayOrderId = found?.payment.gatewayOrderId;
  if (!found || !gatewayOrderId || !ask) return { verdict: 'release', asked: false };
  if (!mayAsk) return { verdict: 'keep', asked: false };
  const tooOld = Date.now() - found.orderedAt.getTime() > LONGEST_HOLD_MS;
  try {
    const result = await ask.confirm({ gatewayOrderId, amountPaise: found.payment.amountPaise, gatewayPaymentId: '', signature: '' });
    if (result.status === 'paid') {
      await database().transaction((tx) => paymentWentThrough(tx, gatewayOrderId, result.gatewayPaymentId));
      return { verdict: 'paid', asked: true };
    }
    return { verdict: result.status === 'pending' && !tooOld ? 'keep' : 'release', asked: true };
  } catch (error) {
    console.error(`Could not ask the gateway about order ${orderId}:`, error);
    return { verdict: tooOld ? 'release' : 'keep', asked: true };
  }
}

/* ---- what happened to a payment ---- */

/* The order's row is taken first, everywhere, and then the payment's. */
async function lockPayment(tx: Tx, gatewayOrderId: string) {
  const [found] = await tx.select({ orderId: payments.orderId }).from(payments).where(eq(payments.gatewayOrderId, gatewayOrderId));
  if (!found) return null;
  const order = await lockOrder(tx, found.orderId);
  const [payment] = await tx.select().from(payments).where(eq(payments.gatewayOrderId, gatewayOrderId)).for('update');
  return payment ? { order, payment } : null;
}

async function paymentWentThrough(tx: Tx, gatewayOrderId: string, gatewayPaymentId: string): Promise<void> {
  const found = await lockPayment(tx, gatewayOrderId);
  if (!found || !['created', 'failed'].includes(found.payment.status)) return;
  const { order, payment } = found;
  await tx.update(payments).set({ status: 'paid', gatewayPaymentId, failure: null }).where(eq(payments.id, payment.id));
  if (order.status !== 'pending_payment') return owePaymentBack(tx, order);
  await tx.update(orders).set({ status: 'paid', holdUntil: null }).where(eq(orders.id, order.id));
  /* A download is handed over now. Printed books get their invoice when they are packed. */
  if (!order.address) await issueInvoice(tx, order);
  await addEvent(tx, order.id, 'paid');
  await queueNotice(tx, order.id, 'order_confirmed');
  await alertAboutOrder(tx, order.id, 'staff_new_order');
}

async function paymentFailed(tx: Tx, gatewayOrderId: string, failure: string): Promise<void> {
  const found = await lockPayment(tx, gatewayOrderId);
  if (!found || !['created', 'failed'].includes(found.payment.status)) return;
  await tx.update(payments).set({ status: 'failed', failure }).where(eq(payments.id, found.payment.id));
  if (found.order.status !== 'pending_payment') return;
  await addEvent(tx, found.order.id, 'payment_failed', failure);
  await tellPaymentWaiting(tx, found.order);
}

const Proof = z.object({ orderId: z.string(), gatewayPaymentId: z.string().max(200).catch(''), signature: z.string().max(200).catch('') });

/* The browser says it has paid. It is believed only if the gateway agrees about this very order. */
export async function verifyPayment(visitor: Visitor, input: unknown): Promise<CustomerOrder> {
  const refused = (): ApiError => new ApiError('bad_signature', 'We could not confirm that payment.');
  const parsed = Proof.safeParse(input);
  if (!parsed.success) throw refused();
  const { orderId, gatewayPaymentId, signature } = parsed.data;
  await ownOrder(database(), visitor, orderId);
  const [payment] = await database().select().from(payments).where(eq(payments.orderId, orderId)).orderBy(desc(payments.createdAt)).limit(1);
  const gatewayOrderId = payment?.gatewayOrderId;
  if (!gatewayOrderId) throw refused();
  const result = await needGateway().confirm({ gatewayOrderId, amountPaise: payment.amountPaise, gatewayPaymentId, signature });
  if (result.status !== 'paid') {
    if (result.status === 'unproven') throw refused();
    if (result.status === 'pending') throw new ApiError('payment_pending', 'Your bank has not confirmed the payment yet. We will email you when it does, so please do not pay again.', 409);
    throw new ApiError('payment_failed', 'The payment was not completed. If money left your account, it will show on your order shortly.', 402);
  }
  const paidWith = result.gatewayPaymentId;
  await database().transaction((tx) => paymentWentThrough(tx, gatewayOrderId, paidWith));
  return getOrder(visitor, orderId);
}

/* The gateway tells our server directly, perhaps more than once. The message is noted in the same step as what it changes,
   so a repeat does nothing and a failure half way is tried again. */
export async function handleGatewayEvent(body: string, signature: string, timestamp = ''): Promise<{ handled: boolean }> {
  const event = needGateway().readEvent(body, signature, timestamp);
  if (!event) throw new ApiError('bad_signature', 'The signature is wrong.', 401);
  return database().transaction(async (tx) => {
    const noted = await tx.insert(gatewayEvents).values({ id: event.id, type: event.name, body: JSON.parse(body) as unknown, handledAt: new Date() }).onConflictDoNothing().returning({ id: gatewayEvents.id });
    if (!noted.length) return { handled: false };
    if (event.type === 'other') return { handled: true };
    const [payment] = await tx.select({ amountPaise: payments.amountPaise }).from(payments).where(eq(payments.gatewayOrderId, event.gatewayOrderId));
    if (!payment || payment.amountPaise !== event.amountPaise) {
      console.error(`Gateway message ${event.id} does not match any payment of ours`);
      return { handled: false };
    }
    if (event.type === 'payment.captured') await paymentWentThrough(tx, event.gatewayOrderId, event.gatewayPaymentId);
    else await paymentFailed(tx, event.gatewayOrderId, event.failure);
    return { handled: true };
  });
}

const Charge = z.object({ orderId: z.string(), outcome: z.enum(['success', 'failure']), late: z.boolean().optional() });

/* Stands in for the gateway's own window: the customer picks what happens, then our server and their browser are both told. */
export async function testCharge(visitor: Visitor, input: unknown): Promise<{ gatewayPaymentId: string; signature: string }> {
  const { orderId, outcome, late } = Charge.parse(input);
  const own = await ownOrder(database(), visitor, orderId);
  if (needGateway().name !== 'test') throw new ApiError('payments_unavailable', 'The test payment is not available here.', 503);
  if (own.status !== 'pending_payment' && !late) throw new ApiError('not_payable', 'This order is not waiting for a payment.', 409);
  const [payment] = await database().select().from(payments).where(eq(payments.orderId, orderId)).orderBy(desc(payments.createdAt)).limit(1);
  if (!payment?.gatewayOrderId) throw new ApiError('not_payable', 'This order has no online payment to make.', 409);
  const gatewayPaymentId = `test_pay_${crypto.randomUUID().replaceAll('-', '')}`;
  const failure = outcome === 'failure' ? 'The bank declined the payment' : '';
  const body = JSON.stringify({ id: `test_event_${crypto.randomUUID()}`, type: failure ? 'payment.failed' : 'payment.captured', gatewayOrderId: payment.gatewayOrderId, gatewayPaymentId, amountPaise: payment.amountPaise, failure });
  await handleGatewayEvent(body, signed(body));
  if (failure) throw new ApiError('payment_failed', 'The payment did not go through. You have not been charged.', 402);
  return { gatewayPaymentId, signature: signed(`${payment.gatewayOrderId}|${gatewayPaymentId}`) };
}

/* ---- sending money back: for staff ---- */

/* The gateway is asked outside the transaction. If we stop before noting its answer, asking again sends nothing twice. Cash on
   delivery has no gateway: staff send that by UPI or bank transfer first, and this records it. */
export async function payRefund(refundId: string, staffId: string | null = null, { reference = null, also }: { reference?: string | null; also?: Also } = {}): Promise<void> {
  const [found] = await database().select({ refund: refunds, payment: payments }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(refunds.id, refundId));
  if (!found) throw new ApiError('not_found', 'We could not find that refund.', 404);
  const { refund, payment } = found;
  if (refund.status === 'done') throw new ApiError('wrong_step', 'This refund has already been sent.', 409);
  await database().update(refunds).set({ status: 'sent', staffId }).where(and(eq(refunds.id, refundId), inArray(refunds.status, ['due', 'failed'])));
  let gatewayRefundId: string | null = null;
  if (payment.gatewayPaymentId) {
    try {
      ({ gatewayRefundId } = await needGateway().refund({ gatewayOrderId: payment.gatewayOrderId ?? '', gatewayPaymentId: payment.gatewayPaymentId, amountPaise: refund.amountPaise, key: refund.id }));
    } catch (error) {
      await database().update(refunds).set({ status: 'failed' }).where(and(eq(refunds.id, refundId), eq(refunds.status, 'sent')));
      throw error;
    }
  }
  await database().transaction(async (tx) => {
    await lockOrder(tx, payment.orderId);
    const done = await tx.update(refunds).set({ status: 'done', gatewayRefundId, reference }).where(and(eq(refunds.id, refundId), inArray(refunds.status, ['sent', 'failed']))).returning({ id: refunds.id });
    /* Said out loud, because someone sending cash back by hand must not think their own transfer was the one recorded. */
    if (!done.length) throw new ApiError('wrong_step', 'This refund has just been recorded by someone else. Reload the page.', 409);
    const [sum] = await tx.select({ paise: sql<number>`coalesce(sum(${refunds.amountPaise}), 0)::int` }).from(refunds).where(and(eq(refunds.paymentId, payment.id), eq(refunds.status, 'done')));
    await tx.update(payments).set({ status: (sum?.paise ?? 0) >= payment.amountPaise ? 'refunded' : 'part_refunded' }).where(eq(payments.id, payment.id));
    if (refund.returnId) {
      await tx.update(returns).set({ status: 'refunded' }).where(eq(returns.id, refund.returnId));
      await addEvent(tx, payment.orderId, 'return:refunded', refund.returnId, staffId);
    }
    await addEvent(tx, payment.orderId, 'refund:done', String(refund.amountPaise), staffId);
    await queueNotice(tx, payment.orderId, 'refunded');
    await also?.(tx);
  });
}
