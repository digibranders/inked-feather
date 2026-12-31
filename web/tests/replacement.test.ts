import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { BOOK, basket, forgetCustomers, freshShop, guest, shelf } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { creditNotes, refunds, returns, stock } from '../db/schema.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { getOrder, moveOrder, moveReturn, refundInstead, requestReturn, returnOverview, sendReplacement } from '../lib/server/orders.ts';

const PARCEL = { courier: 'Delhivery', tracking: 'DL987654321' };
const REFUND_TO = { kind: 'upi', upi: 'asha@upi' };
before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

async function sentBack(visitor: Visitor, resolution: string, reason = 'damaged'): Promise<{ orderId: string; key: string }> {
  const { orderId } = await placeOrder(visitor, basket());
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', { courier: 'Delhivery', tracking: 'DL123456789' });
  await moveOrder(orderId, 'delivered');
  const asked = await requestReturn(visitor, { orderId, bookId: BOOK, format: 'paperback', reason, resolution, refundTo: REFUND_TO });
  await moveReturn(asked.key, 'approved');
  await moveReturn(asked.key, 'received');
  return { orderId, key: asked.key };
}
const money = async (): Promise<number[]> => [(await database().select().from(refunds)).length, (await database().select().from(creditNotes)).length];

test('a replacement owes no money, and sending it takes new copies from the shelf', async () => {
  const visitor = await guest();
  const { key } = await sentBack(visitor, 'replacement');
  assert.deepEqual(await money(), [0, 0]);
  const start = await shelf();
  await sendReplacement(key, PARCEL);
  assert.deepEqual(await shelf(), { onHand: start.onHand - 2, reserved: start.reserved, moves: start.moves - 2 });
  const [view] = (await returnOverview(visitor)).requests;
  assert.partialDeepStrictEqual(view, { status: 'replaced', resolution: 'replacement', replacement: PARCEL });
  await assert.rejects(sendReplacement(key, PARCEL), { code: 'wrong_step' });
});

test('only a damaged or wrong book can be replaced', async () => {
  await assert.rejects(sentBack(await guest(), 'replacement', 'changed_mind'), (error: { fields?: { resolution?: string } }) => Boolean(error.fields?.resolution));
});

test('with no copy to send, staff are told, and can refund instead', async () => {
  const visitor = await guest();
  const { orderId, key } = await sentBack(visitor, 'replacement');
  await database().update(stock).set({ onHand: sql`${stock.reserved}` });
  await assert.rejects(sendReplacement(key, PARCEL), { code: 'out_of_stock' });
  await refundInstead(key);
  assert.deepEqual(await money(), [1, 1]);
  assert.equal((await database().select().from(returns).where(eq(returns.id, key)))[0]?.resolution, 'refund');
  assert.ok((await getOrder(visitor, orderId)).refund);
  await assert.rejects(refundInstead(key), { code: 'wrong_step' });
});

test('an ordinary return still refunds, and cannot be sent a replacement', async () => {
  const { key } = await sentBack(await guest(), 'refund');
  assert.deepEqual(await money(), [1, 1]);
  await assert.rejects(sendReplacement(key, PARCEL), { code: 'wrong_step' });
});
