/* Reviews: written only by people who received the book, shown only once staff approve them. */
import { and, desc, eq, exists, gt, lt, notExists, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { books, notices, orderLines, orders, returns, reviews, shipments } from '../../db/schema.ts';
import { queueNotice } from './customer-notices.ts';
import { logActivity } from './activity.ts';
import type { Tx, Visitor } from './customer-auth.ts';
import { refuse, type Fields } from './customer-details.ts';
import { ApiError } from './errors.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;
/* How many gave 1, 2, 3, 4 and 5 stars. */
export type Ratings = [number, number, number, number, number];
export interface ShownReview { rating: number; title: string; text: string; reviewer: string; date: string; dateLabel: string; helpful: 0; verified: true }
export interface AdminReview { id: string; bookId: string; rating: number; title: string; text: string; reviewer: string; at: string; state: 'pending' | 'approved' | 'hidden' }

const GATE = {
  signed_out: 'Bought this book? Sign in to review it.',
  not_purchased: 'Only customers who have bought this book can rate and review it.',
  awaiting_delivery: 'You can review this book once your order has been delivered.',
  being_checked: 'Thank you for your review. It will show here once we have checked it.',
  already_reviewed: 'You have already reviewed this book. Thank you.',
  eligible: 'You bought this book. Tell other readers what you thought.',
} as const;
type GateState = Exclude<keyof typeof GATE, 'being_checked'>;
export interface ReviewGate { state: GateState; message: string }

const MOST_SHOWN = 200;
/* "Asha R.": enough to be a person, too little to be found by. */
const shortName = (name: string): string => {
  const [first = 'Reader', ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${[...last][0] ?? ''}.` : first;
};

/* An e-book has arrived once it is paid for, a printed book or anything paid for in cash once it is delivered. */
async function whereTheyStand(db: Reader, visitor: Visitor, bookId: string): Promise<{ gate: ReviewGate; lineId: string | null }> {
  const say = (state: GateState, message: string = GATE[state], lineId: string | null = null) => ({ gate: { state, message }, lineId });
  if (!visitor.userId) return say('signed_out');
  const [written] = await db.select({ state: reviews.state }).from(reviews).where(and(eq(reviews.bookId, bookId), eq(reviews.userId, visitor.userId)));
  if (written) return say('already_reviewed', written.state === 'pending' ? GATE.being_checked : undefined);
  const bought = await db.select({ id: orderLines.id, format: orderLines.format, status: orders.status, method: orders.method }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(eq(orders.userId, visitor.userId), eq(orderLines.bookId, bookId), notInArray(orders.status, ['cancelled', 'pending_payment', 'rto']))).orderBy(desc(orders.createdAt));
  const reached = bought.find((l) => (l.format === 'ebook' && l.method !== 'COD') || l.status === 'delivered');
  if (reached) return say('eligible', undefined, reached.id);
  return say(bought.length ? 'awaiting_delivery' : 'not_purchased');
}

export const reviewGate = async (visitor: Visitor, bookId: string): Promise<ReviewGate> => (await whereTheyStand(database(), visitor, bookId)).gate;

const ReviewInput = z.object({ bookId: z.string().catch(''), rating: z.number().catch(0), title: z.string().trim().catch(''), text: z.string().trim().catch('') }).catch({ bookId: '', rating: 0, title: '', text: '' });

export async function createReview(visitor: Visitor, input: unknown): Promise<{ state: 'pending' }> {
  const { bookId, rating, title, text } = ReviewInput.parse(input);
  const db = database();
  const { gate, lineId } = await whereTheyStand(db, visitor, bookId);
  if (gate.state === 'signed_out' || !visitor.userId) throw new ApiError('auth_required', gate.message, 401);
  if (!lineId) throw new ApiError('not_eligible', gate.message, 403);
  const fields: Fields = {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) fields.rating = 'Choose 1 to 5 stars.';
  if (title.length < 3 || title.length > 80) fields.title = 'Add a short headline (3 to 80 characters).';
  if (text.length < 10 || text.length > 1000) fields.text = 'Write at least a sentence (10 to 1000 characters).';
  refuse(fields);
  const made = await db.insert(reviews).values({ bookId, userId: visitor.userId, orderLineId: lineId, rating, title, body: text }).onConflictDoNothing().returning({ id: reviews.id });
  if (!made.length) throw new ApiError('not_eligible', GATE.already_reviewed, 403);
  return { state: 'pending' };
}

/* One email for each order, a week after it arrived: time to have read some of it, and past the days for returning it. Orders that
   arrived long ago are left alone, so turning this on does not write to every old customer. */
const DAY = 86_400_000;
export async function askForReviews(): Promise<void> {
  const db = database();
  const due = and(
    eq(orders.status, 'delivered'),
    exists(db.select({ one: sql`1` }).from(shipments).where(and(eq(shipments.orderId, orders.id), lt(shipments.deliveredAt, new Date(Date.now() - 7 * DAY)), gt(shipments.deliveredAt, new Date(Date.now() - 30 * DAY))))),
    notExists(db.select({ one: sql`1` }).from(notices).where(and(eq(notices.orderId, orders.id), eq(notices.template, 'review_request')))),
    notExists(db.select({ one: sql`1` }).from(orderLines).innerJoin(returns, eq(returns.orderLineId, orderLines.id)).where(eq(orderLines.orderId, orders.id))),
    notExists(db.select({ one: sql`1` }).from(orderLines).innerJoin(reviews, eq(reviews.orderLineId, orderLines.id)).where(eq(orderLines.orderId, orders.id))),
  );
  for (const { id } of await db.select({ id: orders.id }).from(orders).where(due).limit(100)) {
    await db.transaction(async (tx) => {
      /* The order is held first and looked at again after, so two of these at once ask only once. */
      await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, id)).for('update');
      if ((await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.id, id), due))).length) await queueNotice(tx, id, 'review_request');
    });
  }
}

const withName = (db: Reader) => db.select({ review: reviews, name: orders.name }).from(reviews).innerJoin(orderLines, eq(orderLines.id, reviews.orderLineId)).innerJoin(orders, eq(orders.id, orderLines.orderId));

export async function ratingCounts(db: Reader, bookId?: string): Promise<Map<string, Ratings>> {
  const rows = await db.select({ bookId: reviews.bookId, rating: reviews.rating, n: sql<number>`count(*)::int` }).from(reviews)
    .where(and(eq(reviews.state, 'approved'), bookId === undefined ? undefined : eq(reviews.bookId, bookId))).groupBy(reviews.bookId, reviews.rating);
  const counts = new Map<string, Ratings>();
  for (const row of rows) {
    const own = counts.get(row.bookId) ?? [0, 0, 0, 0, 0];
    own[row.rating - 1] = row.n;
    counts.set(row.bookId, own);
  }
  return counts;
}

export async function reviewsOf(bookId: string): Promise<{ ratings: Ratings; reviews: ShownReview[] }> {
  const db = database();
  const [rows, counts] = await Promise.all([
    withName(db).where(and(eq(reviews.bookId, bookId), eq(reviews.state, 'approved'))).orderBy(desc(reviews.createdAt)).limit(MOST_SHOWN),
    ratingCounts(db, bookId),
  ]);
  return {
    ratings: counts.get(bookId) ?? [0, 0, 0, 0, 0],
    reviews: rows.map(({ review: r, name }) => ({
      rating: r.rating, title: r.title, text: r.body, reviewer: shortName(name), date: r.createdAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      dateLabel: r.createdAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' }), helpful: 0, verified: true,
    })),
  };
}

/* ---- for staff ---- */
export async function adminReviews(person: StaffMember, db: Reader): Promise<AdminReview[]> {
  if (!can(person, 'reviews')) return [];
  /* Everything still waiting comes first, so the limit never leaves one behind. */
  const rows = await withName(db).orderBy(sql`${reviews.state} = 'pending' desc`, desc(reviews.createdAt)).limit(1000);
  return rows.map(({ review: r, name }) => ({ id: r.id, bookId: r.bookId, rating: r.rating, title: r.title, text: r.body, reviewer: shortName(name), at: r.createdAt.toISOString(), state: r.state }));
}

export const DecideInput = z.object({ state: z.enum(['approved', 'hidden']) });
export async function decideReview(id: string, { state }: z.infer<typeof DecideInput>, person: StaffMember): Promise<void> {
  const missing = new ApiError('not_found', 'That review is no longer there.', 404);
  if (!z.uuid().safeParse(id).success) throw missing;
  await database().transaction(async (tx) => {
    const [found] = await tx.select({ state: reviews.state, title: books.title }).from(reviews).innerJoin(books, eq(books.id, reviews.bookId)).where(eq(reviews.id, id)).for('update', { of: reviews });
    if (!found) throw missing;
    if (found.state === state) return;
    await tx.update(reviews).set({ state }).where(eq(reviews.id, id));
    await logActivity(tx, person, state === 'approved' ? 'Approved a review' : 'Hid a review', found.title);
  });
}
