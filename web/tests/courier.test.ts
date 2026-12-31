import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { basket, forgetCustomers, freshShop, guest } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { courierBookings, orders as orderRows, shipments } from '../db/schema.ts';
import { bookCourier, courierNews, syncCourier } from '../lib/server/courier.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { cancelByShop, moveOrder } from '../lib/server/orders.ts';
import { forgetToken } from '../lib/server/shiprocket.ts';

/* Stands in for Shiprocket. It counts what was asked, because booking twice would spend money twice. */
let calls: { path: string; body: Record<string, unknown> }[] = [];
let serviceable = true;
let walletEmpty = false;
let tracked = 0;
const realFetch = globalThis.fetch;
const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fake: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const path = url.pathname.replace('/v1/external', '');
  calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
  if (path === '/auth/login') return answer({ token: 'tok' });
  if (path === '/orders/create/adhoc') return answer({ order_id: 111, shipment_id: 222, status: 'NEW' });
  if (path === '/courier/assign/awb') return walletEmpty ? answer({ awb_assign_status: 0, response: { data: { awb_assign_error: 'Insufficient wallet balance' } } }) : answer({ awb_assign_status: 1, response: { data: { awb_code: 'AWB12345', courier_name: 'Delhivery' } } });
  if (path === '/courier/generate/pickup') return answer({ pickup_status: 1 });
  if (path === '/courier/generate/label') return answer({ label_created: 1, label_url: 'https://labels.example/1.pdf' });
  if (path.startsWith('/courier/track/')) return answer({ tracking_data: { shipment_status: tracked } });
  if (path === '/courier/serviceability/') return answer(serviceable ? { status: 200 } : { status: 404 });
  return answer({ message: 'Order cancelled successfully.' });
};
const asked = (path: string): number => calls.filter((c) => c.path === path).length;
const ENV = ['SHIPROCKET_EMAIL', 'SHIPROCKET_PASSWORD', 'SHIPROCKET_PICKUPS'];

before(freshShop);
after(async () => { globalThis.fetch = realFetch; ENV.forEach((name) => delete process.env[name]); await closeDatabase(); });
beforeEach(async () => {
  await database().delete(courierBookings);
  await forgetCustomers();
  Object.assign(process.env, { SHIPROCKET_EMAIL: 'api@example.com', SHIPROCKET_PASSWORD: 'secret', SHIPROCKET_PICKUPS: 'del=Primary:110001;bom=Bhiwandi Store:421302;blr=South:560001;ccu=East:700001' });
  calls = []; serviceable = true; walletEmpty = false; tracked = 0; forgetToken();
  globalThis.fetch = fake;
});

async function packed(): Promise<string> {
  const { orderId } = await placeOrder(await guest(), basket());
  await moveOrder(orderId, 'packed');
  calls = [];
  return orderId;
}
const status = async (orderId: string) => (await database().select().from(orderRows).where(eq(orderRows.id, orderId)))[0]?.status;

test('booking a packed order makes the shipment, the tracking number, the pickup and the label, once', async () => {
  const orderId = await packed();
  await bookCourier(orderId);
  await bookCourier(orderId);
  assert.equal(asked('/orders/create/adhoc'), 1);
  assert.equal(asked('/courier/assign/awb'), 1);
  assert.partialDeepStrictEqual(calls.find((c) => c.path === '/orders/create/adhoc')?.body, { order_id: orderId, pickup_location: 'Bhiwandi Store', payment_method: 'COD', sub_total: 898, billing_pincode: '400050', billing_phone: '9876543210', weight: 0.7 });
  assert.partialDeepStrictEqual((await database().select().from(courierBookings))[0], { awb: 'AWB12345', courier: 'Delhivery', labelUrl: 'https://labels.example/1.pdf' });
  assert.equal(await status(orderId), 'packed', 'the courier does not have it yet');
});

test('a booking Shiprocket refuses says why, and carries on where it stopped', async () => {
  const orderId = await packed();
  walletEmpty = true;
  await assert.rejects(bookCourier(orderId), { code: 'courier_refused', message: 'Shiprocket: Insufficient wallet balance' });
  walletEmpty = false;
  await bookCourier(orderId);
  assert.equal(asked('/orders/create/adhoc'), 1);
});

test('an order that is not packed cannot be booked', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  await assert.rejects(bookCourier(orderId), { code: 'wrong_step' });
});

test('the courier’s news ships and delivers the order, and repeats or late news change nothing', async () => {
  const orderId = await packed();
  await bookCourier(orderId);
  await courierNews('AWB12345', 42);
  await courierNews('AWB12345', 42);
  assert.equal(await status(orderId), 'shipped');
  assert.partialDeepStrictEqual((await database().select().from(shipments).where(eq(shipments.orderId, orderId))), [{ courier: 'Delhivery', tracking: 'AWB12345' }]);
  await courierNews('AWB12345', 7);
  await courierNews('AWB12345', 18);
  assert.equal(await status(orderId), 'delivered');
  await courierNews('NOBODY', 7);
});

test('news the courier never sent is fetched by the scheduled job', async () => {
  const orderId = await packed();
  await bookCourier(orderId);
  tracked = 7;
  await syncCourier();
  assert.equal(await status(orderId), 'delivered');
});

test('a cancelled order’s booking is called off', async () => {
  const orderId = await packed();
  await bookCourier(orderId);
  await cancelByShop(orderId, 'Damaged in packing');
  await syncCourier();
  await syncCourier();
  assert.equal(asked('/orders/cancel'), 1);
});

test('a pincode no courier serves is refused, but Shiprocket being down stops nobody', async () => {
  serviceable = false;
  await assert.rejects(placeOrder(await guest(), basket()), (error: { fields?: { pincode?: string } }) => /No courier takes cash/.test(error.fields?.pincode ?? ''));
  globalThis.fetch = async () => { throw new Error('offline'); };
  forgetToken();
  assert.equal((await placeOrder(await guest(), basket())).status, 'confirmed');
});
