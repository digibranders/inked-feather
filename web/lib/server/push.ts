/* Messages that appear on a customer's phone or computer, even when the shop is closed. They follow the emails about an order,
   and are an extra: whatever happens to them, the order and its email carry on.
   A device belongs to the session that turned messages on, so signing out ends them. */
import { and, asc, eq, gt, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { customerSessions, notices, orders, pushDevices, shipments } from '../../db/schema.ts';
import type { Tx } from './customer-auth.ts';
import type { Notice } from './customer-notices.ts';
import { encryptPush, isPushKey, vapidHeader } from './push-crypto.ts';

const DAY_SECONDS = 86_400;
const TIMEOUT_MS = 8000;

/* The address comes from the visitor, so only the services browsers really use are called: Chrome, Edge and Samsung, Firefox, Safari, Windows. */
const SERVICES = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
function isPushService(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password } = new URL(address);
  return protocol === 'https:' && !port && !username && !password && (SERVICES.includes(hostname) || hostname.endsWith('.notify.windows.com'));
}
export const DeviceInput = z.object({
  endpoint: z.string().max(2000).refine(isPushService),
  keys: z.object({ p256dh: z.string().max(200).refine(isPushKey), auth: z.string().max(100).refine((v) => Buffer.from(v, 'base64url').length === 16) }),
});

/* A browser has one address, and it goes with whoever used the browser last. */
export async function keepDevice(sessionId: string, { endpoint, keys }: z.infer<typeof DeviceInput>): Promise<void> {
  await database().transaction(async (tx) => {
    await tx.delete(pushDevices).where(or(eq(pushDevices.sessionId, sessionId), eq(pushDevices.endpoint, endpoint)));
    const fresh = { sessionId, endpoint, p256dh: keys.p256dh, auth: keys.auth };
    /* Two tabs may ask at the same moment. */
    await tx.insert(pushDevices).values(fresh).onConflictDoUpdate({ target: pushDevices.sessionId, set: fresh });
  });
}
export async function forgetDevice(sessionId: string): Promise<void> {
  await database().delete(pushDevices).where(eq(pushDevices.sessionId, sessionId));
}
export async function hasDevice(sessionId: string): Promise<boolean> {
  return (await database().select({ id: pushDevices.id }).from(pushDevices).where(eq(pushDevices.sessionId, sessionId))).length > 0;
}

/* ---- what is said ---- */
type Order = typeof orders.$inferSelect;
const longDay = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/* A locked phone shows these to anyone near it, so they never name the buyer, the books or the address.
   What customers have just done themselves is left out: they know. */
const SAY: Partial<Record<Notice, (order: Order, courier: string) => [title: string, body: string]>> = {
  payment_waiting: () => ['Your payment did not go through', 'We are holding your books for a short while. Tap to pay again.'],
  order_shipped: (o, courier) => ['Your order is on its way', [courier ? `With ${courier}.` : '', o.promisedBy ? `Arriving by ${longDay(o.promisedBy)}.` : ''].filter(Boolean).join(' ')],
  order_delivered: () => ['Your order was delivered', 'We hope you enjoy it.'],
  order_undelivered: () => ['Your order came back to us', 'The courier could not deliver it. Tap to see what happens next.'],
  order_cancelled: () => ['Your order was cancelled', 'Tap to see why.'],
  return_approved: () => ['Your return is approved', 'The courier will collect it from your address.'],
  return_rejected: () => ['We could not accept your return', 'Tap to see why.'],
  return_received: () => ['We have your returned book', 'We will tell you what happens next.'],
  return_replaced: () => ['Your replacement is on its way', 'A new copy has been sent.'],
  return_closed: () => ['Your return is closed', 'The book did not reach us.'],
  refunded: () => ['Your refund is on its way', 'Banks usually take 5 to 7 working days to show it.'],
};
const CANCELLED_BY_SHOP = ['shop', 'unpaid'];

/* Written down in the same step as the change it is about, once for each device of the buyer. */
export async function queuePush(tx: Tx, orderId: string, template: Notice): Promise<void> {
  if (!SAY[template]) return;
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order || (template === 'order_cancelled' && !CANCELLED_BY_SHOP.includes(order.cancelReason ?? ''))) return;
  const theirs = or(order.userId ? eq(customerSessions.userId, order.userId) : undefined, order.sessionId ? eq(customerSessions.id, order.sessionId) : undefined);
  if (!theirs) return;
  const devices = await tx.select({ id: pushDevices.id }).from(pushDevices).innerJoin(customerSessions, eq(customerSessions.id, pushDevices.sessionId))
    .where(and(theirs, gt(customerSessions.expiresAt, new Date())));
  if (devices.length) await tx.insert(notices).values(devices.map((d) => ({ channel: 'push' as const, recipient: d.id, template, orderId })));
}

/* ---- sending ---- */
type Waiting = typeof notices.$inferSelect;
/* Answers whether the browser is still there. */
async function deliver(notice: Waiting): Promise<void> {
  const db = database();
  const [device] = await db.select().from(pushDevices).where(eq(pushDevices.id, notice.recipient));
  const [order] = notice.orderId ? await db.select().from(orders).where(eq(orders.id, notice.orderId)) : [];
  const say = SAY[notice.template as Notice];
  /* Signed out, or turned off, since it was written down. */
  if (!device || !order || !say) return;
  const [parcel] = await db.select({ courier: shipments.courier }).from(shipments).where(eq(shipments.orderId, order.id)).orderBy(asc(shipments.shippedAt)).limit(1);
  const [title, body] = say(order, parcel?.courier ?? '');
  const response = await fetch(device.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Authorization: vapidHeader(device.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(DAY_SECONDS), Urgency: 'normal' },
    body: new Uint8Array(encryptPush(JSON.stringify({ title, body, tag: order.id, url: `/order/${order.id}` }), device)),
  });
  if (response.status === 404 || response.status === 410) await db.delete(pushDevices).where(eq(pushDevices.id, device.id));
  else if (!response.ok) throw new Error(`The push service answered ${response.status}`);
}

/* Each is marked before it goes, so two of these running together never send one twice. One that fails is not tried again: the email has the news. */
export async function sendWaitingPushes(orderId?: string): Promise<void> {
  const db = database();
  const waiting = and(eq(notices.channel, 'push'), eq(notices.status, 'waiting'));
  await db.update(notices).set({ status: 'failed', error: 'Too old to send' }).where(and(waiting, lt(notices.createdAt, new Date(Date.now() - DAY_SECONDS * 1000))));
  const claimed = await db.update(notices).set({ status: 'sent', sentAt: new Date() }).where(and(waiting, orderId ? eq(notices.orderId, orderId) : undefined)).returning();
  await Promise.all(claimed.map((notice) => deliver(notice).catch(async (error: unknown) => {
    await db.update(notices).set({ status: 'failed', sentAt: null, error: error instanceof Error ? error.message : String(error) }).where(eq(notices.id, notice.id));
  })));
}
