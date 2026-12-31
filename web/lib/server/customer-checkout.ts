/* Turning a basket into an order. Everything about money and stock is read from the database here, inside one transaction. */
import { and, count, eq, gt, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { customerRecords, editions, orderLines, orders, payments, users } from '../../db/schema.ts';
import type { Tx, Visitor } from './customer-auth.ts';
import { readAddress, readPerson, refuse, type Address, type Person } from './customer-details.ts';
import { queueNotice } from './customer-notices.ts';
import { alertAboutOrder } from './staff-alerts.ts';
import { buyerFrom, money, openWarehouses, priceBasket, promisedDay, readLines, routeCopies, rupees, shelvesFor, type Format, type Priced, deliveryRates } from './customer-pricing.ts';
import { lockShelves, moveCopies } from './customer-stock.ts';
import { ApiError } from './errors.ts';
import { issueInvoice } from './invoice-make.ts';
import { ownedAlready } from './library.ts';
import { accessHashFor, addEvent, cancelLocked, lockOrder, ownOrder, releaseExpired, type OrderStatus } from './orders.ts';
import { needGateway, startPayment, type PaymentStart } from './payments.ts';
import { courierReaches } from './courier.ts';
import { PINCODE_PROBLEM, placeOf } from './pincodes.ts';

export const HOLD_MINUTES = 30;
const ORDERS_AN_HOUR = 10;

/* ---- "Deliver to" on the book page ---- */
export interface Delivery { serviceable: boolean; digital: boolean; warehouseId: string | null; days: number | null; arrivesBy: string | null; city: string; states: string[] }

const DeliveryInput = z.object({ pincode: z.string(), bookId: z.string(), format: z.enum(['hardcover', 'paperback', 'ebook']), qty: z.coerce.number().int().min(1).max(10).catch(1) });

export async function deliveryFor(input: unknown): Promise<Delivery> {
  const parsed = DeliveryInput.safeParse(input);
  if (!parsed.success) throw new ApiError('not_found', 'That edition does not exist.', 404);
  const { pincode, bookId, format, qty } = parsed.data;
  const place = placeOf(pincode);
  if (!place) {
    const message = /^\d{6}$/.test(pincode) ? PINCODE_PROBLEM : 'Enter a 6-digit pincode.';
    throw new ApiError('bad_pincode', message, 422, undefined, { pincode: message });
  }
  const db = database();
  const [edition] = await db.select({ id: editions.id }).from(editions).where(and(eq(editions.bookId, bookId), eq(editions.format, format), eq(editions.active, true)));
  if (!edition) throw new ApiError('not_found', 'That edition does not exist.', 404);
  const where = { city: place.city, states: place.states };
  if (format === 'ebook') return { serviceable: true, digital: true, warehouseId: null, days: 0, arrivesBy: null, ...where };
  await releaseExpired();
  const route = routeCopies(await openWarehouses(db), await shelvesFor(db, [edition.id]), edition.id, pincode, qty);
  return { serviceable: route !== null, digital: false, warehouseId: route?.warehouseId ?? null, days: route?.days ?? null, arrivesBy: route ? promisedDay(route.days) : null, ...where };
}

/* ---- placing an order ---- */
const CheckoutInput = z.object({
  requestKey: z.string().regex(/^[A-Za-z0-9-]{16,80}$/), lines: z.unknown(), coupon: z.string().max(40).catch(''), contact: z.unknown(), address: z.unknown(),
  paymentMethod: z.string().catch(''), shownTotal: z.number().optional().catch(undefined), replaces: z.string().max(40).optional().catch(undefined),
});
type Method = 'UPI' | 'Card' | 'COD';
const isMethod = (value: string, physical: boolean): value is Method => value === 'UPI' || value === 'Card' || (physical && value === 'COD');

export interface Placed { orderId: string; status: OrderStatus; total: number; payment: PaymentStart | null }

export async function placeOrder(visitor: Visitor, input: unknown): Promise<Placed> {
  const { sessionId } = visitor;
  if (!sessionId) throw new Error('An order needs a session');
  const parsed = CheckoutInput.safeParse(input);
  if (!parsed.success) throw new ApiError('bad_request', 'The order could not be read. Please refresh the page and try again.');
  const { coupon, paymentMethod, shownTotal, replaces } = parsed.data;
  const lines = readLines(parsed.data.lines);
  const physical = lines.some((l) => l.format !== 'ebook');
  const { person, fields } = readPerson(parsed.data.contact, { email: true, phone: true });
  const place = physical ? readAddress(parsed.data.address) : null;
  const method = isMethod(paymentMethod, physical) ? paymentMethod : null;
  refuse({ ...fields, ...place?.fields, ...(method ? {} : { payment: 'Choose a payment method.' }) });
  if (!method) throw new Error('A method was checked above');
  if (method !== 'COD') needGateway();
  const pincode = place?.address?.pincode ?? '';
  const copies = lines.reduce((sum, l) => sum + (l.format === 'ebook' ? 0 : l.qty), 0);
  if (copies && !(await courierReaches(pincode, copies, method === 'COD'))) {
    const why = method === 'COD' ? 'No courier takes cash on delivery to this pincode. Try paying online.' : 'No courier delivers to this pincode.';
    refuse({ pincode: why });
  }

  await releaseExpired();
  /* A key belongs to the session that made it, so it says nothing about anyone else's order. */
  const requestKey = `${sessionId}:${parsed.data.requestKey}`;
  const placed = await database().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`order-key:${requestKey}`}, 0))`);
    const [again] = await tx.select().from(orders).where(eq(orders.requestKey, requestKey));
    if (again) {
      if (again.status === 'cancelled') throw new ApiError('order_lapsed', 'That order was cancelled. Please place it again.', 409);
      return { id: again.id, status: again.status, totalPaise: again.totalPaise };
    }
    return makeOrder(tx, { visitor, sessionId, requestKey, lines, coupon, person, address: place?.address ?? null, method, shownTotal, replaces });
  });
  return {
    orderId: placed.id, status: placed.status, total: rupees(placed.totalPaise),
    payment: placed.status === 'pending_payment' ? await startPayment(visitor, placed.id) : null,
  };
}

interface NewOrder {
  visitor: Visitor; sessionId: string; requestKey: string; lines: { bookId: string; format: Format; qty: number }[]; coupon: string; person: Person; address: Address | null;
  method: Method; shownTotal: number | undefined; replaces: string | undefined;
}

async function makeOrder(tx: Tx, o: NewOrder): Promise<{ id: string; status: OrderStatus; totalPaise: number }> {
  const buyer = buyerFrom(o.visitor, o.person);
  const code = o.coupon.trim().toUpperCase();
  /* One order at a time for each person and each offer, so limits cannot be passed by ordering twice at once. */
  const turns = [...[...buyer.emails, ...buyer.phones].map((c) => `buyer:${c}`), ...(code ? [`offer:${code}`] : [])].sort();
  for (const key of turns) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  await refuseBlocked(tx, o.visitor, o.person);
  await refuseTooMany(tx, o.person);
  await refuseOwned(tx, o);

  const old = o.replaces ? await replacedOrder(tx, o.visitor, o.replaces) : null;
  if (old) {
    /* Both orders' shelves are taken together, always in the same order, before anything moves. */
    const [before, now] = [await tx.select({ id: orderLines.editionId }).from(orderLines).where(eq(orderLines.orderId, old.id)), await tx.select({ id: editions.id }).from(editions).where(or(...o.lines.map((l) => and(eq(editions.bookId, l.bookId), eq(editions.format, l.format)))))];
    await lockShelves(tx, [...before, ...now].flatMap(({ id }) => (id ? [id] : [])));
    await cancelLocked(tx, old, 'replaced', { tell: false });
  }
  const priced = await priceBasket(tx, { lines: o.lines, coupon: code, pincode: o.address?.pincode ?? '', buyer }, tx);
  const short = priced.lines.find((l) => !l.inStock);
  if (short) throw new ApiError('out_of_stock', `${short.title} does not have enough stock. Lower its quantity.`, 409, undefined, { bookId: short.bookId, format: short.format });
  if (priced.coupon.status === 'invalid') throw new ApiError('offer_refused', await offerMessage(tx, o.visitor, code, priced), 409, undefined, { coupon: priced.coupon.message });
  if (o.shownTotal !== undefined && Math.round(o.shownTotal * 100) !== priced.totalPaise) throw new ApiError('price_changed', `The total is now ${money(priced.totalPaise)}. Please check it and order again.`, 409);
  if (o.method === 'COD') {
    const { codLimitPaise } = await deliveryRates(tx);
    if (codLimitPaise && priced.totalPaise > codLimitPaise) throw new ApiError('cod_limit', `Cash on delivery is for orders up to ${money(codLimitPaise)}. Please pay online for this one.`, 409);
  }
  return saveOrder(tx, o, priced);
}

async function saveOrder(tx: Tx, o: NewOrder, priced: Priced): Promise<{ id: string; status: OrderStatus; totalPaise: number }> {
  const { rows } = await tx.execute<{ id: string }>(sql`select 'IF-' || nextval('order_number') as id`);
  const id = rows[0]?.id;
  if (!id) throw new Error('No order number was given');
  /* When an offer covers all of it, there is nothing to pay. */
  const free = o.method !== 'COD' && priced.totalPaise === 0;
  const status = o.method === 'COD' ? 'confirmed' : free ? 'paid' : 'pending_payment';
  const [order] = await tx.insert(orders).values({
    id, userId: o.visitor.userId, sessionId: o.sessionId, requestKey: o.requestKey, accessHash: accessHashFor(id, o.requestKey), status, ...o.person, address: o.address, method: o.method,
    subtotalPaise: priced.subtotalPaise, discountPaise: priced.discountPaise, shippingPaise: priced.shippingPaise, totalPaise: priced.totalPaise,
    offerCode: priced.coupon.code || null, promisedBy: priced.promisedBy, holdUntil: status === 'pending_payment' ? new Date(Date.now() + HOLD_MINUTES * 60_000) : null,
  }).returning();
  if (!order) throw new Error('The order could not be saved');
  await tx.insert(orderLines).values(priced.lines.map((l) => ({
    orderId: id, editionId: l.editionId, bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unitPaise: l.unitPaise, discountPaise: l.discountPaise, hsn: l.hsn, warehouseId: l.warehouseId,
  })));
  await moveCopies(tx, 'reserved', id, priced.lines.flatMap(({ editionId, warehouseId, qty }) => (warehouseId ? [{ editionId, warehouseId, qty }] : [])));
  await addEvent(tx, id, status);
  if (status !== 'pending_payment') {
    await tx.insert(payments).values({ orderId: id, status: free ? 'paid' : 'cash_due', amountPaise: priced.totalPaise, reference: o.method === 'COD' && priced.totalPaise === 0 ? 'NOTHING DUE' : null });
    if (!order.address) await issueInvoice(tx, order);
    await queueNotice(tx, id, 'order_confirmed');
    await alertAboutOrder(tx, id, 'staff_new_order');
  }
  return { id, status, totalPaise: priced.totalPaise };
}

/* The unpaid order this one takes the place of. Anything else named here is left alone. */
async function replacedOrder(tx: Tx, visitor: Visitor, orderId: string) {
  try {
    await ownOrder(tx, visitor, orderId);
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
  const order = await lockOrder(tx, orderId);
  return order.status === 'pending_payment' ? order : null;
}

/* When the code is held by the visitor's own unpaid order, say so, because they can do something about it. */
async function offerMessage(tx: Tx, visitor: Visitor, code: string, priced: Priced): Promise<string> {
  const mine = [eq(orders.sessionId, visitor.sessionId ?? sql`null`), ...(visitor.userId ? [eq(orders.userId, visitor.userId)] : [])];
  const [held] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.status, 'pending_payment'), eq(orders.offerCode, code), or(...mine))).limit(1);
  return held ? `Your unpaid order ${held.id} is using ${code}. Pay for it or cancel it first.` : priced.coupon.message;
}

async function refuseBlocked(tx: Tx, visitor: Visitor, person: Person): Promise<void> {
  const same = [eq(users.email, person.email), eq(users.phone, person.phone), ...(visitor.userId ? [eq(users.id, visitor.userId)] : [])];
  const [account] = await tx.select({ id: users.id }).from(users).where(and(isNotNull(users.blockedAt), or(...same))).limit(1);
  /* What staff blocked, by the contacts typed now and by those proven on the account. */
  const contacts = [eq(customerRecords.email, person.email), eq(customerRecords.phone, person.phone), ...(visitor.email ? [eq(customerRecords.email, visitor.email)] : []), ...(visitor.phone ? [eq(customerRecords.phone, visitor.phone)] : [])];
  const [record] = await tx.select({ id: customerRecords.id }).from(customerRecords).where(and(isNotNull(customerRecords.blockedAt), or(...contacts))).limit(1);
  if (account || record) throw new ApiError('blocked', 'We are not able to take orders from this account. Please write to us from the Contact page.', 403);
}

/* Nobody needs a second copy of a download. Only a signed-in buyer can be told, since it says what they own. */
async function refuseOwned(tx: Tx, { visitor, lines }: NewOrder): Promise<void> {
  const wanted = lines.filter((l) => l.format === 'ebook').map((l) => l.bookId);
  const [owned] = visitor.userId && wanted.length ? await ownedAlready(tx, visitor.userId, wanted) : [];
  if (owned) throw new ApiError('already_owned', `${owned.title} is already in your library. Please take the e-book out of your cart.`, 409, undefined, { bookId: owned.bookId, format: 'ebook' });
}

async function refuseTooMany(tx: Tx, person: Person): Promise<void> {
  const [recent] = await tx.select({ n: count() }).from(orders).where(and(or(eq(orders.email, person.email), eq(orders.phone, person.phone)), gt(orders.createdAt, new Date(Date.now() - 3_600_000))));
  if ((recent?.n ?? 0) >= ORDERS_AN_HOUR) throw new ApiError('too_many', 'You have placed many orders in the last hour. Please try again a little later.', 429);
}
