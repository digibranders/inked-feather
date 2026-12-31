/* What a basket costs. The shop's pages show prices, but only this file decides what is owed. */
import { and, asc, count, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { database, type Database } from '../../db/client.ts';
import { authors, books, editions, files, offers, orders, settings, stock, warehouses } from '../../db/schema.ts';
import type { Tx, Visitor } from './customer-auth.ts';
import { lockShelves } from './customer-stock.ts';
import { ApiError } from './errors.ts';

export const DAYS_NEAR = 3;
export const DAYS_FAR = 6;
const MOST_COPIES = 10;
const MOST_LINES = 50;

export const rupees = (paise: number): number => paise / 100;
export const money = (paise: number): string => `₹${rupees(paise).toLocaleString('en-IN')}`;
export const indiaDay = (date: Date): string => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const promisedDay = (days: number): string => indiaDay(new Date(Date.now() + days * 86_400_000));

type Reader = Database | Tx;
export type Format = 'hardcover' | 'paperback' | 'ebook';
export interface CartLine { bookId: string; format: Format; qty: number }
export interface PricedLine extends CartLine {
  editionId: string; title: string; genre: string; hsn: string; unitPaise: number; mrpPaise: number | null;
  discountPaise: number; warehouseId: string | null; days: number; inStock: boolean;
}
export interface Priced {
  lines: PricedLine[]; subtotalPaise: number; discountPaise: number; shippingPaise: number; totalPaise: number;
  coupon: { code: string; status: 'none' | 'applied' | 'invalid'; message: string };
  promisedBy: string | null;
}
/* Everything we know about the person, to count what they have used. */
export interface Buyer { userId: string | null; emails: string[]; phones: string[] }

const Lines = z.array(z.object({ bookId: z.string().max(200), format: z.enum(['hardcover', 'paperback', 'ebook']), qty: z.coerce.number().catch(1) }));

/* The same edition twice becomes one line, and an e-book is only ever bought once. */
export function readLines(input: unknown): CartLine[] {
  const parsed = Lines.safeParse(input);
  if (!parsed.success || !parsed.data.length) throw new ApiError('empty_cart', 'Your cart is empty.');
  const merged = new Map<string, CartLine>();
  for (const line of parsed.data) {
    const key = `${line.bookId}|${line.format}`;
    const qty = Math.max(1, Math.floor(line.qty) || 1) + (merged.get(key)?.qty ?? 0);
    merged.set(key, { ...line, qty: line.format === 'ebook' ? 1 : Math.min(MOST_COPIES, qty) });
  }
  if (merged.size > MOST_LINES) throw new ApiError('too_many', `An order can hold ${MOST_LINES} different books. Please split it in two.`);
  return [...merged.values()];
}

/* An e-book is on sale only when there is a file to hand over. */
export const hasFile = sql<boolean>`(${editions.format} <> 'ebook' or exists (select 1 from ${files} where ${files.bookId} = ${editions.bookId} and ${files.kind} = 'ebook'))`;

/* The shop's name for a message: what the publisher typed, or else the address. */
const shopName = (link: { url: string; label: string }): string => link.label || new URL(link.url).hostname.replace(/^www\./, '');

async function editionsFor(db: Reader, lines: CartLine[]) {
  const rows = await db.select({ id: editions.id, bookId: books.id, format: editions.format, title: books.title, genre: books.genre, hsn: books.hsn, pricePaise: editions.pricePaise, mrpPaise: editions.mrpPaise, sales: books.sales })
    .from(editions).innerJoin(books, eq(books.id, editions.bookId)).innerJoin(authors, eq(authors.id, books.authorId))
    .where(and(inArray(books.id, [...new Set(lines.map((l) => l.bookId))]), eq(editions.active, true), eq(books.state, 'live'), eq(authors.state, 'live'), or(hasFile, sql`${books.sales} ? 'ebook'`)));
  return lines.map((line) => {
    const edition = rows.find((r) => r.bookId === line.bookId && r.format === line.format);
    const link = edition?.sales[line.format === 'ebook' ? 'ebook' : 'print'];
    /* The same code as a book taken off sale, so the shop drops the line from the cart. */
    if (edition && link) throw new ApiError('book_gone', `${edition.title} is sold on ${shopName(link)} in this format. Please remove it.`, 409, undefined, { bookId: line.bookId, format: line.format });
    if (!edition) throw new ApiError('book_gone', 'A book in your cart is no longer sold. Please remove it.', 404, undefined, { bookId: line.bookId, format: line.format });
    return { line, edition };
  });
}

/* The warehouse that serves the pincode if it holds enough, else the next one that does. */
interface Shelf { editionId: string; warehouseId: string; free: number }
interface Warehouse { id: string; zones: string[] }
export function routeCopies(places: Warehouse[], shelves: Shelf[], editionId: string, pincode: string, qty: number): { warehouseId: string; days: number } | null {
  const home = places.find((w) => w.zones.includes(pincode[0] ?? '')) ?? places[0];
  if (!home) return null;
  const found = [home, ...places.filter((w) => w !== home)].find((w) => shelves.some((s) => s.editionId === editionId && s.warehouseId === w.id && s.free >= qty));
  return found ? { warehouseId: found.id, days: found === home ? DAYS_NEAR : DAYS_FAR } : null;
}

export async function shelvesFor(db: Reader, editionIds: string[]): Promise<Shelf[]> {
  if (!editionIds.length) return [];
  const rows = await db.select().from(stock).where(inArray(stock.editionId, editionIds));
  return rows.map((r) => ({ editionId: r.editionId, warehouseId: r.warehouseId, free: r.onHand - r.reserved }));
}
export const openWarehouses = (db: Reader): Promise<Warehouse[]> => db.select({ id: warehouses.id, zones: warehouses.zones }).from(warehouses).where(eq(warehouses.active, true)).orderBy(asc(warehouses.sortOrder), asc(warehouses.id));

/* A refused parcel costs the shop, so cash on delivery has a ceiling. 0 means none. */
export const COD_LIMIT_PAISE = 200_000;

export async function deliveryRates(db: Reader): Promise<{ feePaise: number; freeFromPaise: number; codLimitPaise: number }> {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'delivery'));
  return z.object({ feePaise: z.number().int().min(0), freeFromPaise: z.number().int().min(0), codLimitPaise: z.number().int().min(0).default(COD_LIMIT_PAISE) }).parse(row?.value);
}

/* ---- offers ---- */
const NOT_VALID = 'That discount code is not valid.';

async function offerFor(db: Reader, code: string, lines: PricedLine[], subtotal: number, buyer: Buyer): Promise<{ message: string; discountPaise: number; freeDelivery: boolean; covers: PricedLine[] }> {
  const no = (message: string) => ({ message, discountPaise: 0, freeDelivery: false, covers: [] });
  const [offer] = await db.select().from(offers).where(eq(offers.code, code));
  const now = new Date();
  if (!offer?.active || (offer.startsAt && offer.startsAt > now)) return no(NOT_VALID);
  if (offer.endsAt && indiaDay(offer.endsAt) < indiaDay(now)) return no(`${code} has ended.`);
  if (subtotal < offer.minOrderPaise) return no(`Add ${money(offer.minOrderPaise - subtotal)} more to use ${code}.`);
  const covers = lines.filter((l) => !offer.genre || l.genre === offer.genre);
  const base = covers.reduce((sum, l) => sum + l.unitPaise * l.qty, 0);
  if (!base) return no(`${code} is for ${offer.genre ?? 'other'} books only.`);
  if (offer.kind === 'delivery' && lines.every((l) => l.format === 'ebook')) return no(`${code} is for delivery, and this order has nothing to deliver.`);

  const same: SQL[] = [];
  if (buyer.userId) same.push(eq(orders.userId, buyer.userId));
  if (buyer.emails.length) same.push(inArray(orders.email, buyer.emails));
  if (buyer.phones.length) same.push(inArray(orders.phone, buyer.phones));
  const stands = ne(orders.status, 'cancelled');
  if (same.length) {
    const mine = await db.select({ code: orders.offerCode }).from(orders).where(and(stands, or(...same)));
    if (offer.firstOrderOnly && mine.length) return no(`${code} is for a first order only.`);
    if (mine.filter((o) => o.code === code).length >= offer.usesPerCustomer) return no(`You have already used ${code}.`);
  }
  if (offer.usesTotal !== null) {
    const [used] = await db.select({ n: count() }).from(orders).where(and(stands, eq(orders.offerCode, code)));
    if ((used?.n ?? 0) >= offer.usesTotal) return no(`${code} has been fully used.`);
  }
  const wholeRupees = Math.round((base * (offer.percent ?? 0)) / 10_000) * 100;
  return { message: '', discountPaise: offer.kind === 'percent' ? wholeRupees : offer.kind === 'amount' ? Math.min(offer.amountPaise ?? 0, base) : 0, freeDelivery: offer.kind === 'delivery', covers };
}

/* The discount is shared by price over the books it is for, and the last of them takes what is left over. */
function shareDiscount(discountPaise: number, covers: PricedLine[]): void {
  const base = covers.reduce((sum, l) => sum + l.unitPaise * l.qty, 0);
  let left = discountPaise;
  covers.forEach((line, i) => {
    line.discountPaise = i === covers.length - 1 ? left : Math.min(left, Math.round((discountPaise * line.unitPaise * line.qty) / Math.max(1, base)));
    left -= line.discountPaise;
  });
}

/* ---- the whole basket ---- */

/* With "lock", the shelves stay as they were read until the transaction ends, so what is promised can be set aside. */
export async function priceBasket(db: Reader, input: { lines: CartLine[]; coupon: string; pincode: string; buyer: Buyer }, lock?: Tx): Promise<Priced> {
  const found = await editionsFor(db, input.lines);
  const printed = found.filter((f) => f.line.format !== 'ebook').map((f) => f.edition.id);
  const [shelves, places, rates] = [lock ? await lockShelves(lock, printed) : await shelvesFor(db, printed), await openWarehouses(db), await deliveryRates(db)];

  const lines = found.map(({ line, edition }): PricedLine => {
    const digital = line.format === 'ebook';
    const route = digital || !input.pincode ? null : routeCopies(places, shelves, edition.id, input.pincode, line.qty);
    const anywhere = shelves.some((s) => s.editionId === edition.id && s.free >= line.qty);
    return {
      ...line, editionId: edition.id, title: edition.title, genre: edition.genre, hsn: digital ? '998431' : edition.hsn, unitPaise: edition.pricePaise, mrpPaise: edition.mrpPaise, discountPaise: 0,
      warehouseId: route?.warehouseId ?? null, days: route?.days ?? 0, inStock: digital || (input.pincode ? Boolean(route) : anywhere),
    };
  });
  const subtotalPaise = lines.reduce((sum, l) => sum + l.unitPaise * l.qty, 0);
  const code = input.coupon.trim().toUpperCase();
  const offer = code ? await offerFor(db, code, lines, subtotalPaise, input.buyer) : null;
  const discountPaise = offer?.discountPaise ?? 0;
  if (offer) shareDiscount(discountPaise, offer.covers);
  const shippingPaise = printed.length && !offer?.freeDelivery && subtotalPaise < rates.freeFromPaise ? rates.feePaise : 0;
  const slowest = Math.max(0, ...lines.map((l) => l.days));
  return {
    lines, subtotalPaise, discountPaise, shippingPaise, totalPaise: subtotalPaise - discountPaise + shippingPaise,
    coupon: { code: offer && !offer.message ? code : '', status: !offer ? 'none' : offer.message ? 'invalid' : 'applied', message: offer?.message ?? '' },
    promisedBy: slowest ? promisedDay(slowest) : null,
  };
}

export const buyerFrom = (visitor: Visitor, typed: { email?: string; phone?: string } = {}): Buyer => ({
  userId: visitor.userId,
  emails: [...new Set([visitor.email, typed.email].filter((v): v is string => Boolean(v)))],
  phones: [...new Set([visitor.phone, typed.phone].filter((v): v is string => Boolean(v)))],
});

export interface Quote {
  lines: { bookId: string; format: Format; qty: number; title: string; unit: number; mrp: number | null; total: number; days: number; inStock: boolean }[];
  subtotal: number; discount: number; shipping: number; total: number; coupon: Priced['coupon']; promisedBy: string | null;
}

const QuoteInput = z.object({ lines: z.unknown(), coupon: z.string().max(40).catch(''), pincode: z.string().regex(/^[1-9]\d{5}$/).catch('') });

export async function quote(input: unknown, visitor: Visitor): Promise<Quote> {
  const { lines, coupon, pincode } = QuoteInput.parse(input);
  const priced = await priceBasket(database(), { lines: readLines(lines), coupon, pincode, buyer: buyerFrom(visitor) });
  return {
    lines: priced.lines.map((l) => ({
      bookId: l.bookId, format: l.format, qty: l.qty, title: l.title, unit: rupees(l.unitPaise), mrp: l.mrpPaise === null ? null : rupees(l.mrpPaise),
      total: rupees(l.unitPaise * l.qty), days: l.days, inStock: l.inStock,
    })),
    subtotal: rupees(priced.subtotalPaise), discount: rupees(priced.discountPaise), shipping: rupees(priced.shippingPaise), total: rupees(priced.totalPaise),
    coupon: priced.coupon, promisedBy: priced.promisedBy,
  };
}
