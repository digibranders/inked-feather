import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { books, staff, warehouses } from '../db/schema.ts';
import { fillIfNew } from '../db/seed.ts';
import { deployDatabaseUrl } from '../db/deploy-url.ts';

beforeEach(freshDatabase);
after(closeDatabase);

const totals = async () => (await database().execute(sql`select (select count(*)::int from books) books, (select count(*)::int from roles) roles, (select count(*)::int from warehouses) warehouses, (select count(*)::int from stock_moves) moves`)).rows[0];

test('a new database gets the demo books but no made-up staff', async () => {
  assert.equal(await fillIfNew(), true);
  const first = await totals();
  assert.equal(first?.books, 47);
  assert.equal(first?.warehouses, 4);
  assert.ok(Number(first?.roles) > 1);
  assert.equal((await database().select().from(staff)).length, 0);
  assert.equal(await fillIfNew(), false);
  assert.deepEqual(await totals(), first);
});

test('a shop already in use is left alone', async () => {
  await database().insert(warehouses).values({ id: 'pune', city: 'Pune' });
  assert.equal(await fillIfNew(), false);
  assert.equal((await database().select().from(books)).length, 0);
});

test('two deployments at once fill it once', async () => {
  assert.deepEqual((await Promise.all([fillIfNew(), fillIfNew()])).sort(), [false, true]);
});

test('only the live deployment touches the database, over the direct connection when there is one', () => {
  const live = { VERCEL_ENV: 'production', DATABASE_URL: 'pooled' };
  assert.equal(deployDatabaseUrl(live), 'pooled');
  assert.equal(deployDatabaseUrl({ ...live, DATABASE_URL_UNPOOLED: 'direct' }), 'direct');
  assert.equal(deployDatabaseUrl({ ...live, VERCEL_ENV: 'preview' }), null);
  assert.equal(deployDatabaseUrl({ DATABASE_URL: 'local' }), null);
  assert.equal(deployDatabaseUrl({ VERCEL_ENV: 'production' }), null);
});
