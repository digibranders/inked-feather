/* The cart kept on a signed-in customer's account, and one reminder for a cart left behind. Reminders are sent only to people
   who ticked the box for them. */
import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, carts, editions, notices, orders, users } from '../../db/schema.ts';
import { siteUrl } from './customer-notices.ts';
import { ApiError } from './errors.ts';

const MOST_LINES = 30;
const MOST_COPIES = 10;
const HOUR = 60 * 60 * 1000;
/* A day gives someone time to come back by themselves; after a week the cart is old news. */
const REMIND_AFTER = 24 * HOUR;
const FORGET_AFTER = 7 * 24 * HOUR;

const Line = z.object({ bookId: z.string().max(200), format: z.enum(['hardcover', 'paperback', 'ebook']), qty: z.number().int().min(1).max(MOST_COPIES) });
const Input = z.object({ lines: z.array(Line).max(MOST_LINES * 2) });
export type CartLine = z.infer<typeof Line>;
export interface SavedCart { lines: CartLine[]; reminders: boolean }

export async function readCart(userId: string): Promise<SavedCart> {
  const [person] = await database().select({ reminders: users.marketingOk }).from(users).where(eq(users.id, userId));
  const [cart] = await database().select({ lines: carts.lines }).from(carts).where(eq(carts.userId, userId));
  return { lines: cart?.lines ?? [], reminders: person?.reminders ?? false };
}

/* The same book twice counts once, and a book no longer on sale is dropped. */
async function onSale(lines: CartLine[]): Promise<CartLine[]> {
  const merged = new Map<string, CartLine>();
  for (const line of lines) {
    const key = `${line.bookId}|${line.format}`;
    merged.set(key, { ...line, qty: Math.min(MOST_COPIES, line.qty + (merged.get(key)?.qty ?? 0)) });
  }
  if (!merged.size) return [];
  const found = await database().select({ bookId: editions.bookId, format: editions.format }).from(editions).innerJoin(books, eq(books.id, editions.bookId))
    .where(and(eq(books.state, 'live'), inArray(editions.bookId, [...merged.values()].map((l) => l.bookId))));
  const known = new Set(found.map((f) => `${f.bookId}|${f.format}`));
  return [...merged].filter(([key]) => known.has(key)).map(([, line]) => line).slice(0, MOST_LINES);
}

export async function saveCart(userId: string, input: unknown): Promise<SavedCart> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) throw new ApiError('bad_request', 'The cart could not be read.');
  const lines = await onSale(parsed.data.lines);
  await database().insert(carts).values({ userId, lines }).onConflictDoUpdate({ target: carts.userId, set: { lines, updatedAt: new Date() } });
  return readCart(userId);
}

export async function setReminders(userId: string, on: boolean): Promise<SavedCart> {
  await database().update(users).set({ marketingOk: on }).where(eq(users.id, userId));
  return readCart(userId);
}

export async function queueCartReminders(): Promise<number> {
  return database().transaction(async (tx) => {
    const now = Date.now();
    const left = await tx.select({ userId: carts.userId, email: users.email, name: users.name }).from(carts).innerJoin(users, eq(users.id, carts.userId))
      .where(and(
        eq(users.marketingOk, true), isNull(users.blockedAt), sql`${users.email} is not null`, sql`jsonb_array_length(${carts.lines}) > 0`,
        lt(carts.updatedAt, new Date(now - REMIND_AFTER)), gt(carts.updatedAt, new Date(now - FORGET_AFTER)),
        or(isNull(carts.remindedAt), lt(carts.remindedAt, carts.updatedAt)),
        sql`not exists (select 1 from ${orders} where (${orders.userId} = ${carts.userId} or ${orders.email} = ${users.email}) and ${orders.createdAt} > ${carts.updatedAt} - interval '1 hour')`,
      )).limit(200).for('update', { of: carts, skipLocked: true });
    if (!left.length) return 0;
    /* "updatedAt" is set to itself, or marking the reminder would count as a change and remind again. */
    await tx.update(carts).set({ remindedAt: new Date(), updatedAt: sql`${carts.updatedAt}` }).where(inArray(carts.userId, left.map((c) => c.userId)));
    await tx.insert(notices).values(left.flatMap(({ email, name }) => (email ? [{
      channel: 'email' as const, recipient: email, template: 'cart_reminder', subject: 'Your cart is still here',
      body: `Hello${name ? ` ${name.split(' ')[0]}` : ''},\n\nYou left something in your cart. It is here when you are ready:\n${siteUrl()}/cart\n\nWe do not hold copies for a cart, so a book may sell out.\n\nTo stop these reminders, turn them off on your cart page while signed in.\n\nInked Feather`,
    }] : [])));
    return left.length;
  });
}
