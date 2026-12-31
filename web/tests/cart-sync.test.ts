import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { BOOK, BUYER, basket, forgetCustomers, freshShop, mailTo, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { carts } from '../db/schema.ts';
import { queueCartReminders, readCart, saveCart, setReminders } from '../lib/server/customer-cart.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';

const LINE = { bookId: BOOK, format: 'paperback', qty: 2 };
const HOUR = 3_600_000;
before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

const buyer = async () => (await signIn({ kind: 'email', value: BUYER.email })).visitor;
const age = (hours: number) => database().update(carts).set({ updatedAt: new Date(Date.now() - hours * HOUR) });
const reminded = async (): Promise<number> => { await sendWaitingNotices(); return (await mailTo(BUYER.email)).filter((m) => m.subject.includes('cart')).length; };

test('a cart is saved to the account, without books that are not on sale', async () => {
  const { userId } = await buyer();
  assert.deepEqual(await readCart(userId!), { lines: [], reminders: false });
  const saved = await saveCart(userId!, { lines: [LINE, { bookId: 'no-such-book', format: 'paperback', qty: 1 }, { ...LINE, qty: 3 }] });
  assert.deepEqual(saved.lines, [{ ...LINE, qty: 5 }]);
  await assert.rejects(saveCart(userId!, { lines: [{ ...LINE, qty: 0 }] }), { code: 'bad_request' });
});

test('a reminder goes only to someone who asked, a day later, and once', async () => {
  const { userId } = await buyer();
  await saveCart(userId!, { lines: [LINE] });
  await age(30);
  assert.equal(await queueCartReminders(), 0, 'not asked for');
  await setReminders(userId!, true);
  await age(2);
  assert.equal(await queueCartReminders(), 0, 'too soon');
  await age(30);
  const before = await reminded();
  assert.equal(await queueCartReminders(), 1);
  assert.equal(await queueCartReminders(), 0, 'once');
  assert.equal(await reminded(), before + 1);
});

test('no reminder for an empty cart, an old one, or after buying', async () => {
  const visitor = await buyer();
  const userId = visitor.userId!;
  await setReminders(userId, true);
  await saveCart(userId, { lines: [LINE] });
  await age(24 * 20);
  assert.equal(await queueCartReminders(), 0, 'long forgotten');
  await age(30);
  await placeOrder(visitor, basket());
  assert.equal(await queueCartReminders(), 0, 'already bought');
  await saveCart(userId, { lines: [] });
  await age(30);
  assert.equal(await queueCartReminders(), 0);
  assert.equal((await database().select().from(carts).where(eq(carts.userId, userId))).length, 1);
});
