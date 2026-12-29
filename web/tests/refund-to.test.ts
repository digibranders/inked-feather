/* Where the money goes when a book paid for in cash comes back. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { closeDatabase, database } from '../db/client.ts';
import { returns } from '../db/schema.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { moveOrder, requestReturn, returnOverview } from '../lib/server/orders.ts';
import { hiddenRefundTo, readRefundTo } from '../lib/server/refund-to.ts';
import { basket, forgetCustomers, freshShop, guest } from './customer-helpers.ts';

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

const problems = (input: unknown): string[] => Object.keys(readRefundTo(input).fields).sort();

test('a UPI ID or a full bank account is accepted, and tidied', () => {
  assert.deepEqual(readRefundTo({ kind: 'upi', upi: ' Asha.Rao@OkAxis ' }).to, { kind: 'upi', upi: 'asha.rao@okaxis' });
  assert.deepEqual(readRefundTo({ kind: 'bank', name: ' Asha  Rao ', account: '1234 5678 9012', ifsc: 'hdfc0001234' }).to, { kind: 'bank', name: 'Asha Rao', account: '123456789012', ifsc: 'HDFC0001234' });
});

test('anything else is refused beside the right box', () => {
  for (const bad of [undefined, null, 'asha@okaxis', {}, { kind: 'upi' }, { kind: 'upi', upi: 'asha' }, { kind: 'upi', upi: 'asha@mail.com' }, { kind: 'upi', upi: 5 }]) assert.deepEqual(problems(bad), ['upi']);
  assert.deepEqual(problems({ kind: 'bank' }), ['account', 'accountName', 'ifsc']);
  assert.deepEqual(problems({ kind: 'bank', name: 'Asha Rao', account: '12345678', ifsc: 'HDFC1001234' }), ['account', 'ifsc']);
});

test('the customer only sees enough to know it is theirs', () => {
  assert.equal(hiddenRefundTo({ kind: 'upi', upi: 'asha.rao@okaxis' }), 'UPI ID as***@okaxis');
  assert.equal(hiddenRefundTo({ kind: 'bank', name: 'Asha Rao', account: '123456789012', ifsc: 'HDFC0001234' }), 'bank account ending 9012');
  assert.equal(hiddenRefundTo(null), '');
});

test('a cash order cannot be returned without it, and the full details are never sent back', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket());
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', [{ courier: 'Delhivery', tracking: 'DL123456789' }]);
  await moveOrder(orderId, 'delivered');
  const ask = { orderId, bookId: 'attar', format: 'paperback', reason: 'damaged' };
  await assert.rejects(requestReturn(visitor, ask), (e: { fields?: Record<string, string> }) => Boolean(e.fields?.upi));
  assert.equal((await database().select().from(returns)).length, 0);
  await requestReturn(visitor, { ...ask, refundTo: { kind: 'bank', name: 'Asha Rao', account: '123456789012', ifsc: 'HDFC0001234' } });
  const seen = await returnOverview(visitor);
  assert.equal(seen.requests[0]?.refund.where, 'bank account ending 9012');
  assert.doesNotMatch(JSON.stringify(seen), /123456789012|HDFC0001234/);
});
