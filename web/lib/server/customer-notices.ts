/* Messages to customers, nearly all about an order. Each is written down in the same step as the change it is about, and sent afterwards,
   so an email that cannot be sent never stops an order and is never forgotten. */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { notices, orderLines, orders, payments, refunds, returns, shipments } from '../../db/schema.ts';
import { SITE_URL } from '../indexing.ts';
import type { Tx } from './customer-auth.ts';
import { money } from './customer-pricing.ts';
import { localMail, MailError, sendMail, type Mail } from './mail.ts';
import { queuePush, sendWaitingPushes } from './push.ts';
import { hashPrivate } from './secrets.ts';

export type Notice = 'order_confirmed' | 'payment_waiting' | 'order_shipped' | 'order_delivered' | 'order_undelivered' | 'order_cancelled'
 | 'review_request'
  | 'return_requested' | 'return_approved' | 'return_rejected' | 'return_received' | 'return_replaced' | 'return_closed' | 'refunded' | 'order_link';

/* Never taken from the request, whose address a stranger could make up. */
export const siteUrl = (): string => (localMail() ? process.env.LOCAL_SITE_URL ?? 'http://localhost:3100' : SITE_URL);

/* The key can be worked out again from the order, so every later email can carry the link. Only its hash is stored. */
export const orderKey = (orderId: string, requestKey: string): string => hashPrivate('order-link', orderId, requestKey);
export const orderLink = (orderId: string, requestKey: string): string => `${siteUrl()}/api/orders/open?order=${orderId}&key=${orderKey(orderId, requestKey)}`;

export async function queueNotice(tx: Tx, orderId: string, template: Notice): Promise<void> {
  const [order] = await tx.select({ email: orders.email }).from(orders).where(eq(orders.id, orderId));
  if (!order) return;
  await tx.insert(notices).values({ channel: 'email', recipient: order.email, template, orderId });
  await queuePush(tx, orderId, template);
}

const longDay = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const FORMAT = { hardcover: 'Hardcover', paperback: 'Paperback', ebook: 'E-book' };

async function write(tx: Tx, orderId: string, template: Notice): Promise<Omit<Mail, 'to'>> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error(`Order ${orderId} is gone`);
  const [lines, parcels, sentBack, paidBack] = [
    await tx.select().from(orderLines).where(eq(orderLines.orderId, orderId)),
    await tx.select().from(shipments).where(eq(shipments.orderId, orderId)).orderBy(asc(shipments.shippedAt)),
    await tx.select({ status: returns.status, reason: returns.rejectedReason, resolution: returns.resolution, replacementCourier: returns.replacementCourier, replacementTracking: returns.replacementTracking, title: orderLines.title, updatedAt: returns.updatedAt }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(eq(orderLines.orderId, orderId)).orderBy(asc(returns.updatedAt)),
    await tx.select({ amount: refunds.amountPaise, status: refunds.status }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(payments.orderId, orderId)).orderBy(asc(refunds.createdAt)),
  ];
  const latest = sentBack.at(-1);
  const book = latest ? latest.title : 'your book';
  const due = paidBack.filter((r) => r.status !== 'done').reduce((sum, r) => sum + r.amount, 0);
  const bought = lines.map((l) => `${l.title} (${FORMAT[l.format]}) x ${l.qty}: ${money(l.unitPaise * l.qty)}`).join('\n');
  const sums = [
    `Books: ${money(order.subtotalPaise)}`, ...(order.discountPaise ? [`Discount: -${money(order.discountPaise)}`] : []),
    ...(order.address ? [`Delivery: ${order.shippingPaise ? money(order.shippingPaise) : 'Free'}`] : []), `Total: ${money(order.totalPaise)} (${order.method === 'COD' ? 'cash on delivery' : 'paid online'})`,
  ].join('\n');
  const place = order.address ? `Delivering to:\n${[order.name, order.address.line1, order.address.line2, order.address.landmark, `${order.address.city}, ${order.address.state} ${order.address.pincode}`].filter(Boolean).join('\n')}` : '';
  const tracking = parcels.map((p) => `${p.courier}, tracking number ${p.tracking}${p.trackingUrl ? `\n${p.trackingUrl}` : ''}`).join('\n\n');
  const refundLine = due ? `Your refund of ${money(due)} ${order.method === 'COD' ? 'goes to your UPI ID or bank account' : 'goes back the way you paid'}. Banks usually take 5 to 7 working days.` : '';

  const ebookLine = lines.some((l) => l.format === 'ebook') ? `Your e-book is in your library. Sign in with ${order.email} to download it:\n${siteUrl()}/library` : '';

  const say: Record<Notice, [subject: string, ...paragraphs: string[]]> = {
    order_confirmed: [`Order ${orderId} is confirmed`, 'Thank you. We have your order.', bought, sums, ebookLine, order.promisedBy ? `Arriving by ${longDay(order.promisedBy)}.` : '', place],
    payment_waiting: [`Order ${orderId} is waiting for payment`, `The payment of ${money(order.totalPaise)} did not go through. If money left your account, your bank will return it.`, 'We are holding your books for a short while. Open your order to pay again.', bought],
    order_shipped: [`Order ${orderId} is on its way`, 'Your books have left our warehouse.', tracking, order.promisedBy ? `Arriving by ${longDay(order.promisedBy)}.` : '', order.method === 'COD' ? `Please keep ${money(order.totalPaise)} ready for the courier.` : '', bought],
    order_delivered: [`Order ${orderId} was delivered`, 'Your books have arrived. We hope you enjoy them.', 'If something is wrong, you can ask for a return from your order within 7 days.', bought],
    review_request: [`How was ${lines.length === 1 ? lines[0]?.title ?? 'your book' : 'your order'}?`, `You have had ${lines.length === 1 ? lines[0]?.title ?? 'your book' : 'your books'} for a week now. Would you write a short review? It helps other readers choose.`, `Open your order below and choose the book. If you are asked to sign in, use ${order.email}.`],
    order_undelivered: [`Order ${orderId} came back to us`, 'The courier could not deliver your books, so they came back to our warehouse.', refundLine, 'You can place the order again, or write to us if you need help.'],
    order_cancelled: [`Order ${orderId} is cancelled`, 'Your order has been cancelled.', order.cancelReason === 'shop' && order.cancelNote ? `Reason: ${order.cancelNote}` : '', refundLine || 'Nothing is owed on it.', bought],
    return_requested: [`We have your return request for order ${orderId}`, `You asked to return ${book}. We will check it and write to you with the next step.`],
    return_approved: [`Your return for order ${orderId} is approved`, `Please pack ${book} well. The courier will collect it from your address.`],
    return_rejected: [`About your return for order ${orderId}`, `We are not able to accept the return of ${book}.`, latest?.reason ?? ''],
    return_received: [`We have your returned book from order ${orderId}`, `${book} has reached us.`, latest?.resolution === 'replacement' ? 'We will send your replacement and write to you when it is on its way.' : refundLine],
    return_replaced: [`Your replacement for order ${orderId} is on its way`, `A new copy of ${book} has left our warehouse.`, latest?.replacementTracking ? `${latest.replacementCourier}, tracking number ${latest.replacementTracking}` : ''],
    return_closed: [`Your return for order ${orderId} is closed`, `${book} did not reach us, so we have closed this return and nothing is refunded.`, 'If you have already sent it, write to us and we will look into it.'],
    refunded: [`Your refund for order ${orderId} is on its way`, `We have sent ${money(paidBack.filter((r) => r.status === 'done').at(-1)?.amount ?? 0)} back to you.`, 'Banks usually take 5 to 7 working days to show it.'],
    order_link: [`Your link to order ${orderId}`, 'You asked to see this order.', 'If it was not you, you can ignore this email.'],
  };
  const [subject, ...paragraphs] = say[template];
  const text = [`Hello ${order.name.split(' ')[0]},`, ...paragraphs, `See your order:\n${orderLink(orderId, order.requestKey)}`, 'This link opens your order without signing in, so please keep it to yourself.', 'Inked Feather'];
  return { subject, text: text.filter(Boolean).join('\n\n') };
}

/* How long a message keeps trying while the email company is busy or down. */
const KEEP_TRYING_MS = 24 * 60 * 60 * 1000;

/* Sends whatever is waiting. Two of these running together never send the same message twice. */
export async function sendWaitingNotices(orderId?: string, alsoFailed = false): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const states = alsoFailed ? (['waiting', 'failed'] as const) : (['waiting'] as const);
  const waiting = await database().select({ id: notices.id }).from(notices)
    .where(and(inArray(notices.status, [...states]), eq(notices.channel, 'email'), orderId ? eq(notices.orderId, orderId) : undefined)).orderBy(asc(notices.createdAt)).limit(100);
  for (const { id } of waiting) {
    await database().transaction(async (tx) => {
      const [notice] = await tx.select().from(notices).where(and(eq(notices.id, id), inArray(notices.status, [...states]))).for('update', { skipLocked: true });
      if (!notice) return;
      const { orderId: about, recipient: to, subject, body } = notice;
      try {
        /* A message with its own words is sent as it is. One about an order is written now, from the order. */
        if (subject && body) await sendMail({ to, subject, text: body });
        else if (about) await sendMail({ to, ...(await tx.transaction((inner) => write(inner, about, notice.template as Notice))) });
        else throw new Error('This message has no words and no order');
        await tx.update(notices).set({ status: 'sent', sentAt: sql`now()`, error: null }).where(eq(notices.id, id));
        result.sent += 1;
      } catch (error) {
        const again = error instanceof MailError && error.temporary && Date.now() - notice.createdAt.getTime() < KEEP_TRYING_MS;
        await tx.update(notices).set({ status: again ? 'waiting' : 'failed', error: error instanceof Error ? error.message : String(error) }).where(eq(notices.id, id));
        result.failed += 1;
      }
    });
  }
  await sendWaitingPushes(orderId);
  return result;
}
