import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { BOOK, basket, forgetCustomers, freshShop, guest } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { settings } from '../db/schema.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { SettingsInput } from '../lib/server/admin-site.ts';

const setLimit = (codLimitPaise?: number): Promise<unknown> => {
  const value = { feePaise: 4900, freeFromPaise: 49900, ...(codLimitPaise === undefined ? {} : { codLimitPaise }) };
  return database().insert(settings).values({ key: 'delivery', value }).onConflictDoUpdate({ target: settings.key, set: { value } });
};
const copies = (qty: number, paymentMethod = 'COD') => basket({ paymentMethod, lines: [{ bookId: BOOK, format: 'paperback', qty }] });

before(freshShop);
after(closeDatabase);
beforeEach(async () => { await forgetCustomers(); await setLimit(); });

test('cash on delivery stops at ₹2,000 until the publisher changes it, and paying online does not', async () => {
  await assert.rejects(placeOrder(await guest(), copies(5)), { code: 'cod_limit', message: 'Cash on delivery is for orders up to ₹2,000. Please pay online for this one.' });
  assert.equal((await placeOrder(await guest(), copies(4))).status, 'confirmed');
  assert.equal((await placeOrder(await guest(), copies(5, 'UPI'))).status, 'pending_payment');
});

test('the publisher can raise the limit, or set 0 for none', async () => {
  await setLimit(300_000);
  assert.equal((await placeOrder(await guest(), copies(5))).status, 'confirmed');
  await setLimit(0);
  assert.equal((await placeOrder(await guest(), copies(10))).status, 'confirmed');
});

test('the admin form takes whole rupees', () => {
  const limit = SettingsInput.shape.codLimit;
  assert.equal(limit.safeParse(2000).success, true);
  assert.equal(limit.safeParse(undefined).success, true);
  for (const bad of [-1, 10.5]) assert.equal(limit.safeParse(bad).success, false);
});
