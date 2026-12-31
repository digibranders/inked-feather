/* What a signed-in customer keeps with us: their details, up to five addresses and the books they saved. */
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { addresses, books, customerRecords, favourites, messages, newsletter, orderLines, orders, payments, refunds, returns, signInCodes, stockAlerts, users } from '../../db/schema.ts';
import type { Tx, Visitor } from './customer-auth.ts';
import { readAddress, readPerson, refuse, type Address } from './customer-details.ts';
import { ApiError } from './errors.ts';

export const MAX_ADDRESSES = 5;
const MAX_FAVOURITES = 500;

export interface SavedAddress extends Address { id: string; isDefault: boolean }
export interface Profile {
  name: string; email: string; phone: string; addresses: SavedAddress[];
  /* Which contact they signed in with. It says who they are, so it is not edited here. */
  identity: 'email' | 'phone';
}

type Reader = Tx | ReturnType<typeof database>;

async function profileOf(db: Reader, userId: string): Promise<Profile> {
  const [person] = await db.select().from(users).where(eq(users.id, userId));
  if (!person) throw new ApiError('auth_required', 'Sign in to see your profile.', 401);
  const saved = await db.select().from(addresses).where(eq(addresses.userId, userId)).orderBy(asc(addresses.createdAt), asc(addresses.id));
  return {
    name: person.name, email: person.email ?? person.contactEmail, phone: person.phone ?? person.contactPhone,
    addresses: saved.map(({ id, line1, line2, landmark, city, state, pincode, isDefault }) => ({ id, line1, line2, landmark, city, state, pincode, isDefault })),
    identity: person.phone ? 'phone' : 'email',
  };
}
export const getProfile = (userId: string): Promise<Profile> => profileOf(database(), userId);

/* One change at a time for each account, so limits and the single default hold. */
const changing = (userId: string, change: (tx: Tx) => Promise<void>): Promise<Profile> => database().transaction(async (tx) => {
  await tx.execute(sql`select 1 from users where id = ${userId} for update`);
  await change(tx);
  return profileOf(tx, userId);
});

async function writeDetails(tx: Tx, userId: string, input: unknown): Promise<void> {
  const { person, fields } = readPerson(input, { email: false, phone: false });
  const [now] = await tx.select({ email: users.email, phone: users.phone }).from(users).where(eq(users.id, userId));
  if (now?.email) delete fields.email;
  if (now?.phone) delete fields.phone;
  refuse(fields);
  await tx.update(users).set({ name: person.name, contactEmail: person.email, contactPhone: person.phone }).where(eq(users.id, userId));
}

async function writeAddress(tx: Tx, userId: string, input: unknown): Promise<void> {
  const { address, fields } = readAddress(input);
  refuse(fields);
  const { id, isDefault } = z.object({ id: z.uuid().optional().catch(undefined), isDefault: z.boolean().catch(false) }).parse(input);
  const { name, phone, addresses: saved } = await profileOf(tx, userId);
  if (id && !saved.some((a) => a.id === id)) throw new ApiError('not_found', 'That address is no longer saved.', 404);
  if (!id && saved.length >= MAX_ADDRESSES) throw new ApiError('too_many', `You can save up to ${MAX_ADDRESSES} addresses. Remove one first.`, 409);
  const makeDefault = isDefault || !saved.some((a) => a.isDefault);
  if (makeDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
  const row = { ...address, ...(makeDefault ? { isDefault: true } : {}) };
  if (id) await tx.update(addresses).set(row).where(and(eq(addresses.id, id), eq(addresses.userId, userId)));
  else await tx.insert(addresses).values({ ...row, userId, name, phone });
}

export const updateProfile = (userId: string, input: unknown): Promise<Profile> => changing(userId, (tx) => writeDetails(tx, userId, input));
export const saveAddress = (userId: string, input: unknown): Promise<Profile> => changing(userId, (tx) => writeAddress(tx, userId, input));

export const removeAddress = (userId: string, addressId: string): Promise<Profile> => changing(userId, async (tx) => {
  if (!z.uuid().safeParse(addressId).success) return;
  await tx.delete(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, userId)));
  const [first, ...rest] = await tx.select({ id: addresses.id, isDefault: addresses.isDefault }).from(addresses).where(eq(addresses.userId, userId)).orderBy(asc(addresses.createdAt), asc(addresses.id));
  if (first && ![first, ...rest].some((a) => a.isDefault)) await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, first.id));
});

const same = (a: Address, b: Address): boolean => (['line1', 'line2', 'city', 'pincode'] as const).every((k) => a[k].toLowerCase() === b[k].toLowerCase());

/* After checkout, when the buyer asked for it. A full address book is left as it is. */
export const rememberDetails = (userId: string, input: unknown): Promise<Profile> => changing(userId, async (tx) => {
  await writeDetails(tx, userId, input);
  const { address: typed } = z.object({ address: z.unknown() }).parse(input);
  const { address, fields } = readAddress(typed);
  const { addresses: saved } = await profileOf(tx, userId);
  if (Object.keys(fields).length || saved.length >= MAX_ADDRESSES || saved.some((a) => same(a, address))) return;
  await writeAddress(tx, userId, address);
});

/* ---- saved books, newest first ---- */
export async function listFavourites(userId: string): Promise<string[]> {
  const rows = await database().select({ id: favourites.bookId }).from(favourites).where(eq(favourites.userId, userId)).orderBy(desc(favourites.createdAt), asc(favourites.bookId));
  return rows.map((r) => r.id);
}

export async function keepFavourite(userId: string, bookId: string, keep: boolean): Promise<string[]> {
  const db = database();
  if (keep) {
    const [book] = await db.select({ id: books.id }).from(books).where(eq(books.id, bookId));
    if (!book) throw new ApiError('not_found', 'Book not found.', 404);
    await db.insert(favourites).values({ userId, bookId }).onConflictDoNothing();
  } else {
    await db.delete(favourites).where(and(eq(favourites.userId, userId), eq(favourites.bookId, bookId)));
  }
  return listFavourites(userId);
}

/* Books saved in the browser before signing in. */
export async function mergeFavourites(userId: string, bookIds: string[]): Promise<string[]> {
  const wanted = [...new Set(bookIds)].slice(0, MAX_FAVOURITES);
  if (wanted.length) {
    const real = await database().select({ bookId: books.id }).from(books).where(inArray(books.id, wanted));
    if (real.length) await database().insert(favourites).values(real.map(({ bookId }) => ({ userId, bookId }))).onConflictDoNothing();
  }
  return listFavourites(userId);
}

/* ---- closing an account ---- */
const OPEN_ORDERS = ['pending_payment', 'confirmed', 'paid', 'packed', 'shipped'] as const;
const OPEN_RETURNS = ['requested', 'approved', 'received'] as const;

/* Removes the person, their addresses, saved books, reviews, sign-ins and mailing list entry. Orders and invoices are records
   of sales that tax law requires, so they stay, no longer tied to an account. */
export async function deleteAccount(visitor: Visitor): Promise<void> {
  const { userId } = visitor;
  if (!userId) throw new ApiError('auth_required', 'Sign in to continue.', 401);
  await database().transaction(async (tx) => {
    const [person] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!person) throw new ApiError('auth_required', 'Sign in to continue.', 401);
    const [held] = person.phone ? await tx.select({ id: customerRecords.id }).from(customerRecords).where(and(eq(customerRecords.phone, person.phone), isNotNull(customerRecords.blockedAt))) : [];
    if (person.blockedAt || held) throw new ApiError('account_held', 'This account cannot be deleted here. Please write to us from the contact page.', 409);

    const mine = or(eq(orders.userId, userId), person.email ? eq(orders.email, person.email) : undefined, person.phone ? eq(orders.phone, person.phone) : undefined);
    const [open] = await tx.select({ id: orders.id }).from(orders).where(and(mine, inArray(orders.status, [...OPEN_ORDERS]))).limit(1);
    const [returning] = await tx.select({ id: returns.id }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(and(mine, inArray(returns.status, [...OPEN_RETURNS]))).limit(1);
    const [owed] = await tx.select({ id: refunds.id }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(mine, inArray(refunds.status, ['due', 'sent', 'failed']))).limit(1);
    if (open || returning || owed) throw new ApiError('order_open', 'You have an order, return or refund still open. You can delete your account once it is finished.', 409);

    const contacts = [person.email, person.phone].filter((value): value is string => Boolean(value));
    if (contacts.length) await tx.delete(signInCodes).where(inArray(signInCodes.target, contacts));
    if (person.email) {
      await tx.delete(newsletter).where(eq(newsletter.email, person.email));
      await tx.delete(stockAlerts).where(eq(stockAlerts.email, person.email));
      await tx.delete(messages).where(eq(messages.email, person.email));
    }
    await tx.update(orders).set({ userId: null }).where(eq(orders.userId, userId));
    /* Sign-ins, addresses, saved books and reviews go with the account. */
    await tx.delete(users).where(eq(users.id, userId));
  });
}
