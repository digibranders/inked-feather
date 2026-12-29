/* The e-books a customer has bought. A file is only ever handed to the signed-in account that paid for it, through a link
   that stops working after a few minutes. */
import { and, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { files, orderLines, orders } from '../../db/schema.ts';
import { claimOrders, type Tx, type Visitor } from './customer-auth.ts';
import { stampEbook } from './ebook-stamp.ts';
import { ApiError } from './errors.ts';
import { hashPrivate, sameHash } from './secrets.ts';
import { openFile } from './storage.ts';

type Reader = ReturnType<typeof database> | Tx;
export interface LibraryItem { bookId: string; title: string; orderId: string; boughtAt: string; formats: string[]; ready: boolean }

export const LINK_MINUTES = 10;
const OWNED = ['paid', 'packed', 'shipped', 'delivered'] as const;
const PDF = 'application/pdf';

function signedIn(visitor: Visitor): string {
  if (!visitor.userId) throw new ApiError('auth_required', 'Sign in to see your library.', 401);
  return visitor.userId;
}

/* A download is handed over once it is paid for, which for cash on delivery is when the parcel arrives. */
const isPaid = and(inArray(orders.status, [...OWNED]), or(ne(orders.method, 'COD'), eq(orders.status, 'delivered')));

export const ownedAlready = (db: Reader, userId: string, bookIds: string[]): Promise<{ bookId: string; title: string }[]> => db.select({ bookId: orderLines.bookId, title: orderLines.title })
  .from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(and(eq(orders.userId, userId), eq(orderLines.format, 'ebook'), inArray(orderLines.bookId, bookIds), isPaid)).limit(1);

/* How many orders hold this e-book, so its file is not taken from people who bought it. */
export async function timesSold(db: Reader, bookId: string): Promise<number> {
  const [found] = await db.select({ n: count() }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(and(eq(orderLines.bookId, bookId), eq(orderLines.format, 'ebook'), inArray(orders.status, ['pending_payment', 'confirmed', ...OWNED])));
  return found?.n ?? 0;
}

const paidFor = (db: Reader, userId: string) => db.select({ lineId: orderLines.id, bookId: orderLines.bookId, title: orderLines.title, orderId: orders.id, name: orders.name, boughtAt: orders.createdAt })
  .from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId))
  .where(and(eq(orders.userId, userId), eq(orderLines.format, 'ebook'), isPaid)).orderBy(desc(orders.createdAt));

export async function listLibrary(visitor: Visitor): Promise<LibraryItem[]> {
  const userId = signedIn(visitor);
  const db = database();
  await claimOrders(db, userId, visitor.sessionId);
  const bought = await paidFor(db, userId);
  const once = bought.filter((b, i) => bought.findIndex((x) => x.bookId === b.bookId) === i);
  if (!once.length) return [];
  const held = await db.select({ bookId: files.bookId, mime: files.mime }).from(files).where(and(eq(files.kind, 'ebook'), inArray(files.bookId, once.map((b) => b.bookId))));
  return once.map(({ bookId, title, orderId, boughtAt }) => {
    const file = held.find((f) => f.bookId === bookId);
    return { bookId, title, orderId, boughtAt: boughtAt.toISOString(), formats: file ? [file.mime === PDF ? 'PDF' : 'EPUB'] : [], ready: Boolean(file) };
  });
}

async function fileOf(db: Reader, bookId: string) {
  const [file] = await db.select().from(files).where(and(eq(files.bookId, bookId), eq(files.kind, 'ebook'))).orderBy(desc(files.createdAt)).limit(1);
  if (!file) throw new ApiError('not_ready', 'The file for this e-book has not been added yet. It stays in your library, so please look again soon.', 409);
  return file;
}
async function purchaseOf(db: Reader, userId: string, bookId: string) {
  const bought = (await paidFor(db, userId)).find((b) => b.bookId === bookId);
  if (!bought) throw new ApiError('not_owned', 'You have not bought this e-book.', 403);
  return bought;
}

const signature = (userId: string, bookId: string, until: string): string => hashPrivate('ebook-link', userId, bookId, until);

export async function ebookLink(visitor: Visitor, input: unknown): Promise<{ url: string }> {
  const userId = signedIn(visitor);
  const { bookId } = z.object({ bookId: z.string().max(120) }).catch({ bookId: '' }).parse(input);
  const db = database();
  await purchaseOf(db, userId, bookId);
  await fileOf(db, bookId);
  const until = String(Date.now() + LINK_MINUTES * 60_000);
  return { url: `/api/library/file?${new URLSearchParams({ book: bookId, key: `${until}.${signature(userId, bookId, until)}` })}` };
}

export async function openEbook(visitor: Visitor, { book, key }: { book: string; key: string }, now = new Date()): Promise<{ bytes: Buffer; mime: string; filename: string }> {
  const userId = signedIn(visitor);
  const [until = '', hash = ''] = key.split('.');
  const db = database();
  const wrong = !/^\d{13,}$/.test(until) || Number(until) <= now.getTime() || !sameHash(hash, signature(userId, book, until));
  const ended = new ApiError('link_expired', 'That download link has ended. Open My library and press Download again.', 410);
  /* Whether they bought it is said first. A link is never enough by itself. */
  const { title, orderId, lineId, name } = await purchaseOf(db, userId, book);
  if (wrong) throw ended;
  const file = await fileOf(db, book);
  const bytes = await openFile(file.storageKey);
  await db.transaction(async (tx) => {
    /* The order is held while this is written, so it cannot be cancelled for a refund at the same moment. */
    const [order] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order || !OWNED.some((s) => s === order.status)) throw new ApiError('not_owned', 'This order was cancelled.', 403);
    await tx.update(orderLines).set({ downloadedAt: sql`coalesce(${orderLines.downloadedAt}, now())` }).where(eq(orderLines.id, lineId));
  });
  const plain = title.replace(/[^\p{L}\p{N} ’'-]+/gu, '').trim() || book;
  return { bytes: stampEbook(bytes, file.mime, { name, orderId }), mime: file.mime, filename: `${plain}.${file.mime === PDF ? 'pdf' : 'epub'}` };
}
