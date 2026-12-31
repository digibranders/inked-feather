import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { BUYER, basket, forgetCustomers, freshShop, guest, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { addresses, customerSessions, favourites, newsletter, orders, users } from '../db/schema.ts';
import { visitorFromToken } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { deleteAccount } from '../lib/server/customer-profile.ts';
import { cancelOrder } from '../lib/server/orders.ts';

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

/* A signed-in buyer, with one order still on its way. */
async function buyer() {
  const session = await signIn({ kind: 'email', value: BUYER.email });
  const visitor = await visitorFromToken(session.token);
  const { orderId } = await placeOrder(visitor, basket());
  return { visitor, orderId, token: session.token };
}

test('an account cannot be deleted while an order is still open', async () => {
  const { visitor } = await buyer();
  await assert.rejects(deleteAccount(visitor), { code: 'order_open' });
  assert.equal((await database().select().from(users)).length, 1);
});

test('deleting removes the person and their details, and keeps the record of the sale', async () => {
  const { visitor, orderId, token } = await buyer();
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  await database().insert(newsletter).values({ email: BUYER.email });
  await deleteAccount(visitor);
  for (const table of [users, addresses, favourites, newsletter, customerSessions]) assert.equal((await database().select().from(table)).length, 0);
  const [kept] = await database().select().from(orders).where(eq(orders.id, orderId));
  assert.partialDeepStrictEqual(kept, { userId: null, email: BUYER.email });
  assert.equal((await visitorFromToken(token)).userId, null);
});

test('a guest has no account to delete, and a blocked customer cannot shed the block', async () => {
  await assert.rejects(deleteAccount(await guest()), { code: 'auth_required' });
  const { visitor, orderId } = await buyer();
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  await database().update(users).set({ blockedAt: new Date() });
  await assert.rejects(deleteAccount(visitor), { code: 'account_held' });
});
