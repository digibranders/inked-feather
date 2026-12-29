/* What readers want and could not get: their searches, and the sold-out books they asked to be told about. */
import { and, count, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, editions, notices, searchTerms, stock, stockAlerts, warehouses } from '../../db/schema.ts';
import { countOnly, tidyEmail, type Tx } from './customer-auth.ts';
import { EMAIL_PROBLEM, refuse } from './customer-details.ts';
import { siteUrl } from './customer-notices.ts';
import { ApiError } from './errors.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;
export interface AdminSearch { term: string; count: number; found: number; last: string }
export interface Wanted { bookId: string; format: 'hardcover' | 'paperback' | 'ebook'; people: number }

/* ---- searches ---- */
const MOST_TERMS = 2000;
const SearchInput = z.object({ term: z.string(), found: z.number().int().min(0).max(9999).catch(0) });
/* Someone may paste an email, a phone number or an order number into the box. Those are never kept. */
const isPrivate = (term: string): boolean => term.includes('@') || term.replace(/\D/g, '').length >= 5;

export async function recordSearch(input: unknown): Promise<void> {
  const parsed = SearchInput.safeParse(input);
  if (!parsed.success) return;
  const term = parsed.data.term.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().toLowerCase().slice(0, 60);
  if (!term || isPrivate(term)) return;
  const { found } = parsed.data;
  const db = database();
  const [saved] = await db.insert(searchTerms).values({ term, found }).onConflictDoUpdate({ target: searchTerms.term, set: { count: sql`${searchTerms.count} + 1`, found, lastAt: new Date() } }).returning({ count: searchTerms.count });
  /* Only a new term can make the list too long. The ones not searched for the longest go. */
  if (saved?.count === 1) await db.delete(searchTerms).where(notInArray(searchTerms.term, db.select({ term: searchTerms.term }).from(searchTerms).orderBy(desc(searchTerms.lastAt)).limit(MOST_TERMS)));
}

export async function adminSearches(person: StaffMember, db: Reader): Promise<AdminSearch[]> {
  if (!can(person, 'books.view')) return [];
  const rows = await db.select().from(searchTerms).orderBy(desc(searchTerms.count), desc(searchTerms.lastAt)).limit(500);
  return rows.map(({ term, count: times, found, lastAt }) => ({ term, count: times, found, last: lastAt.toISOString() }));
}

/* ---- "email me when it is back" ---- */
const AskInput = z.object({ bookId: z.string(), format: z.enum(['hardcover', 'paperback']), email: z.unknown() });
/* Copies that can be sold now, over every open warehouse. */
const freeCopies = (editionId: typeof editions.id) => sql<number>`(select coalesce(sum(${stock.onHand} - ${stock.reserved}), 0)::int from ${stock} join ${warehouses} on ${warehouses.id} = ${stock.warehouseId} and ${warehouses.active} where ${stock.editionId} = ${editionId})`;
const onSale = and(eq(editions.active, true), eq(books.state, 'live'));

export async function askWhenBack(input: unknown, ip: string): Promise<void> {
  const parsed = AskInput.safeParse(input);
  if (!parsed.success) throw new ApiError('not_found', 'That edition does not exist.', 404);
  const { bookId, format } = parsed.data;
  const email = tidyEmail(parsed.data.email);
  if (!email) refuse({ email: EMAIL_PROBLEM });
  await database().transaction(async (tx) => {
    const [edition] = await tx.select({ id: editions.id, free: freeCopies(editions.id) }).from(editions).innerJoin(books, eq(books.id, editions.bookId)).where(and(eq(editions.bookId, bookId), eq(editions.format, format), onSale));
    if (!edition) throw new ApiError('not_found', 'That edition does not exist.', 404);
    if (edition.free > 0) throw new ApiError('in_stock', 'Good news: this book is back in stock. Reload the page to buy it.', 409);
    await countOnly(tx, `alert:${edition.id}:${email}`, ip);
    await tx.insert(stockAlerts).values({ editionId: edition.id, email }).onConflictDoNothing();
  });
}

/* Writes one email for each person waiting for a book that can be bought again. Two of these at once never write twice. */
export async function queueStockAlerts(): Promise<number> {
  return database().transaction(async (tx) => {
    const ready = await tx.select({ id: stockAlerts.id, title: books.title, bookId: books.id }).from(stockAlerts)
      .innerJoin(editions, eq(editions.id, stockAlerts.editionId)).innerJoin(books, eq(books.id, editions.bookId))
      .where(and(isNull(stockAlerts.sentAt), onSale, sql`${freeCopies(editions.id)} > 0`)).limit(500).for('update', { of: stockAlerts, skipLocked: true });
    if (!ready.length) return 0;
    const told = await tx.update(stockAlerts).set({ sentAt: new Date() }).where(inArray(stockAlerts.id, ready.map((r) => r.id))).returning({ id: stockAlerts.id, email: stockAlerts.email });
    await tx.insert(notices).values(told.flatMap(({ id, email }) => {
      const book = ready.find((r) => r.id === id);
      return book ? [{
        channel: 'email' as const, recipient: email, template: 'back_in_stock', subject: `${book.title} is back in stock`,
        body: `Hello,\n\nYou asked us to tell you when ${book.title} is back. It is, and you can buy it here:\n${siteUrl()}/book/${encodeURIComponent(book.bookId)}\n\nWe do not hold a copy for you, so it may sell out again. This is the only email we send about it.\n\nInked Feather`,
      }] : [];
    }));
    return told.length;
  });
}

export async function adminWanted(person: StaffMember, db: Reader): Promise<Wanted[]> {
  if (!can(person, 'books.view')) return [];
  return db.select({ bookId: editions.bookId, format: editions.format, people: count() }).from(stockAlerts).innerJoin(editions, eq(editions.id, stockAlerts.editionId))
    .where(isNull(stockAlerts.sentAt)).groupBy(editions.bookId, editions.format).orderBy(desc(count()));
}
