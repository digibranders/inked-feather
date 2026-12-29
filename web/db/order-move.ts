/* Stands in for the warehouse and the courier while there is no admin screen for them. For a database on this computer only.
   npm run order:move -- IF-10500 packed | shipped [courier] [tracking number] [link] | delivered | rto
   npm run order:move -- IF-10500 return approved | rejected <reason> | received
   npm run order:move -- IF-10500 refund */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import { moveOrder, moveReturn, type NextReturnStep, type NextStep } from '../lib/server/orders.ts';
import { payRefund } from '../lib/server/payments.ts';
import { closeDatabase, database } from './client.ts';
import { orderLines, orders, payments, refunds, returns } from './schema.ts';
import { assertLocal } from './seed.ts';

const STEPS: readonly NextStep[] = ['packed', 'shipped', 'delivered', 'rto'];
const RETURN_STEPS: readonly NextReturnStep[] = ['approved', 'rejected', 'received'];
const HELP = 'Use: npm run order:move -- IF-10500 packed | shipped [courier] [tracking] [link] | delivered | rto | return approved | return rejected <reason> | return received | refund';

async function moveOpenReturns(orderId: string, step: string | undefined, reason: string): Promise<void> {
  const to = RETURN_STEPS.find((s) => s === step);
  if (!to) throw new Error(HELP);
  const from = to === 'received' ? 'approved' : 'requested';
  const open = await database().select({ id: returns.id }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(and(eq(orderLines.orderId, orderId), eq(returns.status, from))).orderBy(asc(returns.createdAt));
  if (!open.length) throw new Error(`${orderId} has no return that can become ${to}.`);
  for (const { id } of open) await moveReturn(id, to, { reason });
}

async function sendRefunds(orderId: string): Promise<void> {
  const due = await database().select({ id: refunds.id }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(and(eq(payments.orderId, orderId), inArray(refunds.status, ['due', 'failed'])));
  if (!due.length) throw new Error(`${orderId} has no refund waiting.`);
  for (const { id } of due) await payRefund(id);
}

async function run([orderId = '', step = '', ...rest]: string[]): Promise<void> {
  assertLocal();
  const [order] = await database().select({ id: orders.id }).from(orders).where(eq(orders.id, orderId.toUpperCase()));
  if (!order) throw new Error(`There is no order ${orderId || 'given'}. ${HELP}`);
  const next = STEPS.find((s) => s === step);
  if (step === 'return') await moveOpenReturns(order.id, rest[0], rest.slice(1).join(' '));
  else if (step === 'refund') await sendRefunds(order.id);
  else if (next === 'shipped') {
    const [courier = 'Test courier', tracking = `TEST${Date.now()}`, trackingUrl] = rest;
    await moveOrder(order.id, next, { courier, tracking, ...(trackingUrl ? { trackingUrl } : {}) });
  } else if (next) await moveOrder(order.id, next);
  else throw new Error(HELP);
  await sendWaitingNotices(order.id);
  console.log(`${order.id}: ${[step, ...rest].join(' ')} done. The email, if there is one, is at http://localhost:3100/dev/mail`);
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
