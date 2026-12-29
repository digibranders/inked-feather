/* Orders from bookshops and libraries. The price is fixed when the order is written down. Copies leave the shelves, and the invoice
   is made, when it is dispatched. */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, editions, stock, stockMoves, tradeLines, tradeOrders, invoices } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import { Reference } from './admin-orders.ts';
import type { Tx } from './customer-auth.ts';
import { rupees, type Format } from './customer-pricing.ts';
import { lockShelves } from './customer-stock.ts';
import { ApiError } from './errors.ts';
import { issueTradeInvoice } from './invoice-make.ts';
import { stateNamed } from './pincodes.ts';
import { can, type StaffMember } from './staff-auth.ts';

type TradeRow = typeof tradeOrders.$inferSelect;
type TradeLine = typeof tradeLines.$inferSelect;
export const TRADE_MINIMUM = 10;
const NEXT: Readonly<Partial<Record<TradeRow['status'], TradeRow['status']>>> = { enquiry: 'quoted', quoted: 'confirmed', confirmed: 'dispatched', dispatched: 'paid' };

export interface AdminTrade {
  id: string; shop: string; email: string; address: string; city: string; state: string; pincode: string; gstin: string; discount: number; status: TradeRow['status']; total: number;
  placed: string; reference: string; invoice: string; lines: { bookId: string; title: string; format: Format; qty: number; unit: number }[];
}
const lineWorth = (line: TradeLine, percent: number): number => line.unitPaise * line.qty - Math.round((line.unitPaise * line.qty * percent) / 100);

export async function adminTrade(person: StaffMember, db: ReturnType<typeof database> | Tx = database()): Promise<AdminTrade[]> {
  if (!can(person, 'trade')) return [];
  const rows = await db.select().from(tradeOrders).orderBy(desc(tradeOrders.createdAt)).limit(300);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const lines = Map.groupBy(await db.select().from(tradeLines).where(inArray(tradeLines.tradeId, ids)).orderBy(asc(tradeLines.title), asc(tradeLines.format)), (l) => l.tradeId);
  const bills = new Map((await db.select({ number: invoices.number, tradeId: invoices.tradeId }).from(invoices).where(inArray(invoices.tradeId, ids))).map((i) => [i.tradeId, i.number]));
  return rows.map((t) => {
    const own = lines.get(t.id) ?? [];
    return {
      id: t.id, shop: t.shop, email: t.email, address: t.address, city: t.city, state: t.state, pincode: t.pincode, gstin: t.gstin, discount: t.discountPercent, status: t.status,
      total: rupees(own.reduce((n, l) => n + lineWorth(l, t.discountPercent), 0)), placed: t.createdAt.toISOString(), reference: t.reference ?? '', invoice: bills.get(t.id) ?? '',
      lines: own.map((l) => ({ bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unit: rupees(l.unitPaise) })),
    };
  });
}

const words = (least: number, most: number, message: string) => z.string().trim().min(least, message).max(most, message);
const COPIES = 'Copies are whole numbers';
const DISCOUNT = 'The trade discount is a whole number from 0 to 55 percent';
export const TradeInput = z.object({
  shop: words(2, 80, 'Name the shop or library'), email: z.string().trim().toLowerCase().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address').max(120),
  address: words(5, 200, 'Enter the shop’s address, for the invoice'), city: words(2, 60, 'Say which city'), state: z.string().transform(stateNamed).refine(Boolean, 'Choose the state'), pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter the 6 digit pincode'),
  gstin: z.string().trim().toUpperCase().refine((v) => !v || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(v), 'That GSTIN does not have the 15-character format'),
  discount: z.number({ error: DISCOUNT }).int(DISCOUNT).min(0, DISCOUNT).max(55, DISCOUNT),
  lines: z.array(z.object({ bookId: z.string(), format: z.enum(['hardcover', 'paperback']), qty: z.number({ error: COPIES }).int(COPIES).min(1, COPIES).max(100_000, COPIES) })).min(1, 'Choose at least one book').max(50),
});
export async function addTrade({ lines, discount, ...buyer }: z.infer<typeof TradeInput>, person: StaffMember): Promise<void> {
  if (lines.reduce((n, l) => n + l.qty, 0) < TRADE_MINIMUM) throw new ApiError('invalid', `Trade orders start at ${TRADE_MINIMUM} copies.`, 422);
  await database().transaction(async (tx) => {
    const sold = await tx.select({ id: editions.id, bookId: editions.bookId, format: editions.format, pricePaise: editions.pricePaise, title: books.title, hsn: books.hsn }).from(editions)
      .innerJoin(books, eq(books.id, editions.bookId)).where(and(eq(editions.active, true), inArray(editions.bookId, lines.map((l) => l.bookId))));
    const priced = lines.map((l) => {
      const edition = sold.find((e) => e.bookId === l.bookId && e.format === l.format);
      if (!edition) throw new ApiError('not_found', `${sold.find((e) => e.bookId === l.bookId)?.title ?? 'That book'} is not sold in ${l.format}.`, 404);
      return { editionId: edition.id, bookId: l.bookId, title: edition.title, format: l.format, qty: l.qty, unitPaise: edition.pricePaise, hsn: edition.hsn };
    });
    const [made] = await tx.insert(tradeOrders).values({ ...buyer, discountPercent: discount }).returning({ id: tradeOrders.id });
    if (!made) throw new Error('The trade order could not be saved');
    await tx.insert(tradeLines).values(priced.map((l) => ({ ...l, tradeId: made.id })));
    await logActivity(tx, person, `Added a trade order from ${buyer.shop}`, made.id);
  });
}

async function lockTrade(tx: Tx, id: string): Promise<TradeRow> {
  const [trade] = await tx.select().from(tradeOrders).where(eq(tradeOrders.id, id)).for('update');
  if (!trade) throw new ApiError('not_found', 'We could not find that trade order.', 404);
  return trade;
}

/* Copies come from whichever warehouses have the most free. Copies set aside for readers' orders are left alone. */
async function takeCopies(tx: Tx, trade: TradeRow, lines: TradeLine[], staffId: string): Promise<string | null> {
  const shelves = await lockShelves(tx, lines.flatMap((l) => l.editionId ?? []));
  const sent = new Map<string, number>();
  for (const line of lines) {
    const own = shelves.filter((s) => s.editionId === line.editionId);
    const free = own.reduce((n, s) => n + Math.max(0, s.free), 0);
    if (free < line.qty) throw new ApiError('not_enough', `Only ${free} ${free === 1 ? 'copy' : 'copies'} of ${line.title} can be sent. Order a print run first.`, 409);
    const from: Record<string, number> = {};
    for (let left = line.qty; left > 0;) {
      const fullest = own.reduce((a, b) => (b.free > a.free ? b : a));
      const take = Math.min(left, fullest.free);
      fullest.free -= take;
      left -= take;
      from[fullest.warehouseId] = (from[fullest.warehouseId] ?? 0) + take;
      sent.set(fullest.warehouseId, (sent.get(fullest.warehouseId) ?? 0) + take);
      await tx.update(stock).set({ onHand: sql`${stock.onHand} - ${take}` }).where(and(eq(stock.editionId, fullest.editionId), eq(stock.warehouseId, fullest.warehouseId)));
      await tx.insert(stockMoves).values({ editionId: fullest.editionId, warehouseId: fullest.warehouseId, change: -take, reason: 'sold', staffId, note: trade.id });
    }
    await tx.update(tradeLines).set({ sentFrom: from }).where(eq(tradeLines.id, line.id));
  }
  return [...sent].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export const TradeStepInput = z.object({ to: z.enum(['quoted', 'confirmed', 'dispatched', 'paid']), reference: Reference.optional() });
const DONE = { quoted: 'Quote sent', confirmed: 'Trade order confirmed', dispatched: 'Trade order dispatched', paid: 'Trade order paid' } as const;
export async function stepTrade(id: string, { to, reference }: z.infer<typeof TradeStepInput>, person: StaffMember): Promise<void> {
  if (to === 'paid') {
    if (!can(person, 'payments.record')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
    if (!reference) throw new ApiError('invalid', 'Enter the bank reference: 6 to 30 letters and digits.', 422);
  }
  await database().transaction(async (tx) => {
    const trade = await lockTrade(tx, id);
    if (NEXT[trade.status] !== to) throw new ApiError('wrong_step', `This order is ${trade.status}, so it cannot become ${to}.`, 409);
    if (to === 'dispatched') {
      const lines = await tx.select().from(tradeLines).where(eq(tradeLines.tradeId, id)).orderBy(asc(tradeLines.title), asc(tradeLines.format), asc(tradeLines.id));
      await issueTradeInvoice(tx, trade, lines, await takeCopies(tx, trade, lines, person.id));
    }
    await tx.update(tradeOrders).set({ status: to, ...(to === 'dispatched' ? { dispatchedAt: new Date() } : {}), ...(to === 'paid' ? { paidAt: new Date(), reference } : {}) }).where(eq(tradeOrders.id, id));
    await logActivity(tx, person, DONE[to], id);
  });
}

export async function cancelTrade(id: string, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const trade = await lockTrade(tx, id);
    if (!['enquiry', 'quoted', 'confirmed'].includes(trade.status)) throw new ApiError('wrong_step', `This order is ${trade.status}, so it cannot be cancelled.`, 409);
    await tx.update(tradeOrders).set({ status: 'cancelled' }).where(eq(tradeOrders.id, id));
    await logActivity(tx, person, 'Cancelled a trade order', id);
  });
}
