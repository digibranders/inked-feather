import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { books, editions, orders, staff, stock, stockMoves } from '../db/schema.ts';
import { assertLocal, seed } from '../db/seed.ts';

before(async () => {
  await freshDatabase();
  await seed();
});
after(closeDatabase);

const refusedBy = (constraint: string) => (error: Error & { cause?: { constraint?: string } }): boolean => error.cause?.constraint === constraint;

test('the sample catalogue loads, and loading it again changes nothing', async () => {
  const counts = async () => (await database().execute(sql`select (select count(*) from books) b, (select count(*) from editions) e, (select count(*) from staff) s, (select count(*) from stock_moves) m`)).rows[0];
  const first = await counts();
  assert.equal(first?.b, '47');
  await seed();
  assert.deepEqual(await counts(), first);
});

test('stock agrees with its history', async () => {
  const [held] = await database().select({ n: sql<number>`sum(${stock.onHand})::int` }).from(stock);
  const [moved] = await database().select({ n: sql<number>`sum(${stockMoves.change})::int` }).from(stockMoves);
  assert.equal(held?.n, moved?.n);
});

test('two people cannot reserve the same last copy', async () => {
  const [row] = await database().select().from(stock).limit(1);
  assert.ok(row);
  const one = and(eq(stock.editionId, row.editionId), eq(stock.warehouseId, row.warehouseId));
  await database().update(stock).set({ onHand: 1, reserved: 0 }).where(one);
  const take = () => database().update(stock).set({ reserved: sql`${stock.reserved} + 1` }).where(one);
  const tries = await Promise.allSettled([take(), take()]);
  assert.deepEqual(tries.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
});

test('an order whose total does not add up is refused', async () => {
  const order = {
    accessHash: 'a', requestKey: 'a', status: 'pending_payment', name: 'A', email: 'a@example.com', phone: '9876543210', method: 'UPI', subtotalPaise: 39900, shippingPaise: 4900,
  } as const;
  await assert.rejects(database().insert(orders).values({ ...order, totalPaise: 100 }), refusedBy('orders_total'));
  const [made] = await database().insert(orders).values({ ...order, totalPaise: 44800 }).returning({ id: orders.id });
  assert.match(made?.id ?? '', /^IF-\d+$/);
  await assert.rejects(database().insert(orders).values({ ...order, accessHash: 'b', totalPaise: 44800 }), refusedBy('orders_request_key_unique'), 'a double tap makes one order');
});

test('a price above the printed MRP is refused', async () => {
  const [edition] = await database().select().from(editions).where(eq(editions.isbn, '9789347975745'));
  assert.equal(edition?.pricePaise, 39500);
  assert.equal(edition?.mrpPaise, 49500);
  await assert.rejects(database().update(editions).set({ pricePaise: 60000 }).where(eq(editions.isbn, '9789347975745')), refusedBy('editions_price'));
});

test('made-up books are marked, so they can be cleared before launch', async () => {
  const real = await database().select({ id: books.id }).from(books).where(eq(books.sample, false));
  assert.deepEqual(real.map((b) => b.id).sort(), ['last-breaths', 'please-god', 'that-opd-patient']);
  assert.ok((await database().select().from(staff)).every((p) => p.email.endsWith('.example')));
});

test('sample data is refused for a database that is not on this computer', () => {
  assert.throws(() => assertLocal('postgresql://user:pw@db.example.com/shop'), /only for a database on this computer/);
  assert.throws(() => assertLocal(''), /only for a database on this computer/);
});
