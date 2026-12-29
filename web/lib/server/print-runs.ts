/* Copies ordered from printers. They can be sold only once they have arrived and been counted. */
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, editions, printRuns, stock, stockMoves, warehouses } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import type { Tx } from './customer-auth.ts';
import { rupees, type Format } from './customer-pricing.ts';
import { lockShelves } from './customer-stock.ts';
import { ApiError } from './errors.ts';
import { dayInIndia } from './invoice-make.ts';
import { isDay } from './reports.ts';
import { can, type StaffMember } from './staff-auth.ts';

export interface AdminPrintRun {
  id: string; bookId: string; title: string; format: Format; qty: number; printer: string; unitCost: number; due: string; status: 'ordered' | 'received' | 'cancelled'; received: number;
}
export async function adminPrintRuns(person: StaffMember, db: ReturnType<typeof database> | Tx = database()): Promise<AdminPrintRun[]> {
  if (!can(person, 'print')) return [];
  const rows = await db.select({ run: printRuns, bookId: editions.bookId, format: editions.format, title: books.title }).from(printRuns)
    .innerJoin(editions, eq(editions.id, printRuns.editionId)).innerJoin(books, eq(books.id, editions.bookId)).orderBy(desc(printRuns.createdAt)).limit(300);
  return rows.map(({ run, bookId, format, title }) => ({
    id: run.id, bookId, title, format, qty: run.qty, printer: run.printer, unitCost: rupees(run.unitCostPaise), due: run.due, status: run.status, received: Object.values(run.split ?? {}).reduce((n, q) => n + q, 0),
  }));
}

const COPIES = 'Say how many copies, from 1 to 100,000';
const COST = 'Enter the cost of one copy in rupees';
export const PrintInput = z.object({
  bookId: z.string(), format: z.enum(['hardcover', 'paperback']), qty: z.number({ error: COPIES }).int(COPIES).min(1, COPIES).max(100_000, COPIES),
  printer: z.string().trim().min(1, 'Name the printer').max(80, 'Keep the printer’s name under 80 characters'), unitCost: z.number({ error: COST }).min(0, COST).max(100_000, COST),
  due: z.string().refine(isDay, 'Give the date the copies are due'),
});
export async function orderPrintRun(input: z.infer<typeof PrintInput>, person: StaffMember): Promise<void> {
  if (input.due < dayInIndia(new Date())) throw new ApiError('invalid', 'The due date is in the past.', 422);
  await database().transaction(async (tx) => {
    const [found] = await tx.select({ id: editions.id, title: books.title }).from(editions).innerJoin(books, eq(books.id, editions.bookId))
      .where(and(eq(editions.bookId, input.bookId), eq(editions.format, input.format), eq(editions.active, true)));
    if (!found) throw new ApiError('not_found', `This book has no ${input.format} edition.`, 404);
    await tx.insert(printRuns).values({ editionId: found.id, qty: input.qty, printer: input.printer, unitCostPaise: Math.round(input.unitCost * 100), due: input.due, staffId: person.id });
    await logActivity(tx, person, `Ordered ${input.qty} ${input.format} copies from ${input.printer}`, found.title);
  });
}

async function openRun(tx: Tx, id: string) {
  const [run] = await tx.select().from(printRuns).where(eq(printRuns.id, id)).for('update');
  if (!run) throw new ApiError('not_found', 'We could not find that print run.', 404);
  if (run.status !== 'ordered') throw new ApiError('wrong_step', run.status === 'received' ? 'These copies have already been received.' : 'This print run was cancelled.', 409);
  return run;
}

const ARRIVED = 'Enter whole numbers of copies';
export const ReceiptInput = z.object({ split: z.record(z.string(), z.number({ error: ARRIVED }).int(ARRIVED).min(0, ARRIVED).max(200_000, ARRIVED)) });
/* Printers often send a few more or fewer than ordered, so what was counted is what goes on the shelves. */
export async function receivePrintRun(id: string, { split }: z.infer<typeof ReceiptInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const run = await openRun(tx, id);
    const arrived = Object.entries(split).filter(([, qty]) => qty > 0);
    const total = arrived.reduce((n, [, qty]) => n + qty, 0);
    const most = Math.ceil((run.qty * 11) / 10);
    if (total < 1 || total > most) throw new ApiError('invalid', `Enter the copies that arrived, from 1 to ${most}. ${run.qty} were ordered.`, 422);
    const known = new Set((await tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.active, true))).map((w) => w.id));
    if (arrived.some(([warehouseId]) => !known.has(warehouseId))) throw new ApiError('not_found', 'That warehouse was not found. Reload the page.', 404);
    await tx.insert(stock).values(arrived.map(([warehouseId]) => ({ editionId: run.editionId, warehouseId }))).onConflictDoNothing();
    await lockShelves(tx, [run.editionId]);
    for (const [warehouseId, qty] of arrived) await tx.update(stock).set({ onHand: sql`${stock.onHand} + ${qty}` }).where(and(eq(stock.editionId, run.editionId), eq(stock.warehouseId, warehouseId)));
    await tx.insert(stockMoves).values(arrived.map(([warehouseId, qty]) => ({ editionId: run.editionId, warehouseId, change: qty, reason: 'printed' as const, staffId: person.id, note: id })));
    await tx.update(printRuns).set({ status: 'received', split: Object.fromEntries(arrived), receivedAt: new Date() }).where(eq(printRuns.id, id));
    await logActivity(tx, person, `Received ${total} printed copies`, id);
  });
}

export async function cancelPrintRun(id: string, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    await openRun(tx, id);
    await tx.update(printRuns).set({ status: 'cancelled' }).where(eq(printRuns.id, id));
    await logActivity(tx, person, 'Cancelled a print run', id);
  });
}
