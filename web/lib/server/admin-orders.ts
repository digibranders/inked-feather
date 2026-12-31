/* Orders, returns, refunds and courier cash as staff work with them. The rules live in orders.ts and payments.ts; this file
   says what each role is shown, and writes every change to the activity log in the same step. */
import { bookCourier, courierOn } from './courier.ts';
import { and, asc, desc, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, courierBookings, creditNotes, invoices, notices, orderEvents, orderLines, orders, payments, refunds, returns, shipments, staff, type RefundTo } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import type { Tx } from './customer-auth.ts';
import { sendWaitingNotices } from './customer-notices.ts';
import { money, rupees, type Format } from './customer-pricing.ts';
import { ApiError } from './errors.ts';
import { paidForLine } from './invoice-make.ts';
import { cancelByShop, cancelLabel, lockOrder, moveOrder, moveReturn, returnLabel, type ReturnStatus, refundInstead, sendReplacement } from './orders.ts';
import { payRefund } from './payments.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;
type OrderRow = typeof orders.$inferSelect;
type LineRow = typeof orderLines.$inferSelect;
type EventRow = typeof orderEvents.$inferSelect;
type RefundRow = typeof refunds.$inferSelect;
type ReturnRow = typeof returns.$inferSelect;

/* The words the admin's screens sort orders by. A return on any book of the order comes before the order's own step. */
export type AdminStatus = 'pending_payment' | 'paid' | 'packed' | 'shipped' | 'delivered' | 'cancelled' | 'rto' | 'return_requested' | 'return_approved' | 'return_received' | 'refunded';

export interface AdminOrder {
  id: string; status: AdminStatus; placed: string; coupon: string;
  customer: string; email: string; phone: string; street: string; city: string; state: string; pincode: string;
  lines: { bookId: string; title: string; format: Format; qty: number; unit: number; discount: number; warehouseId: string | null }[];
  subtotal: number; discount: number; shipping: number; total: number;
  payment: string; warehouse: string | null; warehouses: string[];
  promisedBy: string | null; deliveredAt: string | null;
  events: { what: string; at: string; who: string }[];
  shipment: { courier: string; tracking: string } | null;
  shipments: { courier: string; tracking: string; url: string | null; warehouseId: string }[];
  /* Parcels booked through Shiprocket, and whether a courier can be booked for this order now. */
  bookings: { warehouseId: string; courier: string; tracking: string; labelUrl: string }[];
  canBook: boolean;
  /* A returned book has arrived and its replacement has not been sent. */
  replacementDue: boolean;
  cancelled: { reason: string; note: string } | null;
  returns: { key: string; bookId: string; title: string; format: Format; qty: number; reason: string; note: string; status: ReturnStatus; resolution: 'refund' | 'replacement'; rejected: string }[];
  return: { reason: string; lines: { bookId: string; format: Format; qty: number; warehouseId: string | null }[] } | null;
  refunds: { id: string; amount: number; status: RefundRow['status']; reference: string; byHand: boolean; payTo: RefundTo | null }[];
  /* Rupees still to be sent back, and rupees already sent. "voided" means none of the order was kept. */
  owed: number; refunded: number; refundOwed?: number; voided: boolean; undelivered: boolean; partialReturn: boolean;
  remittance: { reference: string } | null;
  /* The numbers of its invoice and credit notes, once made. */
  invoice: string; creditNotes: string[];
}
export interface AdminNotice { id: string; to: string; what: string; orderId: string; status: 'waiting' | 'sent' | 'failed'; error: string; at: string }

/* ---- what staff are shown ---- */
const DAYS_SHOWN = 90;
const OPEN_ORDER = ['pending_payment', 'confirmed', 'paid', 'packed', 'shipped'] as const;
const OPEN_RETURN = ['requested', 'approved'] as const;
const BACK: readonly ReturnStatus[] = ['received', 'refunded'];
const PAYMENT_NAME = { UPI: 'UPI', Card: 'Card', COD: 'Cash on delivery' } as const;

/* The last three months, and anything older that someone still has to deal with. */
function shownRows(db: Reader): Promise<OrderRow[]> {
  const theirReturn = db.select({ one: sql`1` }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(and(eq(orderLines.orderId, orders.id), or(inArray(returns.status, [...OPEN_RETURN]), and(eq(returns.status, 'received'), eq(returns.resolution, 'replacement')))));
  const theirRefund = db.select({ one: sql`1` }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(and(eq(payments.orderId, orders.id), ne(refunds.status, 'done')));
  const theirCash = db.select({ one: sql`1` }).from(payments).where(and(eq(payments.orderId, orders.id), isNull(payments.reference)));
  return db.select().from(orders).where(or(
    gt(orders.createdAt, new Date(Date.now() - DAYS_SHOWN * 86_400_000)), inArray(orders.status, [...OPEN_ORDER]), exists(theirReturn), exists(theirRefund),
    and(eq(orders.method, 'COD'), eq(orders.status, 'delivered'), exists(theirCash)),
  )).orderBy(desc(orders.createdAt));
}

function statusOf(order: OrderRow, asked: ReturnRow[], owed: number, sent: number): AdminStatus {
  if (order.status === 'confirmed' || order.status === 'paid') return order.address ? 'paid' : 'delivered'; /* e-books need no parcel */
  if (order.status === 'cancelled') return sent && !owed ? 'refunded' : 'cancelled';
  if (order.status === 'rto') return owed ? 'return_received' : sent ? 'refunded' : 'rto';
  if (order.status !== 'delivered') return order.status;
  if (asked.some((r) => r.status === 'requested')) return 'return_requested';
  if (asked.some((r) => r.status === 'approved')) return 'return_approved';
  if (owed) return 'return_received';
  return sent ? 'refunded' : 'delivered';
}

const STEPS: Readonly<Record<string, string>> = {
  pending_payment: 'Waiting for payment', payment_failed: 'Payment failed', confirmed: 'Order confirmed', paid: 'Payment received', packed: 'Packed', shipped: 'Shipped',
  delivered: 'Delivered', rto: 'Parcel came back', cancelled: 'Cancelled', 'return:requested': 'Return requested', 'return:approved': 'Return approved', 'return:rejected': 'Return rejected',
  'return:received': 'Return received', 'return:closed': 'Return closed', 'return:refunded': 'Return refunded', 'return:replaced': 'Replacement sent',
};
function stepName({ status, note }: EventRow): string {
  if (status === 'refund:due') return `Refund of ${money(Number(note))} due`;
  if (status === 'refund:done') return `Refund of ${money(Number(note))} sent`;
  return STEPS[status] ?? status;
}

async function fullOrders(db: Reader): Promise<{ order: AdminOrder; row: OrderRow; lines: LineRow[] }[]> {
  const rows = await shownRows(db);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  /* One after another, because a transaction has a single connection. */
  const lines = Map.groupBy(await db.select().from(orderLines).where(inArray(orderLines.orderId, ids)).orderBy(asc(orderLines.id)), (l) => l.orderId);
  const history = Map.groupBy(await db.select({ event: orderEvents, who: staff.name }).from(orderEvents).leftJoin(staff, eq(staff.id, orderEvents.staffId)).where(inArray(orderEvents.orderId, ids)).orderBy(asc(orderEvents.createdAt)), (e) => e.event.orderId);
  const parcels = Map.groupBy(await db.select().from(shipments).where(inArray(shipments.orderId, ids)).orderBy(asc(shipments.shippedAt), asc(shipments.warehouseId)), (p) => p.orderId);
  const booked = Map.groupBy(await db.select().from(courierBookings).where(and(inArray(courierBookings.orderId, ids), isNull(courierBookings.cancelledAt))), (b) => b.orderId);
  const paid = Map.groupBy(await db.select().from(payments).where(inArray(payments.orderId, ids)).orderBy(asc(payments.createdAt)), (p) => p.orderId);
  const asked = Map.groupBy(await db.select({ request: returns, line: orderLines }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(inArray(orderLines.orderId, ids)).orderBy(asc(returns.createdAt)), (r) => r.line.orderId);
  const sentBack = Map.groupBy(await db.select({ refund: refunds, payment: payments }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(inArray(payments.orderId, ids)).orderBy(asc(refunds.createdAt)), (m) => m.payment.orderId);

  const bills = new Map((await db.select({ number: invoices.number, orderId: invoices.orderId }).from(invoices).where(inArray(invoices.orderId, ids))).map((i) => [i.orderId, i.number]));
  const credits = Map.groupBy(await db.select({ number: creditNotes.number, orderId: creditNotes.orderId }).from(creditNotes).where(inArray(creditNotes.orderId, ids)).orderBy(asc(creditNotes.number)), (n) => n.orderId);

  return rows.map((o) => {
    const own = lines.get(o.id) ?? [];
    const requests = asked.get(o.id) ?? [];
    const back = requests.filter((r) => BACK.includes(r.request.status) && r.request.resolution === 'refund').map((r) => r.line);
    const sums = sentBack.get(o.id) ?? [];
    const total = (done: boolean): number => rupees(sums.filter((m) => (m.refund.status === 'done') === done).reduce((n, m) => n + m.refund.amountPaise, 0));
    const [owed, refunded] = [total(false), total(true)];
    const sent = parcels.get(o.id) ?? [];
    const steps = history.get(o.id) ?? [];
    const printed = own.filter((l) => l.format !== 'ebook');
    const warehouses = [...new Set(printed.flatMap((l) => l.warehouseId ?? []))];
    const reference = paid.get(o.id)?.find((p) => p.reference)?.reference;
    const order: AdminOrder = {
      id: o.id, status: statusOf(o, requests.map((r) => r.request), owed, refunded), placed: o.createdAt.toISOString(), coupon: o.offerCode ?? '',
      customer: o.name, email: o.email, phone: o.phone, street: o.address ? [o.address.line1, o.address.line2, o.address.landmark].filter(Boolean).join(', ') : '',
      city: o.address?.city ?? 'Download only', state: o.address?.state ?? '', pincode: o.address?.pincode ?? '',
      lines: own.map((l) => ({ bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unit: rupees(l.unitPaise), discount: rupees(l.discountPaise), warehouseId: l.warehouseId })),
      subtotal: rupees(o.subtotalPaise), discount: rupees(o.discountPaise), shipping: rupees(o.shippingPaise), total: rupees(o.totalPaise),
      payment: PAYMENT_NAME[o.method], warehouse: warehouses[0] ?? null, warehouses,
      promisedBy: o.promisedBy, deliveredAt: steps.findLast((s) => s.event.status === 'delivered')?.event.createdAt.toISOString() ?? null,
      events: steps.map(({ event, who }) => ({ what: stepName(event), at: event.createdAt.toISOString(), who: who ?? '' })),
      shipment: sent[0] ? { courier: sent[0].courier, tracking: sent[0].tracking } : null,
      shipments: sent.map((p) => ({ courier: p.courier, tracking: p.tracking, url: p.trackingUrl, warehouseId: p.warehouseId })),
      bookings: (booked.get(o.id) ?? []).map((b) => ({ warehouseId: b.warehouseId, courier: b.courier, tracking: b.awb, labelUrl: b.labelUrl })),
      canBook: o.status === 'packed' && courierOn(),
      replacementDue: requests.some((r) => r.request.status === 'received' && r.request.resolution === 'replacement'),
      cancelled: o.status === 'cancelled' ? { reason: cancelLabel(o.cancelReason ?? ''), note: o.cancelNote ?? '' } : null,
      returns: requests.map(({ request, line }) => ({ key: request.id, bookId: line.bookId, title: line.title, format: line.format, qty: request.qty, reason: returnLabel(request.reason), note: request.note, status: request.status, resolution: request.resolution, rejected: request.rejectedReason ?? '' })),
      return: back.length ? { reason: returnLabel(requests[0]?.request.reason ?? ''), lines: back.map((l) => ({ bookId: l.bookId, format: l.format, qty: l.qty, warehouseId: l.warehouseId })) } : null,
      refunds: sums.map(({ refund, payment }) => ({ id: refund.id, amount: rupees(refund.amountPaise), status: refund.status, reference: refund.reference ?? '', byHand: !payment.gatewayPaymentId,
        payTo: refund.status === 'done' ? null : requests.find((r) => r.request.id === refund.returnId)?.request.refundTo ?? null })),
      owed, refunded, ...(o.status === 'cancelled' && owed ? { refundOwed: owed } : {}),
      voided: refunded > 0 && !owed && (o.status === 'cancelled' || o.status === 'rto'), undelivered: o.status === 'rto',
      partialReturn: back.length > 0 && back.length < printed.length, remittance: reference ? { reference } : null,
      invoice: bills.get(o.id) ?? '', creditNotes: (credits.get(o.id) ?? []).map((n) => n.number),
    };
    return { order, row: o, lines: own };
  });
}

/* Enough for totals, with nothing about the person who ordered. */
const withoutCustomer = (o: AdminOrder): AdminOrder => ({
  ...o, customer: '', email: '', phone: '', street: '', city: '', pincode: '', events: [], shipment: null, shipments: [], bookings: [], canBook: false, replacementDue: false, cancelled: null, remittance: null, invoice: '', creditNotes: [],
  returns: o.returns.map((r) => ({ ...r, note: '', rejected: '' })), refunds: o.refunds.map((r) => ({ ...r, reference: '', payTo: null })),
});

/* Only whoever sends refunds sees where they go. */
const withoutPayTo = (o: AdminOrder): AdminOrder => ({ ...o, refunds: o.refunds.map((r) => ({ ...r, payTo: null })) });

/* One author's own books, each at what was really paid for it, so another author's sales cannot be worked out. */
function forAuthor({ order, lines }: { order: AdminOrder; lines: LineRow[] }, own: ReadonlySet<string>): AdminOrder[] {
  const mine = lines.filter((l) => own.has(l.bookId)).map((l) => ({ bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unit: rupees(paidForLine(l)) / l.qty, discount: 0, warehouseId: null }));
  if (!mine.length) return [];
  const subtotal = mine.reduce((n, l) => n + l.unit * l.qty, 0);
  const back = order.return?.lines.filter((l) => own.has(l.bookId)) ?? [];
  return [{
    ...withoutCustomer(order), coupon: '', state: '', payment: '', warehouse: null, warehouses: [], lines: mine, subtotal, discount: 0, shipping: 0, total: subtotal,
    returns: [], refunds: [], owed: 0, refunded: 0, refundOwed: undefined, return: order.return ? { reason: '', lines: back } : null,
  }];
}

export async function adminOrders(person: StaffMember, db: Reader = database()): Promise<AdminOrder[]> {
  const may = (...permissions: string[]): boolean => permissions.some((p) => can(person, p));
  if (person.role === 'author') {
    if (!person.authorId) return [];
    const own = new Set((await db.select({ id: books.id }).from(books).where(eq(books.authorId, person.authorId))).map((b) => b.id));
    return (await fullOrders(db)).flatMap((o) => forAuthor(o, own));
  }
  if (may('orders.view', 'payments.view', 'customers')) return (await fullOrders(db)).map((o) => (may('orders.refund') ? o.order : withoutPayTo(o.order)));
  return may('sales.view', 'royalties', 'books.view') ? (await fullOrders(db)).map((o) => withoutCustomer(o.order)) : [];
}

const NOTICE_NAMES: Readonly<Record<string, string>> = {
  order_confirmed: 'Order confirmed', payment_waiting: 'Payment did not go through', order_shipped: 'Order shipped', order_delivered: 'Order delivered', order_undelivered: 'Parcel came back',
  order_cancelled: 'Order cancelled', return_requested: 'Return requested', return_approved: 'Return approved', return_rejected: 'Return rejected', return_received: 'Return received',
  return_closed: 'Return closed', refunded: 'Refund sent', order_link: 'Link to the order',
  reply: 'Reply to a message', back_in_stock: 'Back in stock', newsletter_confirm: 'Confirm the newsletter', manuscript_received: 'Manuscript received', manuscript_decision: 'Decision on a manuscript', review_request: 'Asked for a review',
  staff_new_order: 'To the shop: new order', staff_cancelled: 'To the shop: order cancelled', staff_return: 'To the shop: return requested', staff_message: 'To the shop: new message', staff_manuscript: 'To the shop: new manuscript',
};
export async function adminNotices(person: StaffMember, db: Reader = database()): Promise<AdminNotice[]> {
  if (!can(person, 'orders.manage')) return [];
  const rows = await db.select().from(notices).where(ne(notices.channel, 'push')).orderBy(desc(notices.createdAt)).limit(200);
  return rows.map((n) => ({ id: n.id, to: n.recipient, what: NOTICE_NAMES[n.template] ?? n.template, orderId: n.orderId ?? '', status: n.status, error: n.error ?? '', at: (n.sentAt ?? n.createdAt).toISOString() }));
}

/* ---- what staff can do ---- */
const known = (id: string): string => {
  if (!z.uuid().safeParse(id).success) throw new ApiError('not_found', 'That is no longer there. Reload the page.', 404);
  return id;
};
export const Reference = z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).refine((v) => /^[A-Z0-9]{6,30}$/.test(v), 'Enter the bank reference: 6 to 30 letters and digits.');

export const StepInput = z.object({ to: z.enum(['packed', 'delivered', 'rto']) });
const DONE = { packed: 'Marked packed', delivered: 'Marked delivered', rto: 'Parcel came back' } as const;
export async function stepOrder(id: string, { to }: z.infer<typeof StepInput>, person: StaffMember): Promise<void> {
  await moveOrder(id, to, [], person.id, (tx) => logActivity(tx, person, DONE[to], id));
  await sendWaitingNotices(id);
}

const Tracking = z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).refine((v) => /^[A-Z0-9-]{8,30}$/.test(v), 'The tracking number is 8 to 30 letters and digits.');
export const ParcelsInput = z.object({
  parcels: z.array(z.object({
    warehouseId: z.string().optional(), courier: z.string().trim().min(2, 'Choose the courier.').max(60, 'Choose the courier.'), tracking: Tracking,
    trackingUrl: z.url({ protocol: /^https$/, error: 'The tracking link must start with https://' }).optional(),
  })).min(1, 'Enter the courier and tracking number.').max(10),
});
export async function shipOrder(id: string, { parcels }: z.infer<typeof ParcelsInput>, person: StaffMember): Promise<void> {
  await moveOrder(id, 'shipped', parcels, person.id, (tx) => logActivity(tx, person, `Shipped with ${[...new Set(parcels.map((p) => p.courier))].join(' and ')}`, id));
  await sendWaitingNotices(id);
}

export async function bookParcels(id: string, person: StaffMember): Promise<void> {
  await bookCourier(id);
  await database().transaction((tx) => logActivity(tx, person, 'Booked a courier', id));
}

/* Each order is packed by itself, so one that has just been cancelled does not hold up the rest. */
export const PackingInput = z.object({ ids: z.array(z.string()).min(1, 'Choose at least one order.').max(200, 'Pack up to 200 orders at a time.') });
export async function packOrders({ ids }: z.infer<typeof PackingInput>, person: StaffMember): Promise<void> {
  const left: string[] = [];
  for (const id of new Set(ids)) {
    try {
      await moveOrder(id, 'packed', [], person.id, (tx) => logActivity(tx, person, DONE.packed, id));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      left.push(id);
    }
  }
  if (left.length) throw new ApiError('wrong_step', `Not packed, because the order has changed: ${left.join(', ')}. The others are packed.`, 409);
}

export const CancelInput = z.object({ reason: z.string().trim().min(3, 'Write a reason. The customer is told.').max(300, 'Keep the reason under 300 characters.') });
export async function cancelForShop(id: string, { reason }: z.infer<typeof CancelInput>, person: StaffMember): Promise<void> {
  await cancelByShop(id, reason, person.id, (tx) => logActivity(tx, person, `Cancelled: ${reason}`, id));
  await sendWaitingNotices(id);
}

async function orderOfReturn(returnId: string): Promise<string> {
  const [found] = await database().select({ orderId: orderLines.orderId }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(eq(returns.id, known(returnId)));
  if (!found) throw new ApiError('not_found', 'We could not find that return.', 404);
  return found.orderId;
}

export const DecisionInput = z.object({ to: z.enum(['approved', 'rejected', 'closed']), reason: z.string().trim().max(300, 'Keep the reply under 300 characters.').default('') });
export async function decideReturn(id: string, { to, reason }: z.infer<typeof DecisionInput>, person: StaffMember): Promise<void> {
  if (to === 'rejected' && !reason) throw new ApiError('invalid', 'Give the customer a reason.', 422);
  const orderId = await orderOfReturn(id);
  await moveReturn(id, to, { staffId: person.id, reason, also: (tx) => logActivity(tx, person, `Return ${to}`, orderId) });
  await sendWaitingNotices(orderId);
}

export const ReplacementInput = z.object({ courier: z.string(), tracking: z.string() });
export async function shipReplacement(id: string, parcel: z.infer<typeof ReplacementInput>, person: StaffMember): Promise<void> {
  await sendReplacement(id, parcel, { staffId: person.id, also: (tx) => logActivity(tx, person, 'Sent a replacement', id) });
}
export async function refundReplacement(id: string, person: StaffMember): Promise<void> {
  await refundInstead(id, { staffId: person.id, also: (tx) => logActivity(tx, person, 'Chose to refund instead of replacing', id) });
}

export const ReceivedInput = z.object({ restock: z.boolean() });
export async function receiveReturn(id: string, { restock }: z.infer<typeof ReceivedInput>, person: StaffMember): Promise<void> {
  const orderId = await orderOfReturn(id);
  await moveReturn(id, 'received', { staffId: person.id, restock, also: (tx) => logActivity(tx, person, `Return received${restock ? ', back in stock' : ', not put back in stock'}`, orderId) });
  await sendWaitingNotices(orderId);
}

/* Cash has no card or UPI payment to send money back to, so staff send it themselves first and give the bank's reference. */
export const RefundInput = z.object({ reference: Reference.optional() });
export async function sendRefund(id: string, { reference }: z.infer<typeof RefundInput>, person: StaffMember): Promise<void> {
  const [found] = await database().select({ refund: refunds, payment: payments }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(refunds.id, known(id)));
  if (!found) throw new ApiError('not_found', 'We could not find that refund.', 404);
  const byHand = !found.payment.gatewayPaymentId;
  if (byHand && !reference) throw new ApiError('invalid', 'Send the money first, then enter the bank reference.', 422);
  const { orderId } = found.payment;
  await payRefund(id, person.id, { reference: byHand ? reference : null, also: (tx) => logActivity(tx, person, `Refunded ${money(found.refund.amountPaise)}`, orderId) });
  await sendWaitingNotices(orderId);
}

export const RemittanceInput = z.object({ orderIds: z.array(z.string()).min(1, 'Choose at least one order.').max(500), amount: z.number('Enter the amount received.').positive('Enter the amount received.'), reference: Reference });
export async function recordRemittance({ orderIds, amount, reference }: z.infer<typeof RemittanceInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    let expected = 0;
    const settled: string[] = [];
    /* Always in the same order, so two people recording payments never wait for each other. */
    for (const id of [...new Set(orderIds)].sort()) {
      const order = await lockOrder(tx, id);
      const [payment] = await tx.select().from(payments).where(eq(payments.orderId, id)).for('update');
      if (!payment || order.method !== 'COD' || order.status !== 'delivered') throw new ApiError('wrong_step', `${id} has no courier cash to record.`, 409);
      if (payment.reference) throw new ApiError('wrong_step', `The cash for ${id} is already recorded.`, 409);
      expected += payment.amountPaise;
      settled.push(payment.id);
    }
    if (Math.round(amount * 100) !== expected) throw new ApiError('invalid', `These orders add up to ${money(expected)}. Untick any the courier left out.`, 422);
    await tx.update(payments).set({ reference, status: sql`case when ${payments.status} = 'cash_due' then 'cash_received'::payment_status else ${payments.status} end` }).where(inArray(payments.id, settled));
    await logActivity(tx, person, `Courier cash of ${money(expected)} recorded`, reference);
  });
}

export async function sendAgain(): Promise<void> {
  const { failed } = await sendWaitingNotices(undefined, true);
  if (failed) throw new ApiError('mail_failed', `${failed} could not be sent. Try again in a while.`, 503);
}
