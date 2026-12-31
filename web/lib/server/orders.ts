/* Orders after they are placed: who may see one, and every change of status. The shop, the admin and the scheduled job all
   change orders through this file, so stock, refunds, the timeline and the emails always follow. */
import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { database, type Database } from '../../db/client.ts';
import { invoices, notices, orderEvents, orderLines, orders, payments, refunds, returns, shipments, stock } from '../../db/schema.ts';
import { claimOrders, countOnly, type Tx, type Visitor } from './customer-auth.ts';
import { readPerson, refuse, type Address, type Fields } from './customer-details.ts';
import { orderKey, orderLink, queueNotice, sendWaitingNotices } from './customer-notices.ts';
import { alertAboutOrder } from './staff-alerts.ts';
import { rupees, type Format } from './customer-pricing.ts';
import { copiesOf, moveCopies, lockShelves } from './customer-stock.ts';
import { ApiError } from './errors.ts';
import { creditOrder, creditReturn, issueInvoice, paidForLine } from './invoice-make.ts';
import { hiddenRefundTo, readRefundTo } from './refund-to.ts';
import { hashToken, sameHash } from './secrets.ts';
import { settleExpired } from './payments.ts';

type Reader = Database | Tx;
type OrderRow = typeof orders.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
export type OrderStatus = OrderRow['status'];
export type ReturnStatus = typeof returns.$inferSelect['status'];

const DAY = 86_400_000;
export const RETURN_DAYS = 7;
const CANCELLABLE: readonly OrderStatus[] = ['pending_payment', 'confirmed', 'paid', 'packed'];
export const CANCEL_REASONS: Readonly<Record<string, string>> = {
  delayed: 'Delivery is taking too long', wrong_format: 'Wrong book or format ordered', duplicate: 'Duplicate order',
  not_needed: 'Book not required anymore', payment: 'Cash or payment issue', mistake: 'Ordered by mistake',
  address: 'Want to change the delivery address',
};
/* Reasons the shop itself gives. A customer cannot choose these. */
const OWN_REASONS: Readonly<Record<string, string>> = { unpaid: 'The payment was not completed in time', replaced: 'Replaced by a newer order', shop: 'Cancelled by Inked Feather' };
export const cancelLabel = (key: string): string => label(CANCEL_REASONS, key) || label(OWN_REASONS, key);
export const returnLabel = (key: string): string => label(RETURN_REASONS, key);
export const RETURN_REASONS: Readonly<Record<string, string>> = {
  damaged: 'It arrived damaged', wrong_book: 'Wrong book sent', not_as_described: 'Not as described', changed_mind: 'I changed my mind', other: 'Something else',
};
const label = (list: Readonly<Record<string, string>>, key: string): string => (Object.hasOwn(list, key) ? list[key] ?? '' : '');

const orderMissing = (): ApiError => new ApiError('not_found', 'We could not find that order.', 404);
const wrongStep = (message: string): ApiError => new ApiError('wrong_step', message, 409);

/* Something more to save in the same step as a change, such as who in the shop did it. */
export type Also = (tx: Tx) => Promise<void>;

/* ---- the timeline ---- */
export async function addEvent(tx: Tx, orderId: string, status: string, note = '', staffId: string | null = null): Promise<void> {
  /* The clock, not the start of the transaction, so two steps in one go keep their order. */
  await tx.insert(orderEvents).values({ orderId, status, note, staffId, createdAt: sql`clock_timestamp()` });
}

/* ---- who may see an order: the account it belongs to, the browser it was placed in, or a holder of its secret link ---- */
function belongsTo(visitor: Visitor): SQL | undefined {
  const ways: SQL[] = [];
  if (visitor.userId) ways.push(eq(orders.userId, visitor.userId));
  if (visitor.sessionId) ways.push(eq(orders.sessionId, visitor.sessionId));
  if (visitor.links.length) ways.push(inArray(orders.accessHash, visitor.links));
  return ways.length ? or(...ways) : undefined;
}

export async function ownOrder(db: Reader, visitor: Visitor, orderId: string): Promise<OrderRow> {
  const mine = belongsTo(visitor);
  const [order] = mine ? await db.select().from(orders).where(and(eq(orders.id, orderId), mine)) : [];
  if (!order) throw orderMissing();
  return order;
}

/* Taking the row makes every other change to the same order wait its turn. */
export async function lockOrder(tx: Tx, orderId: string): Promise<OrderRow> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!order) throw orderMissing();
  return order;
}

/* ---- what the customer sees, in rupees ---- */
export interface CustomerOrder {
  id: string; status: OrderStatus; createdAt: string;
  lines: { bookId: string; title: string; format: Format; qty: number; unit: number; total: number; warehouseId: string | null }[];
  subtotal: number; shipping: number; discount: number; total: number; coupon: string;
  contact: { name: string; email: string; phone: string }; address: Address | null;
  payment: { method: 'UPI' | 'Card' | 'COD'; status: 'cash_on_delivery' | 'pending' | 'failed' | 'paid' };
  events: { status: string; at: string }[];
  promisedBy: string | null; holdUntil: string | null;
  shipments: { courier: string; tracking: string; url: string | null; warehouseId: string; shippedAt: string; deliveredAt: string | null }[];
  cancellation: { reason: string; reasonLabel: string; note: string } | null;
  refund: { amount: number; status: 'due' | 'done' } | null;
  /* notify: this browser can be sent messages about it. A holder of the secret link alone cannot. */
  can: { cancel: boolean; pay: boolean; notify?: boolean };
  /* True once there is an invoice to open. */
  invoice: boolean;
}

/* Steps the customer is shown. Anything else on the timeline is for staff. */
const SHOWN = new Set<string>(['pending_payment', 'payment_failed', 'confirmed', 'paid', 'packed', 'shipped', 'delivered', 'rto', 'cancelled', 'refund:done']);

function paymentState(order: OrderRow, paid: PaymentRow | undefined): CustomerOrder['payment']['status'] {
  if (order.method === 'COD') return order.status === 'delivered' ? 'paid' : 'cash_on_delivery';
  if (!paid || paid.status === 'created') return 'pending';
  return paid.status === 'failed' ? 'failed' : 'paid';
}

export async function viewOrders(db: Reader, rows: OrderRow[]): Promise<CustomerOrder[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  /* One after another, because a transaction has a single connection. */
  const lines = await db.select().from(orderLines).where(inArray(orderLines.orderId, ids));
  const events = await db.select().from(orderEvents).where(inArray(orderEvents.orderId, ids)).orderBy(asc(orderEvents.createdAt));
  const paid = await db.select().from(payments).where(inArray(payments.orderId, ids)).orderBy(asc(payments.createdAt));
  const back = await db.select({ orderId: payments.orderId, amount: refunds.amountPaise, status: refunds.status }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(inArray(payments.orderId, ids));
  const parcels = await db.select().from(shipments).where(inArray(shipments.orderId, ids)).orderBy(asc(shipments.shippedAt));
  const billed = new Set((await db.select({ orderId: invoices.orderId }).from(invoices).where(inArray(invoices.orderId, ids))).map((i) => i.orderId));
  const opened = new Set(lines.filter((l) => l.downloadedAt).map((l) => l.orderId));

  return rows.map((o) => {
    const refunded = back.filter((r) => r.orderId === o.id);
    return {
      id: o.id, status: o.status, createdAt: o.createdAt.toISOString(),
      lines: lines.filter((l) => l.orderId === o.id).map((l) => ({ bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unit: rupees(l.unitPaise), total: rupees(l.unitPaise * l.qty), warehouseId: l.warehouseId })),
      subtotal: rupees(o.subtotalPaise), shipping: rupees(o.shippingPaise), discount: rupees(o.discountPaise), total: rupees(o.totalPaise), coupon: o.offerCode ?? '',
      contact: { name: o.name, email: o.email, phone: o.phone }, address: o.address,
      payment: { method: o.method, status: paymentState(o, paid.filter((p) => p.orderId === o.id).at(-1)) },
      events: events.filter((e) => e.orderId === o.id && SHOWN.has(e.status)).map((e) => ({ status: e.status, at: e.createdAt.toISOString() })),
      promisedBy: o.promisedBy, holdUntil: o.status === 'pending_payment' ? o.holdUntil?.toISOString() ?? null : null,
      shipments: parcels.filter((p) => p.orderId === o.id).map((p) => ({ courier: p.courier, tracking: p.tracking, url: p.trackingUrl, warehouseId: p.warehouseId, shippedAt: p.shippedAt.toISOString(), deliveredAt: p.deliveredAt?.toISOString() ?? null })),
      cancellation: o.status === 'cancelled' && o.cancelReason ? { reason: o.cancelReason, reasonLabel: cancelLabel(o.cancelReason), note: o.cancelNote ?? '' } : null,
      refund: refunded.length ? { amount: rupees(refunded.reduce((sum, r) => sum + r.amount, 0)), status: refunded.every((r) => r.status === 'done') ? 'done' : 'due' } : null,
      can: { cancel: CANCELLABLE.includes(o.status) && !opened.has(o.id), pay: o.status === 'pending_payment' },
      invoice: billed.has(o.id),
    };
  });
}

async function viewOne(db: Reader, order: OrderRow): Promise<CustomerOrder> {
  const [view] = await viewOrders(db, [order]);
  if (!view) throw orderMissing();
  return view;
}

export async function getOrder(visitor: Visitor, orderId: string): Promise<CustomerOrder> {
  const order = await ownOrder(database(), visitor, orderId);
  if (order.status === 'pending_payment' && order.holdUntil && order.holdUntil <= new Date()) {
    await releaseExpired();
    return viewOne(database(), await ownOrder(database(), visitor, orderId));
  }
  const view = await viewOne(database(), order);
  const theirs = (visitor.userId !== null && order.userId === visitor.userId) || (visitor.sessionId !== null && order.sessionId === visitor.sessionId);
  return { ...view, can: { ...view.can, notify: theirs } };
}

const MOST_LISTED = 200;
export async function listOrders(visitor: Visitor): Promise<CustomerOrder[]> {
  if (!visitor.userId) throw new ApiError('auth_required', 'Sign in to see your orders.', 401);
  const db = database();
  await claimOrders(db, visitor.userId, visitor.sessionId);
  return viewOrders(db, await db.select().from(orders).where(eq(orders.userId, visitor.userId)).orderBy(desc(orders.createdAt)).limit(MOST_LISTED));
}

/* ---- money owed back ---- */

/* Never more than was paid. Cash on delivery owes nothing unless the books were delivered and came back. */
async function oweRefund(tx: Tx, orderId: string, amountPaise: number, returnId: string | null = null): Promise<void> {
  const [payment] = await tx.select().from(payments).where(and(eq(payments.orderId, orderId), inArray(payments.status, ['paid', 'part_refunded', 'cash_due', 'cash_received']))).orderBy(desc(payments.createdAt)).limit(1);
  if (!payment) return;
  const [before] = await tx.select({ total: sql<number>`coalesce(sum(${refunds.amountPaise}), 0)::int` }).from(refunds).where(eq(refunds.paymentId, payment.id));
  const amount = Math.min(amountPaise, payment.amountPaise - (before?.total ?? 0));
  if (amount <= 0) return;
  await tx.insert(refunds).values({ paymentId: payment.id, returnId, amountPaise: amount, status: 'due' });
  await addEvent(tx, orderId, 'refund:due', String(amount));
}

/* A payment that arrives when the order can no longer be sent. */
export async function owePaymentBack(tx: Tx, order: OrderRow): Promise<void> {
  await oweRefund(tx, order.id, order.totalPaise);
  await queueNotice(tx, order.id, 'order_cancelled');
}

/* ---- cancelling ---- */

/* The caller holds the order's row. */
export async function cancelLocked(tx: Tx, order: OrderRow, reason: string, { note = '', staffId = null, tell = true }: { note?: string; staffId?: string | null; tell?: boolean } = {}): Promise<void> {
  if (!CANCELLABLE.includes(order.status)) throw new ApiError('not_cancellable', order.status === 'cancelled' ? 'This order is already cancelled.' : 'This order has already left the warehouse.', 409);
  await tx.update(orders).set({ status: 'cancelled', cancelReason: reason, cancelNote: note || null, holdUntil: null }).where(eq(orders.id, order.id));
  await addEvent(tx, order.id, 'cancelled', reason, staffId);
  await moveCopies(tx, 'released', order.id, await copiesOf(tx, order.id), staffId);
  if (order.method !== 'COD') await oweRefund(tx, order.id, order.totalPaise);
  await creditOrder(tx, order.id);
  if (tell) await queueNotice(tx, order.id, 'order_cancelled');
}

const CancelInput = z.object({ reason: z.string().trim().catch(''), note: z.string().trim().catch('') }).catch({ reason: '', note: '' });

export async function cancelOrder(visitor: Visitor, orderId: string, input: unknown): Promise<CustomerOrder> {
  await ownOrder(database(), visitor, orderId);
  const { reason, note } = CancelInput.parse(input);
  const fields: Fields = {};
  if (!label(CANCEL_REASONS, reason)) fields.reason = 'Choose a reason.';
  if (note.length > 300) fields.note = 'Keep this under 300 characters.';
  refuse(fields);
  return database().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    /* Staff can still cancel it. A reader who has the file cannot also take the money back. */
    const [opened] = await tx.select({ id: orderLines.id }).from(orderLines).where(and(eq(orderLines.orderId, orderId), isNotNull(orderLines.downloadedAt))).limit(1);
    if (opened) throw new ApiError('downloaded', 'You have downloaded the e-book in this order, so it can no longer be cancelled here. Please write to us from the Contact page.', 409);
    await cancelLocked(tx, order, reason, { note });
    /* One that was never paid was never announced. */
    if (order.status !== 'pending_payment') await alertAboutOrder(tx, orderId, 'staff_cancelled', `Reason: ${cancelLabel(reason)}`);
    return viewOne(tx, await lockOrder(tx, orderId));
  });
}

/* For staff, who write their own reason. */
export const cancelByShop = (orderId: string, note: string, staffId: string | null = null, also?: Also): Promise<void> => database().transaction(async (tx) => {
  await cancelLocked(tx, await lockOrder(tx, orderId), 'shop', { note, staffId });
  await also?.(tx);
});

/* This runs inside some customer requests too, so only a few payments are looked up each time. */
const MOST_ASKS = 5;
const ASK_AGAIN_MS = 5 * 60 * 1000;

/* Unpaid orders hold their copies for half an hour. Each is released by itself, and safely even if this runs twice at once. */
export async function releaseExpired(): Promise<number> {
  const db = database();
  const late = and(eq(orders.status, 'pending_payment'), isNotNull(orders.holdUntil), lt(orders.holdUntil, new Date()));
  const expired = await db.select({ id: orders.id }).from(orders).where(late).limit(200);
  let released = 0;
  let asks = 0;
  for (const { id } of expired) {
    const { verdict, asked } = await settleExpired(id, asks < MOST_ASKS);
    if (asked) asks += 1;
    if (verdict === 'keep' && asked) await db.update(orders).set({ holdUntil: new Date(Date.now() + ASK_AGAIN_MS) }).where(and(eq(orders.id, id), late));
    if (verdict !== 'release') continue;
    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.id, id), late)).for('update');
      if (!order) return;
      await cancelLocked(tx, order, 'unpaid', { tell: false });
      released += 1;
    });
  }
  return released;
}

/* A nudge for an order left at the payment step. Once for each order. */
export async function remindUnpaid(): Promise<void> {
  const waiting = await database().select({ id: orders.id }).from(orders)
    .where(and(eq(orders.status, 'pending_payment'), lt(orders.createdAt, new Date(Date.now() - 10 * 60_000)), sql`not exists (select 1 from ${notices} where ${notices.orderId} = ${orders.id} and ${notices.template} = 'payment_waiting')`)).limit(100);
  for (const { id } of waiting) await database().transaction(async (tx) => tellPaymentWaiting(tx, await lockOrder(tx, id)));
}
export async function tellPaymentWaiting(tx: Tx, order: OrderRow): Promise<void> {
  const [told] = await tx.select({ id: notices.id }).from(notices).where(and(eq(notices.orderId, order.id), eq(notices.template, 'payment_waiting'))).limit(1);
  if (!told && order.status === 'pending_payment') await queueNotice(tx, order.id, 'payment_waiting');
}

/* ---- packing, sending and delivering ---- */
const TRACKING: Readonly<Record<string, (n: string) => string>> = {
  Delhivery: (n) => `https://www.delhivery.com/track-v2/package/${encodeURIComponent(n)}`,
  Shiprocket: (n) => `https://shiprocket.co/tracking/${encodeURIComponent(n)}`,
};
const Parcel = z.object({
  courier: z.string().trim().min(2).max(60), tracking: z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/),
  trackingUrl: z.url({ protocol: /^https$/ }).optional(), warehouseId: z.string().optional(),
});
export type ParcelInput = z.input<typeof Parcel>;
export type NextStep = 'packed' | 'shipped' | 'delivered' | 'rto';

const COMES_AFTER: Readonly<Record<NextStep, readonly OrderStatus[]>> = { packed: ['confirmed', 'paid'], shipped: ['packed'], delivered: ['shipped'], rto: ['shipped'] };
const STEP_NOTICE: Readonly<Partial<Record<NextStep, 'order_shipped' | 'order_delivered' | 'order_undelivered'>>> = { shipped: 'order_shipped', delivered: 'order_delivered', rto: 'order_undelivered' };

/* Moves an order to its next step. "shipped" needs the courier and tracking number: one parcel for the whole order, or one for
   each warehouse it leaves from. "rto" means the courier brought the parcel back to us. */
export async function moveOrder(orderId: string, to: NextStep, parcels: ParcelInput | ParcelInput[] = [], staffId: string | null = null, also?: Also): Promise<void> {
  await database().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!COMES_AFTER[to].includes(order.status)) throw wrongStep(`Order ${orderId} is ${order.status.replace('_', ' ')}, so it cannot become ${to}.`);
    const copies = await copiesOf(tx, orderId);
    if (!order.address) throw wrongStep('This order has only e-books, so there is nothing to send.');

    if (to === 'shipped') {
      const from = [...new Set(copies.map((c) => c.warehouseId))];
      const given = [parcels].flat().map((p) => Parcel.safeParse(p));
      const read = given.flatMap((p) => (p.success ? [p.data] : []));
      const forPlace = from.map((warehouseId) => ({ warehouseId, parcel: read.find((p) => p.warehouseId === warehouseId) ?? read.find((p) => !p.warehouseId) }));
      if (!given.length || given.some((p) => !p.success) || forPlace.some((f) => !f.parcel)) refuse({ tracking: 'Enter the courier and tracking number for every parcel.' });
      for (const { warehouseId, parcel } of forPlace) {
        if (parcel) await tx.insert(shipments).values({ orderId, warehouseId, courier: parcel.courier, tracking: parcel.tracking, trackingUrl: parcel.trackingUrl ?? TRACKING[parcel.courier]?.(parcel.tracking) ?? null });
      }
      await moveCopies(tx, 'sold', orderId, copies, staffId);
    }
    if (to === 'delivered') await tx.update(shipments).set({ deliveredAt: new Date() }).where(eq(shipments.orderId, orderId));
    if (to === 'rto') {
      await moveCopies(tx, 'returned', orderId, copies, staffId);
      if (order.method !== 'COD') await oweRefund(tx, orderId, order.totalPaise);
      await creditOrder(tx, orderId);
    }
    /* The invoice goes in the parcel, so it is made when the books are packed. */
    if (to === 'packed' || to === 'shipped') await issueInvoice(tx, order);
    await tx.update(orders).set({ status: to }).where(eq(orders.id, orderId));
    await addEvent(tx, orderId, to, '', staffId);
    const notice = STEP_NOTICE[to];
    if (notice) await queueNotice(tx, orderId, notice);
    await also?.(tx);
  });
}

/* ---- returns ---- */
export interface CustomerReturn {
  /* "key" is what the API uses; "id" is the short number people read. */
  key: string; id: string; orderId: string; bookId: string; title: string; format: Format; qty: number; reason: string; reasonLabel: string; note: string;
  status: ReturnStatus; rejectedReason: string; createdAt: string; resolution: 'refund' | 'replacement'; replacement: { courier: string; tracking: string } | null;
  refund: { amount: number; to: 'upi_or_bank' | 'original'; where: string }; events: { status: string; at: string }[];
}
type LineRow = typeof orderLines.$inferSelect;
interface ReturnRow { request: typeof returns.$inferSelect; line: LineRow; order: OrderRow }

const DEAD: readonly ReturnStatus[] = ['rejected', 'closed'];

const linesOf = (db: Reader, orderIds: string[]): Promise<LineRow[]> => (orderIds.length ? db.select().from(orderLines).where(inArray(orderLines.orderId, orderIds)).orderBy(asc(orderLines.id)) : Promise.resolve([]));

/* The book at what was paid for it. When every printed book of the order has come back, the delivery charge too. */
const lastOneBack = (line: LineRow, lines: LineRow[], back: ReadonlySet<string>): boolean => lines.filter((l) => l.format !== 'ebook').every((l) => l.id === line.id || back.has(l.id));
function returnWorth(order: OrderRow, line: LineRow, lines: LineRow[], back: ReadonlySet<string>): number {
  return paidForLine(line) + (lastOneBack(line, lines, back) ? order.shippingPaise : 0);
}

async function returnRows(db: Reader, where: SQL): Promise<ReturnRow[]> {
  return db.select({ request: returns, line: orderLines, order: orders }).from(returns)
    .innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(where).orderBy(desc(returns.createdAt));
}

async function viewReturns(db: Reader, rows: ReturnRow[]): Promise<CustomerReturn[]> {
  if (!rows.length) return [];
  const orderIds = [...new Set(rows.map((r) => r.order.id))];
  const history = await db.select().from(orderEvents).where(and(inArray(orderEvents.orderId, orderIds), sql`${orderEvents.status} like 'return:%'`)).orderBy(asc(orderEvents.createdAt));
  const allLines = await linesOf(db, orderIds);
  const owed = await db.select({ returnId: refunds.returnId, amount: refunds.amountPaise }).from(refunds).where(inArray(refunds.returnId, rows.map((r) => r.request.id)));
  return rows.map(({ request, line, order }) => {
    const others = new Set(rows.filter((r) => r.order.id === order.id && r.request.resolution === 'refund' && !DEAD.includes(r.request.status) && r.request.createdAt < request.createdAt).map((r) => r.line.id));
    const amount = owed.find((o) => o.returnId === request.id)?.amount ?? returnWorth(order, line, allLines.filter((l) => l.orderId === order.id), others);
    return {
      key: request.id, id: `RT-${request.id.slice(0, 8).toUpperCase()}`, orderId: order.id, bookId: line.bookId, title: line.title, format: line.format, qty: request.qty,
      resolution: request.resolution, replacement: request.replacementTracking ? { courier: request.replacementCourier, tracking: request.replacementTracking } : null,
      reason: request.reason, reasonLabel: label(RETURN_REASONS, request.reason), note: request.note, status: request.status, rejectedReason: request.rejectedReason ?? '', createdAt: request.createdAt.toISOString(),
      refund: { amount: rupees(amount), to: order.method === 'COD' ? 'upi_or_bank' : 'original', where: hiddenRefundTo(request.refundTo) },
      events: history.filter((e) => e.note === request.id).map((e) => ({ status: e.status.slice('return:'.length), at: e.createdAt.toISOString() })),
    };
  });
}

type Gate = { state: 'eligible'; daysLeft: number } | { state: 'digital' | 'not_delivered' | 'window_closed' | 'already_requested' };
const GATE_MESSAGES: Readonly<Record<Exclude<Gate['state'], 'eligible'>, string>> = {
  digital: 'E-books cannot be returned.', not_delivered: 'You can return a book once it has been delivered.',
  window_closed: `The ${RETURN_DAYS}-day return window for this order has closed.`, already_requested: 'A return has already been requested for this book.',
};
function returnGate(order: OrderRow, line: LineRow, deliveredAt: Date | undefined, asked: boolean): Gate {
  if (line.format === 'ebook') return { state: 'digital' };
  if (order.status !== 'delivered' || !deliveredAt) return { state: 'not_delivered' };
  if (asked) return { state: 'already_requested' };
  const left = Math.ceil((deliveredAt.getTime() + RETURN_DAYS * DAY - Date.now()) / DAY);
  return left > 0 ? { state: 'eligible', daysLeft: Math.min(left, RETURN_DAYS) } : { state: 'window_closed' };
}
const deliveries = async (db: Reader, orderIds: string[]): Promise<Map<string, Date>> => new Map((orderIds.length
  ? await db.select().from(orderEvents).where(and(inArray(orderEvents.orderId, orderIds), eq(orderEvents.status, 'delivered'))) : []).map((e) => [e.orderId, e.createdAt]));

export async function returnOverview(visitor: Visitor): Promise<{ eligible: { orderId: string; bookId: string; format: Format; qty: number; daysLeft: number }[]; requests: CustomerReturn[] }> {
  const mine = belongsTo(visitor);
  if (!mine) return { eligible: [], requests: [] };
  const db = database();
  const requests = await returnRows(db, mine);
  const delivered = await db.select().from(orders).where(and(mine, eq(orders.status, 'delivered')));
  const [lines, when] = [await linesOf(db, delivered.map((o) => o.id)), await deliveries(db, delivered.map((o) => o.id))];
  const asked = new Set(requests.map((r) => r.line.id));
  return {
    eligible: delivered.flatMap((order) => lines.filter((l) => l.orderId === order.id).flatMap((line) => {
      const gate = returnGate(order, line, when.get(order.id), asked.has(line.id));
      return gate.state === 'eligible' ? [{ orderId: order.id, bookId: line.bookId, format: line.format, qty: line.qty, daysLeft: gate.daysLeft }] : [];
    })),
    requests: await viewReturns(db, requests),
  };
}

const ReturnInput = z.object({
  orderId: z.string(), bookId: z.string(), format: z.enum(['hardcover', 'paperback', 'ebook']).optional(), reason: z.string().catch(''), note: z.string().trim().catch(''), refundTo: z.unknown().optional(), resolution: z.enum(['refund', 'replacement']).catch('refund'),
});

export async function requestReturn(visitor: Visitor, input: unknown): Promise<CustomerReturn> {
  const parsed = ReturnInput.safeParse(input);
  if (!parsed.success) throw orderMissing();
  const { orderId, bookId, format, reason, note, refundTo, resolution } = parsed.data;
  await ownOrder(database(), visitor, orderId);
  return database().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const line = (await linesOf(tx, [orderId])).find((l) => l.bookId === bookId && (!format || l.format === format));
    if (!line) throw new ApiError('not_found', 'That book is not in this order.', 404);
    const [asked] = await tx.select({ id: returns.id }).from(returns).where(eq(returns.orderLineId, line.id)).limit(1);
    const gate = returnGate(order, line, (await deliveries(tx, [orderId])).get(orderId), Boolean(asked));
    if (gate.state !== 'eligible') throw new ApiError('not_returnable', GATE_MESSAGES[gate.state], 409);
    const fields: Fields = {};
    if (!label(RETURN_REASONS, reason)) fields.reason = 'Choose a reason.';
    if (note.length > 300) fields.note = 'Keep this under 300 characters.';
    else if (reason === 'other' && note.length < 5) fields.note = 'Tell us a little more.';
    if (resolution === 'replacement' && !REPLACEABLE.includes(reason)) fields.resolution = 'Only a damaged or wrong book can be replaced.';
    /* Cash has no payment to send money back to, so the customer says where it goes. */
    const cash = order.method === 'COD' ? readRefundTo(refundTo) : null;
    refuse({ ...fields, ...cash?.fields });
    const [made] = await tx.insert(returns).values({ orderLineId: line.id, qty: line.qty, reason, note, resolution, refundTo: cash?.to ?? null }).returning({ id: returns.id });
    if (!made) throw new Error('The return could not be saved');
    await addEvent(tx, orderId, 'return:requested', made.id);
    await queueNotice(tx, orderId, 'return_requested');
    await alertAboutOrder(tx, orderId, 'staff_return', `Returning: ${line.title}. Reason: ${returnLabel(reason)}`);
    const [view] = await viewReturns(tx, await returnRows(tx, eq(returns.id, made.id)));
    if (!view) throw new Error('The return could not be read');
    return view;
  });
}

/* What the shop got wrong, so another copy puts it right. */
const REPLACEABLE: readonly string[] = ['damaged', 'wrong_book'];

/* What a book that has come back to us means in money: owed to the customer, and credited against the invoice. */
async function giveBack(tx: Tx, order: OrderRow, all: ReturnRow[], line: LineRow, returnId: string): Promise<void> {
  const back = new Set(all.filter((r) => r.request.id === returnId || (r.request.resolution === 'refund' && (r.request.status === 'received' || r.request.status === 'refunded'))).map((r) => r.line.id));
  const lines = await linesOf(tx, [order.id]);
  await oweRefund(tx, order.id, returnWorth(order, line, lines, back), returnId);
  await creditReturn(tx, returnId, line, lastOneBack(line, lines, back));
}

const RETURN_AFTER = { approved: ['requested'], rejected: ['requested', 'approved', 'received'], received: ['approved'], closed: ['approved'] } as const satisfies Record<string, readonly ReturnStatus[]>;
export type NextReturnStep = keyof typeof RETURN_AFTER;

/* "closed" is for a parcel that never came. When a book arrives back, what was paid for it becomes owed. A damaged copy is not put back on sale. The refund itself is sent
   by payRefund in payments.ts, which also finishes the return. */
export async function moveReturn(returnId: string, to: NextReturnStep, { staffId = null, reason = '', restock, also }: { staffId?: string | null; reason?: string; restock?: boolean; also?: Also } = {}): Promise<void> {
  await database().transaction(async (tx) => {
    const [found] = await returnRows(tx, eq(returns.id, returnId));
    if (!found) throw new ApiError('not_found', 'We could not find that return.', 404);
    const order = await lockOrder(tx, found.order.id);
    const all = await returnRows(tx, eq(orders.id, order.id));
    const current = all.find((r) => r.request.id === returnId);
    const allowed: readonly ReturnStatus[] = RETURN_AFTER[to];
    if (!current || !allowed.includes(current.request.status)) throw wrongStep(`This return is ${current?.request.status ?? 'gone'}, so it cannot become ${to}.`);
    const { line, request } = current;
    if (to === 'rejected' && !reason.trim()) refuse({ reason: 'Say why, so we can tell the customer.' });
    const [owed] = await tx.select({ id: refunds.id }).from(refunds).where(eq(refunds.returnId, returnId));
    if (to === 'rejected' && owed) throw wrongStep('This book is already back and its refund is due.');
    await tx.update(returns).set({ status: to, rejectedReason: to === 'rejected' ? reason.trim() : null, ...(DEAD.includes(to) ? { refundTo: null } : {}) }).where(eq(returns.id, returnId));
    if (to === 'received') {
      if ((restock ?? request.reason !== 'damaged') && line.editionId && line.warehouseId) await moveCopies(tx, 'returned', order.id, [{ editionId: line.editionId, warehouseId: line.warehouseId, qty: request.qty }], staffId);
      if (request.resolution === 'refund') await giveBack(tx, order, all, line, returnId);
    }
    await addEvent(tx, order.id, `return:${to}`, returnId, staffId);
    await queueNotice(tx, order.id, `return_${to}`);
    await also?.(tx);
  });
}

/* A returned book waiting for its replacement, locked with its order. */
async function awaitingReplacement(tx: Tx, returnId: string): Promise<{ order: OrderRow; all: ReturnRow[]; current: ReturnRow }> {
  const [found] = await returnRows(tx, eq(returns.id, returnId));
  if (!found) throw new ApiError('not_found', 'We could not find that return.', 404);
  const order = await lockOrder(tx, found.order.id);
  const all = await returnRows(tx, eq(orders.id, order.id));
  const current = all.find((r) => r.request.id === returnId);
  if (!current || current.request.status !== 'received' || current.request.resolution !== 'replacement') throw wrongStep('This return is not waiting for a replacement.');
  return { order, all, current };
}

const Replacement = Parcel.pick({ courier: true, tracking: true });

/* A new copy goes out, from the warehouse that sent the first if it still has one. Nothing is charged or refunded. */
export async function sendReplacement(returnId: string, parcel: unknown, { staffId = null, also }: { staffId?: string | null; also?: Also } = {}): Promise<void> {
  const sent = Replacement.safeParse(parcel);
  if (!sent.success) { refuse({ tracking: 'Enter the courier and tracking number.' }); return; }
  await database().transaction(async (tx) => {
    const { order, current: { line, request } } = await awaitingReplacement(tx, returnId);
    if (!line.editionId) throw wrongStep('This book is no longer stocked. Refund it instead.');
    await lockShelves(tx, [line.editionId]);
    const shelves = await tx.select().from(stock).where(eq(stock.editionId, line.editionId));
    const enough = shelves.filter((s) => s.onHand - s.reserved >= request.qty);
    const from = enough.find((s) => s.warehouseId === line.warehouseId) ?? enough[0];
    if (!from) throw new ApiError('out_of_stock', 'There is no copy left to send. Refund the customer instead.', 409);
    const copies = [{ editionId: line.editionId, warehouseId: from.warehouseId, qty: request.qty }];
    await moveCopies(tx, 'reserved', order.id, copies, staffId);
    await moveCopies(tx, 'sold', order.id, copies, staffId);
    await tx.update(returns).set({ status: 'replaced', replacementCourier: sent.data.courier, replacementTracking: sent.data.tracking, refundTo: null }).where(eq(returns.id, returnId));
    await addEvent(tx, order.id, 'return:replaced', returnId, staffId);
    await queueNotice(tx, order.id, 'return_replaced');
    await also?.(tx);
  });
}

export async function refundInstead(returnId: string, { staffId = null, also }: { staffId?: string | null; also?: Also } = {}): Promise<void> {
  await database().transaction(async (tx) => {
    const { order, all, current: { line } } = await awaitingReplacement(tx, returnId);
    await tx.update(returns).set({ resolution: 'refund' }).where(eq(returns.id, returnId));
    await giveBack(tx, order, all, line, returnId);
    await addEvent(tx, order.id, 'return:received', returnId, staffId);
    await queueNotice(tx, order.id, 'return_received');
    await also?.(tx);
  });
}

/* ---- opening an order without signing in ---- */
export async function linkFor(orderId: string): Promise<string> {
  const [order] = await database().select({ requestKey: orders.requestKey }).from(orders).where(eq(orders.id, orderId));
  if (!order) throw orderMissing();
  return orderLink(orderId, order.requestKey);
}

/* The hash to remember in the visitor's cookie, or null when the key does not fit the order. */
export async function openLink(orderId: string, key: string): Promise<string | null> {
  const [order] = await database().select({ requestKey: orders.requestKey, accessHash: orders.accessHash }).from(orders).where(eq(orders.id, orderId));
  return order && sameHash(hashToken(key), order.accessHash) ? order.accessHash : null;
}
export const accessHashFor = (orderId: string, requestKey: string): string => hashToken(orderKey(orderId, requestKey));

const FindInput = z.object({ orderId: z.string().trim().toUpperCase().catch(''), email: z.string().catch('') });

/* The answer never says whether the order and email matched. The email itself goes out in "finish", after the answer,
   so how long the answer takes does not give it away either. */
export async function findOrder(input: unknown, ip: string): Promise<{ answer: { sent: true }; finish: () => Promise<void> }> {
  const parsed = FindInput.parse(input);
  const orderId = /^\d+$/.test(parsed.orderId) ? `IF-${parsed.orderId}` : parsed.orderId;
  const { person, fields } = readPerson({ name: 'any', email: parsed.email, phone: '' }, { email: true, phone: false });
  refuse({ ...(/^IF-\d{1,12}$/.test(orderId) ? {} : { orderId: 'Enter the order number, such as IF-10500.' }), ...(fields.email ? { email: fields.email } : {}) });
  await database().transaction((tx) => countOnly(tx, `find:${orderId}:${person.email}`, ip));
  return {
    answer: { sent: true },
    finish: async () => {
      const [order] = await database().select({ id: orders.id }).from(orders).where(and(eq(orders.id, orderId), eq(orders.email, person.email)));
      if (!order) return;
      await database().transaction((tx) => queueNotice(tx, order.id, 'order_link'));
      await sendWaitingNotices(order.id);
    },
  };
}
