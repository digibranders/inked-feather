/* What was sold, over any dates, worked out from the orders themselves. The GST report is worked out from the invoices and credit notes. */
import { and, asc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { authors, books, creditNotes, invoices, orderEvents, orderLines, orders, returns, tradeLines, tradeOrders, warehouses } from '../../db/schema.ts';
import type { Tx } from './customer-auth.ts';
import { rupees, type Format } from './customer-pricing.ts';
import { ApiError } from './errors.ts';
import { dayInIndia, paidForLine, splitTax } from './invoice-make.ts';
import type { InvoiceBody } from './invoice-types.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;

const allow = (person: StaffMember): void => {
  if (!can(person, 'sales.view')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
};
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (day: string): boolean => DAY_SHAPE.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
/* Midnight in India at the start of a day. */
export const startOfDay = (day: string): Date => new Date(`${day}T00:00:00+05:30`);
export const dayAfter = (day: string, days = 1): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

/* ---- every copy sold and kept ---- */
export interface SoldLine {
  bookId: string; format: Format; qty: number; paise: number;
  /* "earnedAt" is when it was delivered, handed over as a download, or paid for by a bookshop. Empty until then. */
  soldAt: Date; earnedAt: Date | null; place: string;
}
/* Books sent back, orders cancelled and parcels never delivered are left out. */
export async function soldCopies(db: Reader, dates?: { from: Date; until: Date }): Promise<SoldLine[]> {
  const within = (column: typeof orders.createdAt | typeof tradeOrders.dispatchedAt): SQL | undefined => (dates ? and(gte(column, dates.from), lt(column, dates.until)) : undefined);
  const rows = await db.select({ order: { id: orders.id, status: orders.status, address: orders.address, createdAt: orders.createdAt }, line: orderLines, back: returns.status })
    .from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).leftJoin(returns, and(eq(returns.orderLineId, orderLines.id), inArray(returns.status, ['received', 'refunded']), eq(returns.resolution, 'refund')))
    .where(and(inArray(orders.status, ['confirmed', 'paid', 'packed', 'shipped', 'delivered']), within(orders.createdAt))).orderBy(asc(orderLines.id));
  const delivered = new Map((await db.select({ orderId: orderEvents.orderId, at: orderEvents.createdAt }).from(orderEvents).innerJoin(orders, eq(orders.id, orderEvents.orderId))
    .where(and(eq(orderEvents.status, 'delivered'), within(orders.createdAt)))).map((e) => [e.orderId, e.at]));
  const shop = [...Map.groupBy(rows, (r) => r.order.id).values()].flatMap((own) => {
    const order = own[0]?.order;
    if (!order) return [];
    const earnedAt = order.status === 'delivered' ? delivered.get(order.id) ?? order.createdAt : order.address ? null : order.createdAt;
    return own.filter((r) => !r.back).map(({ line }) => ({ bookId: line.bookId, format: line.format, qty: line.qty, paise: paidForLine(line), soldAt: order.createdAt, earnedAt, place: line.warehouseId ?? 'download' }));
  });
  const trade = await db.select({ line: tradeLines, discount: tradeOrders.discountPercent, sentAt: tradeOrders.dispatchedAt, paidAt: tradeOrders.paidAt }).from(tradeLines).innerJoin(tradeOrders, eq(tradeOrders.id, tradeLines.tradeId))
    .where(and(inArray(tradeOrders.status, ['dispatched', 'paid']), within(tradeOrders.dispatchedAt)));
  return [...shop, ...trade.flatMap(({ line, discount, sentAt, paidAt }) => (sentAt ? [{
    bookId: line.bookId, format: line.format, qty: line.qty, paise: line.unitPaise * line.qty - Math.round((line.unitPaise * line.qty * discount) / 100), soldAt: sentAt, earnedAt: paidAt, place: 'trade',
  }] : []))];
}

/* ---- sales ---- */
const GROUPS = ['book', 'author', 'warehouse', 'format'] as const;
const FORMATS: Readonly<Record<Format, string>> = { hardcover: 'Hardcover', paperback: 'Paperback', ebook: 'E-book' };
const LONGEST = 1100;
const Dates = z.object({ from: z.string().refine(isDay), to: z.string().refine(isDay) }).refine((d) => d.from <= d.to && Date.parse(d.to) - Date.parse(d.from) <= LONGEST * 86_400_000);
export function readDates(input: { from: string; to: string }): { from: string; to: string } {
  const read = Dates.safeParse(input);
  if (!read.success) throw new ApiError('invalid', 'Choose a first and last day, at most three years apart.', 422);
  return read.data;
}

export interface SalesReport { from: string; to: string; rows: { key: string; name: string; copies: number; revenue: number }[] }
export async function salesReport(person: StaffMember, input: { from: string; to: string; by: string }): Promise<SalesReport> {
  allow(person);
  const { from, to } = readDates(input);
  const by = GROUPS.find((g) => g === input.by);
  if (!by) throw new ApiError('invalid', 'Choose what to group the sales by.', 422);
  const db = database();
  const sold = await soldCopies(db, { from: startOfDay(from), until: startOfDay(dayAfter(to)) });
  const known = new Map((await db.select({ id: books.id, title: books.title, authorId: books.authorId, author: authors.name }).from(books).innerJoin(authors, eq(authors.id, books.authorId))).map((b) => [b.id, b]));
  const places = new Map<string, string>([['download', 'E-book downloads'], ['trade', 'Trade orders'], ...(await db.select({ id: warehouses.id, city: warehouses.city }).from(warehouses)).map((w): [string, string] => [w.id, w.city])]);
  const keyOf = (l: SoldLine): [string, string] => {
    if (by === 'format') return [l.format, FORMATS[l.format]];
    if (by === 'warehouse') return [l.place, places.get(l.place) ?? l.place];
    const book = known.get(l.bookId);
    return by === 'author' ? [book?.authorId ?? '', book?.author ?? 'Unknown author'] : [l.bookId, book?.title ?? l.bookId];
  };
  const rows = new Map<string, { key: string; name: string; copies: number; paise: number }>();
  for (const line of sold) {
    const [key, name] = keyOf(line);
    const row = rows.get(key) ?? { key, name, copies: 0, paise: 0 };
    row.copies += line.qty;
    row.paise += line.paise;
    rows.set(key, row);
  }
  return { from, to, rows: [...rows.values()].sort((a, b) => b.paise - a.paise || a.name.localeCompare(b.name)).map(({ paise, ...r }) => ({ ...r, revenue: rupees(paise) })) };
}

/* ---- GST ---- */
interface TaxRow { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }
export interface GstReport {
  month: string; months: string[]; invoices: number; credits: number; taxable: number; tax: number; total: number; rows: TaxRow[];
  /* One row for each line of each document. A credit note's are below zero. */
  register: { number: string; date: string; saleId: string; buyer: string; gstin: string; placeOfSupply: string; hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }[];
}

export async function gstReport(person: StaffMember, asked: string): Promise<GstReport> {
  allow(person);
  const month = asked || dayInIndia(new Date()).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError('invalid', 'Choose a month.', 422);
  const [year = 0, number = 0] = month.split('-').map(Number);
  const next = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
  const [from, until] = [startOfDay(`${month}-01`), startOfDay(`${next}-01`)];
  const db = database();
  const bills = await db.select({ body: invoices.body }).from(invoices).where(and(gte(invoices.issuedAt, from), lt(invoices.issuedAt, until))).orderBy(asc(invoices.number));
  const notes = await db.select({ body: creditNotes.body }).from(creditNotes).where(and(gte(creditNotes.issuedAt, from), lt(creditNotes.issuedAt, until))).orderBy(asc(creditNotes.number));
  const { rows: used } = await db.execute<{ month: string }>(sql`
    select distinct to_char(issued_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month from (select issued_at from invoices union all select issued_at from credit_notes) d`);

  const signed: { body: InvoiceBody; sign: 1 | -1 }[] = [...bills.map(({ body }) => ({ body, sign: 1 as const })), ...notes.map(({ body }) => ({ body, sign: -1 as const }))];
  const lines = signed.flatMap(({ body, sign }) => body.lines.map((l) => {
    const tax = splitTax(l.taxPaise, body.intraState);
    return { body, hsn: l.hsn, rate: l.rate, taxable: sign * l.taxablePaise, cgst: sign * tax.cgst, sgst: sign * tax.sgst, igst: sign * tax.igst };
  }));
  const rows = new Map<string, TaxRow>();
  for (const l of lines) {
    const key = `${l.hsn}|${l.rate}`;
    const row = rows.get(key) ?? { hsn: l.hsn, rate: l.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
    row.taxable += l.taxable; row.cgst += l.cgst; row.sgst += l.sgst; row.igst += l.igst;
    row.total += l.taxable + l.cgst + l.sgst + l.igst;
    rows.set(key, row);
  }
  const list = [...rows.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
  const sum = (value: (row: TaxRow) => number): number => rupees(list.reduce((n, r) => n + value(r), 0));
  return {
    month, months: [...new Set([dayInIndia(new Date()).slice(0, 7), ...used.map((u) => u.month)])].sort().reverse(), invoices: bills.length, credits: notes.length,
    taxable: sum((r) => r.taxable), tax: sum((r) => r.cgst + r.sgst + r.igst), total: sum((r) => r.total),
    rows: list.map((r) => ({ ...r, taxable: rupees(r.taxable), cgst: rupees(r.cgst), sgst: rupees(r.sgst), igst: rupees(r.igst), total: rupees(r.total) })),
    register: lines.map(({ body, ...l }) => ({
      number: body.number, date: body.issuedOn, saleId: body.saleId, buyer: body.buyer.name, gstin: body.buyer.gstin, placeOfSupply: body.placeOfSupply,
      hsn: l.hsn, rate: l.rate, taxable: rupees(l.taxable), cgst: rupees(l.cgst), sgst: rupees(l.sgst), igst: rupees(l.igst),
    })),
  };
}
