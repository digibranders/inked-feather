import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { BOOK, BUYER, HOME, basket, forgetCustomers, freshShop, guest, mailTo, staffByRole } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { notices, settings, staff } from '../db/schema.ts';
import { saveSettings, SettingsInput } from '../lib/server/admin-site.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { sendContact } from '../lib/server/customer-messages.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { cancelOrder, moveOrder, requestReturn } from '../lib/server/orders.ts';
import { testCharge, verifyPayment } from '../lib/server/payments.ts';
import { askForReviews } from '../lib/server/reviews.ts';
import { warehouses } from '../db/schema.ts';

const COURIER = { courier: 'Delhivery', tracking: 'DL123456789' };
const SHOP = 'orders@shop.example';
const alertsTo = (...alerts: string[]) => database().insert(settings).values({ key: 'business', value: { alerts } }).onConflictDoUpdate({ target: settings.key, set: { value: { alerts } } });
const told = async (template: string) => database().select().from(notices).where(eq(notices.template, template));
const latest = async (to: string) => { await sendWaitingNotices(); return (await mailTo(to))[0]; };
async function delivered(visitor: Visitor): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket());
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await moveOrder(orderId, 'delivered');
  return orderId;
}
const daysLater = (orderId: string, days: number) => database().execute(sql`update shipments set delivered_at = now() - make_interval(days => ${days}) where order_id = ${orderId}`);

before(freshShop);
after(closeDatabase);
beforeEach(async () => { await forgetCustomers(); await alertsTo(SHOP); });

test('the shop is emailed about a new order, with what to pack but not where the customer lives', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  const mail = await latest(SHOP);
  assert.ok(mail);
  assert.match(mail.subject, new RegExp(`New order ${orderId}`));
  assert.match(mail.text, /x 2/);
  assert.match(mail.text, new RegExp(`/admin#/orders\\?open=${orderId}`));
  for (const secret of [BUYER.phone, BUYER.email, HOME.line1]) assert.ok(!mail.text.includes(secret));
});

test('an online order is announced once it is paid, and only once', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  assert.equal((await told('staff_new_order')).length, 0);
  const proof = await testCharge(visitor, { orderId, outcome: 'success' });
  await verifyPayment(visitor, { orderId, ...proof });
  await verifyPayment(visitor, { orderId, ...proof });
  assert.equal((await told('staff_new_order')).length, 1);
});

test('the shop hears about a cancelled order, but not one that was never paid', async () => {
  const visitor = await guest();
  const unpaid = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await cancelOrder(visitor, unpaid.orderId, { reason: 'mistake' });
  assert.equal((await told('staff_cancelled')).length, 0);
  const { orderId } = await placeOrder(visitor, basket());
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  assert.deepEqual((await told('staff_cancelled')).map((n) => n.orderId), [orderId]);
});

test('return requests and contact messages reach the shop', async () => {
  const visitor = await guest();
  const orderId = await delivered(visitor);
  await requestReturn(visitor, { orderId, bookId: BOOK, reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okbank' } });
  assert.match((await latest(SHOP))?.subject ?? '', new RegExp(`Return requested on order ${orderId}`));
  await sendContact({ name: 'Ravi', email: 'ravi@example.com', topic: 'Order or delivery', text: 'Where is my parcel please?' }, 'here');
  assert.match((await latest(SHOP))?.subject ?? '', /message from Ravi/);
});

test('with no address set, active owners are told and nobody else', async () => {
  await alertsTo();
  await placeOrder(await guest(), basket());
  const owners = (await database().select().from(staff).where(eq(staff.role, 'owner'))).filter((p) => p.active).map((p) => p.email);
  assert.ok(owners.length);
  assert.deepEqual((await told('staff_new_order')).map((n) => n.recipient).sort(), owners.sort());
});

test('an owner chooses where alerts go, and saving other settings keeps them', async () => {
  const owner = (await staffByRole())('owner');
  const places = await database().select().from(warehouses).where(eq(warehouses.active, true));
  const base = { shippingFee: 49, freeFrom: 499, tds: 10, gstin: '', address: '', zones: Object.fromEntries(places.map((w) => [w.id, w.zones])), cutoff: Object.fromEntries(places.map((w) => [w.id, w.cutoff])) };
  const saved = async () => (await database().select().from(settings).where(eq(settings.key, 'business')))[0]?.value as { alerts?: string[] };
  await saveSettings(SettingsInput.parse({ ...base, alerts: [' Desk@Shop.example '] }), owner);
  assert.deepEqual((await saved()).alerts, ['desk@shop.example']);
  await saveSettings(SettingsInput.parse(base), owner);
  assert.deepEqual((await saved()).alerts, ['desk@shop.example']);
  assert.equal(SettingsInput.safeParse({ ...base, alerts: ['not an email'] }).success, false);
});

test('a buyer is asked for a review once, a week after the book arrived', async () => {
  const orderId = await delivered(await guest());
  await askForReviews();
  assert.equal((await told('review_request')).length, 0, 'not on the first day');
  await daysLater(orderId, 8);
  await Promise.all([askForReviews(), askForReviews()]);
  await askForReviews();
  assert.equal((await told('review_request')).length, 1);
  const mail = await latest(BUYER.email);
  assert.match(mail?.text ?? '', /review/i);
  assert.match(mail?.text ?? '', new RegExp(BUYER.email));
});

test('no review is asked for when the book is going back or arrived long ago', async () => {
  const visitor = await guest();
  const returned = await delivered(visitor);
  await requestReturn(visitor, { orderId: returned, bookId: BOOK, reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okbank' } });
  await daysLater(returned, 8);
  await daysLater(await delivered(visitor), 60);
  await askForReviews();
  assert.equal((await told('review_request')).length, 0);
});
