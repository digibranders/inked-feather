/* What authors have earned: contracts, statements and payouts. Royalty is earned on copies delivered, downloaded or paid for by a
   bookshop, at the price really paid. Every sum is worked out again from the orders, so a book sent back later is taken off. */
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { authors, books, royaltyAccounts, royaltyPayouts, royaltyRates, settings } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import { Reference } from './admin-orders.ts';
import type { Tx } from './customer-auth.ts';
import { money, rupees, type Format } from './customer-pricing.ts';
import { ApiError } from './errors.ts';
import { dayInIndia } from './invoice-make.ts';
import { isDay, soldCopies, type SoldLine } from './reports.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;
type RateRow = typeof royaltyRates.$inferSelect;
const FORMATS: readonly Format[] = ['hardcover', 'paperback', 'ebook'];

export interface RoyaltyStatement {
  rows: { bookId: string; title: string; format: Format; copies: number; value: number; rate: number; royalty: number }[];
  earned: number; recouped: number; unearned: number; paid: number; gross: number; tds: number; tdsRate: number; payable: number;
  /* Copies from before the first contract day. They earn nothing until the contract covers them. */
  waiting: { copies: number; since: string } | null;
}
export interface RoyaltyAccount {
  authorId: string; rates: ({ startsOn: string } & Record<Format, number>) | null; advance: number;
  payouts: { gross: number; tds: number; net: number; reference: string; date: string }[]; statement: RoyaltyStatement;
}

/* Royalty and tax are rounded to whole rupees, as they are paid. */
const wholeRupee = (paise: number): number => Math.round(paise / 100) * 100;

function statementOf({ titles, rates, advancePaise, paidPaise, tdsRate, sold }: { titles: Map<string, string>; rates: RateRow[]; advancePaise: number; paidPaise: number; tdsRate: number; sold: SoldLine[] }): RoyaltyStatement {
  const rows = new Map<string, { bookId: string; title: string; format: Format; from: string; copies: number; paise: number; rate: number }>();
  const waiting = { copies: 0, since: '' };
  for (const line of sold) {
    const title = titles.get(line.bookId);
    if (title === undefined || !line.earnedAt) continue;
    const day = dayInIndia(line.earnedAt);
    const rate = rates.findLast((r) => r.startsOn <= day);
    if (!rate) {
      waiting.copies += line.qty;
      if (!waiting.since || day < waiting.since) waiting.since = day;
      continue;
    }
    const key = `${line.bookId}|${line.format}|${rate.startsOn}`;
    const row = rows.get(key) ?? { bookId: line.bookId, title, format: line.format, from: rate.startsOn, copies: 0, paise: 0, rate: rate[line.format] };
    row.copies += line.qty;
    row.paise += line.paise;
    rows.set(key, row);
  }
  const list = [...rows.values()].sort((a, b) => a.title.localeCompare(b.title) || FORMATS.indexOf(a.format) - FORMATS.indexOf(b.format) || a.from.localeCompare(b.from))
    .map((r) => ({ ...r, royalty: wholeRupee((r.paise * r.rate) / 10_000) }));
  const earned = list.reduce((n, r) => n + r.royalty, 0);
  const recouped = Math.min(earned, advancePaise);
  const gross = Math.max(0, earned - recouped - paidPaise);
  const tds = wholeRupee((gross * tdsRate) / 100);
  return {
    rows: list.map(({ bookId, title, format, copies, paise, rate, royalty }) => ({ bookId, title, format, copies, value: rupees(paise), rate: rate / 100, royalty: rupees(royalty) })),
    earned: rupees(earned), recouped: rupees(recouped), unearned: rupees(advancePaise - recouped), paid: rupees(paidPaise), gross: rupees(gross), tds: rupees(tds), tdsRate, payable: rupees(gross - tds), waiting: waiting.copies ? waiting : null,
  };
}

async function accountsFor(db: Reader, authorIds: string[]): Promise<RoyaltyAccount[]> {
  if (!authorIds.length) return [];
  const own = Map.groupBy(await db.select({ id: books.id, title: books.title, authorId: books.authorId }).from(books).where(inArray(books.authorId, authorIds)), (b) => b.authorId);
  const rates = Map.groupBy(await db.select().from(royaltyRates).where(inArray(royaltyRates.authorId, authorIds)).orderBy(asc(royaltyRates.startsOn)), (r) => r.authorId);
  const advances = new Map((await db.select().from(royaltyAccounts).where(inArray(royaltyAccounts.authorId, authorIds))).map((a) => [a.authorId, a.advancePaise]));
  const paid = Map.groupBy(await db.select().from(royaltyPayouts).where(inArray(royaltyPayouts.authorId, authorIds)).orderBy(desc(royaltyPayouts.createdAt)), (p) => p.authorId);
  const [saved] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'business'));
  const tdsRate = (saved?.value as { tds?: number } | undefined)?.tds ?? 10;
  const sold = await soldCopies(db);
  return authorIds.map((authorId) => {
    const mine = rates.get(authorId) ?? [];
    const payouts = paid.get(authorId) ?? [];
    const advancePaise = advances.get(authorId) ?? 0;
    const now = mine.findLast((r) => r.startsOn <= dayInIndia(new Date())) ?? mine[0];
    return {
      authorId, advance: rupees(advancePaise),
      rates: now ? { startsOn: now.startsOn, hardcover: now.hardcover / 100, paperback: now.paperback / 100, ebook: now.ebook / 100 } : null,
      payouts: payouts.map((p) => ({ gross: rupees(p.grossPaise), tds: rupees(p.tdsPaise), net: rupees(p.netPaise), reference: p.reference, date: p.createdAt.toISOString() })),
      statement: statementOf({ titles: new Map((own.get(authorId) ?? []).map((b) => [b.id, b.title])), rates: mine, advancePaise, paidPaise: payouts.reduce((n, p) => n + p.grossPaise, 0), tdsRate, sold }),
    };
  });
}

/* An author is given their own account and no one else's: the id comes from who is signed in. */
export async function adminRoyalties(person: StaffMember, db: Reader = database()): Promise<RoyaltyAccount[]> {
  if (person.role === 'author') return accountsFor(db, person.authorId ? [person.authorId] : []);
  if (!can(person, 'royalties')) return [];
  return accountsFor(db, (await db.select({ id: authors.id }).from(authors).where(ne(authors.state, 'archived')).orderBy(asc(authors.name))).map((a) => a.id));
}

/* ---- changes ---- */

/* Everything about one author's money waits its turn here, so nothing is paid twice. */
async function lockAccount(tx: Tx, authorId: string): Promise<string> {
  const [author] = await tx.select({ name: authors.name }).from(authors).where(eq(authors.id, authorId));
  if (!author) throw new ApiError('not_found', 'We could not find that author.', 404);
  await tx.insert(royaltyAccounts).values({ authorId }).onConflictDoNothing();
  await tx.select().from(royaltyAccounts).where(eq(royaltyAccounts.authorId, authorId)).for('update');
  return author.name;
}

const RATE_PROBLEM = 'Each royalty rate is a percentage from 0 to 60, with up to 2 decimals';
const rate = z.number({ error: RATE_PROBLEM }).min(0, RATE_PROBLEM).max(60, RATE_PROBLEM).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, RATE_PROBLEM).transform((v) => Math.round(v * 100));
const ADVANCE_PROBLEM = 'The advance is a whole number of rupees, or 0';
export const ContractInput = z.object({
  hardcover: rate, paperback: rate, ebook: rate, advance: z.number({ error: ADVANCE_PROBLEM }).refine((v) => Number.isInteger(v) && v >= 0 && v <= 10_000_000, ADVANCE_PROBLEM),
  startsOn: z.string().refine(isDay, 'Choose the day these rates start'),
});
export async function saveContract(authorId: string, { advance, startsOn, ...rates }: z.infer<typeof ContractInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const name = await lockAccount(tx, authorId);
    await tx.update(royaltyAccounts).set({ advancePaise: advance * 100 }).where(eq(royaltyAccounts.authorId, authorId));
    const [same] = await tx.select().from(royaltyRates).where(and(eq(royaltyRates.authorId, authorId), eq(royaltyRates.startsOn, startsOn)));
    const changed = !same || FORMATS.some((f) => same[f] !== rates[f]);
    const [lastPaid] = await tx.select({ at: royaltyPayouts.createdAt }).from(royaltyPayouts).where(eq(royaltyPayouts.authorId, authorId)).orderBy(desc(royaltyPayouts.createdAt)).limit(1);
    if (changed && lastPaid && startsOn <= dayInIndia(lastPaid.at)) throw new ApiError('invalid', 'These rates would change royalty that has already been paid. Choose a day after the last payment.', 422);
    if (changed) await tx.insert(royaltyRates).values({ authorId, startsOn, ...rates }).onConflictDoUpdate({ target: [royaltyRates.authorId, royaltyRates.startsOn], set: rates });
    await logActivity(tx, person, 'Saved a royalty contract', name);
  });
}

export const PayoutInput = z.object({ amount: z.number('Enter the amount paid.').positive('Enter the amount paid.'), reference: Reference });
export async function recordPayout(authorId: string, { amount, reference }: z.infer<typeof PayoutInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const name = await lockAccount(tx, authorId);
    const [account] = await accountsFor(tx, [authorId]);
    const due = account?.statement;
    if (!due?.payable) throw new ApiError('wrong_step', 'Nothing is owed on this statement.', 409);
    const paise = (value: number): number => Math.round(value * 100);
    if (paise(amount) !== paise(due.payable)) throw new ApiError('invalid', `The amount to pay is ${money(paise(due.payable))}.`, 422);
    const saved = await tx.insert(royaltyPayouts).values({ authorId, grossPaise: paise(due.gross), tdsPaise: paise(due.tds), netPaise: paise(due.payable), reference, staffId: person.id }).onConflictDoNothing({ target: royaltyPayouts.reference }).returning();
    if (!saved.length) throw new ApiError('invalid', 'That bank reference is already used for another payment.', 409);
    await logActivity(tx, person, `Paid royalty of ${money(paise(due.payable))}`, name);
  });
}
