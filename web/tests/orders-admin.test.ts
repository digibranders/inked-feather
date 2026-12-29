/* The admin's half of an order: what each role is shown, and every button that changes something. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { desc, eq } from 'drizzle-orm';
import { BUYER, basket, forgetCustomers, freshShop, guest, mailTo, setShelf, shelf } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { activity, notices, orders, payments, refunds, returns, roles, staff } from '../db/schema.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import type { AdminOrder } from '../lib/server/admin-orders.ts';
import { adminState } from '../lib/server/catalogue-state.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { getOrder, requestReturn } from '../lib/server/orders.ts';
import { testCharge, verifyPayment } from '../lib/server/payments.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';

const people = new Map<string, StaffMember>();
const as = (role: string): StaffMember => {
  const person = people.get(role);
  assert.ok(person, `there is a sample ${role}`);
  return person;
};
const run = (role: string, path: string, body: unknown = {}): Promise<void> => runAdmin(as(role), 'POST', path.split('/'), async () => body);
const seen = async (id: string, role = 'owner'): Promise<AdminOrder> => {
  const order = (await adminState(as(role))).orders.find((o) => o.id === id);
  assert.ok(order, `${role} is shown ${id}`);
  return order;
};
const SENT = { parcels: [{ courier: 'Delhivery', tracking: 'DL123456789' }] };
const REFERENCE = 'UTR99887766';
const UPI = { kind: 'upi', upi: 'asha.rao@okaxis' };

before(async () => {
  await freshShop();
  const powers = new Map((await database().select().from(roles)).map((r) => [r.key, r.permissions]));
  for (const p of await database().select().from(staff)) people.set(p.role, { id: p.id, name: p.name, email: p.email, role: p.role, roleLabel: p.role, permissions: powers.get(p.role) ?? [], authorId: p.authorId });
});
after(closeDatabase);
beforeEach(forgetCustomers);

const cashOrder = async (visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> => (await placeOrder(visitor, basket(extra))).orderId;
async function paidOrder(visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI', ...extra }));
  await verifyPayment(visitor, { orderId, ...(await testCharge(visitor, { orderId, outcome: 'success' })) });
  return orderId;
}
async function deliver(id: string): Promise<void> {
  await run('operations', `order-steps/${id}`, { to: 'packed' });
  await run('operations', `order-parcels/${id}`, SENT);
  await run('operations', `order-steps/${id}`, { to: 'delivered' });
}

test('an order goes from paid to delivered, with the history, the log and the emails', async () => {
  const visitor = await guest();
  const id = await paidOrder(visitor);
  const fresh = await seen(id);
  assert.deepEqual([fresh.status, fresh.customer, fresh.phone, fresh.payment, fresh.total, fresh.lines[0]?.unit], ['paid', BUYER.name, BUYER.phone, 'UPI', 898, 449]);
  await deliver(id);
  const done = await seen(id);
  assert.equal(done.status, 'delivered');
  assert.deepEqual([done.shipments[0]?.courier, done.shipments[0]?.tracking], ['Delhivery', 'DL123456789']);
  assert.ok(done.deliveredAt);
  assert.deepEqual(done.events.slice(-3).map((e) => e.who), Array(3).fill(as('operations').name));
  const log = await database().select().from(activity).where(eq(activity.subject, id));
  assert.equal(log.length, 3);
  const subjects = (await mailTo(BUYER.email)).map((m) => m.subject);
  assert.ok(subjects.includes(`Order ${id} is on its way`) && subjects.includes(`Order ${id} was delivered`));
  assert.equal((await getOrder(visitor, id)).status, 'delivered');
});

test('a role can do only what it is allowed to', async () => {
  const id = await cashOrder(await guest());
  const refused = { code: 'not_allowed' };
  await assert.rejects(run('accounts', `order-steps/${id}`, { to: 'packed' }), refused);
  await assert.rejects(run('accounts', `order-cancel/${id}`, { reason: 'Out of stock' }), refused);
  await assert.rejects(run('catalogue', 'order-packing', { ids: [id] }), refused);
  await assert.rejects(run('operations', 'refunds/x', {}), refused);
  await assert.rejects(run('operations', 'remittances', {}), refused);
  assert.equal((await seen(id)).status, 'paid');
});

test('customer details are kept from roles that do not need them', async () => {
  const id = await cashOrder(await guest());
  assert.equal((await seen(id, 'operations')).email, BUYER.email);
  const forBooks = await adminState(as('catalogue'));
  assert.ok(!JSON.stringify([forBooks.orders, forBooks.notices]).includes(BUYER.phone));
  assert.ok(!JSON.stringify([forBooks.orders, forBooks.notices]).includes(BUYER.email));
  assert.equal(forBooks.orders[0]?.customer, '');
});

test('an author is shown sales of their own books only, with no customer and no other book', async () => {
  await cashOrder(await guest(), { lines: [{ bookId: 'attar', format: 'paperback', qty: 2 }, { bookId: 'salt-road', format: 'paperback', qty: 1 }] });
  const writer = (id: string): StaffMember => ({ ...as('catalogue'), role: 'author', permissions: ['own'], authorId: id });
  const all = await adminState(as('owner'));
  const book = all.books.find((b) => b.id === 'attar');
  const authorId = all.authors.find((a) => a.name === book?.author)?.id ?? '';
  const [order, ...more] = (await adminState(writer(authorId))).orders;
  assert.equal(more.length, 0);
  assert.deepEqual(order?.lines.map((l) => l.bookId), ['attar']);
  assert.deepEqual([order?.customer, order?.email, order?.phone, order?.city, order?.street, order?.subtotal], ['', '', '', '', '', 898]);
  const other = all.authors.find((a) => !all.books.some((b) => b.author === a.name && ['attar', 'salt-road'].includes(b.id)))?.id ?? '';
  assert.deepEqual((await adminState(writer(other))).orders, []);
});

test('several orders are packed at once, and one that cannot be is named', async () => {
  const visitor = await guest();
  const [first, second] = [await cashOrder(visitor), await cashOrder(visitor)];
  await run('operations', 'order-packing', { ids: [first] });
  await assert.rejects(run('operations', 'order-packing', { ids: [first, second] }), (error: Error) => error.message.includes(first) && !error.message.includes(second));
  assert.equal((await seen(second)).status, 'packed');
});

test('two people pressing the same button change the order once', async () => {
  const id = await cashOrder(await guest());
  const both = await Promise.allSettled([1, 2].map(() => run('operations', `order-steps/${id}`, { to: 'packed' })));
  assert.deepEqual(both.map((b) => b.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await database().select().from(activity).where(eq(activity.subject, id))).length, 1);
});

test('an order from two warehouses needs a tracking number for each parcel', async () => {
  await setShelf(0);
  await setShelf(5, 'bom');
  await setShelf(0, undefined, 'salt-road');
  await setShelf(5, 'del', 'salt-road');
  const id = await cashOrder(await guest(), { lines: [{ bookId: 'attar', format: 'paperback', qty: 1 }, { bookId: 'salt-road', format: 'paperback', qty: 1 }] });
  await run('operations', `order-steps/${id}`, { to: 'packed' });
  assert.deepEqual([...(await seen(id)).warehouses].sort(), ['bom', 'del']);
  const parcel = (warehouseId: string, tracking: string) => ({ warehouseId, courier: 'Blue Dart', tracking });
  await assert.rejects(run('operations', `order-parcels/${id}`, { parcels: [parcel('bom', 'BD11112222')] }), { code: 'invalid' });
  await run('operations', `order-parcels/${id}`, { parcels: [parcel('bom', 'BD11112222'), parcel('del', 'BD33334444')] });
  assert.equal((await seen(id)).shipments.length, 2);
});

test('the shop cancels a paid order with a reason, and accounts sends the money back once', async () => {
  const id = await paidOrder(await guest());
  await assert.rejects(run('operations', `order-cancel/${id}`, { reason: ' ' }), /reason/i);
  await run('operations', `order-cancel/${id}`, { reason: 'The last copy was damaged' });
  const owed = await seen(id);
  assert.deepEqual([owed.status, owed.owed, owed.refundOwed], ['cancelled', 898, 898]);
  assert.equal((await shelf()).reserved, 0);
  assert.ok((await mailTo(BUYER.email)).some((m) => m.subject === `Order ${id} is cancelled` && m.text.includes('The last copy was damaged')));
  const refund = owed.refunds[0]?.id ?? '';
  await run('accounts', `refunds/${refund}`);
  await assert.rejects(run('accounts', `refunds/${refund}`), { code: 'wrong_step' });
  const done = await seen(id);
  assert.deepEqual([done.status, done.refunded, done.owed, done.voided], ['refunded', 898, 0, true]);
  assert.equal((await database().select().from(refunds)).filter((r) => r.status === 'done').length, 1);
});

test('a return is approved, received back into stock and refunded, with the bank reference for a cash order', async () => {
  const visitor = await guest();
  const id = await cashOrder(visitor);
  await deliver(id);
  const before = (await shelf()).onHand;
  await requestReturn(visitor, { orderId: id, bookId: 'attar', format: 'paperback', reason: 'changed_mind', refundTo: UPI });
  const asked = await seen(id);
  assert.equal(asked.status, 'return_requested');
  assert.deepEqual([asked.returns[0]?.reason, asked.returns[0]?.status], ['I changed my mind', 'requested']);
  const key = asked.returns[0]?.key ?? '';
  await run('operations', `return-decisions/${key}`, { to: 'approved' });
  assert.equal((await seen(id)).status, 'return_approved');
  await run('operations', `return-parcels/${key}`, { restock: true });
  assert.equal((await shelf()).onHand, before + 2);
  const back = await seen(id);
  assert.deepEqual([back.status, back.owed], ['return_received', 898]);
  /* Only the people who send refunds see where the money goes, and only until it is sent. */
  assert.deepEqual(back.refunds[0]?.payTo, UPI);
  assert.deepEqual((await seen(id, 'accounts')).refunds[0]?.payTo, UPI);
  assert.equal((await seen(id, 'operations')).refunds[0]?.payTo, null);
  assert.ok((await mailTo(BUYER.email)).some((m) => m.text.includes('goes to your UPI ID or bank account')));
  const refund = back.refunds[0]?.id ?? '';
  await assert.rejects(run('accounts', `refunds/${refund}`, {}), /reference/i);
  await run('accounts', `refunds/${refund}`, { reference: REFERENCE });
  const done = await seen(id);
  assert.deepEqual([done.status, done.refunds[0]?.reference, done.refunds[0]?.status, done.voided], ['refunded', REFERENCE, 'done', false]);
  assert.equal(done.refunds[0]?.payTo, null);
});

test('a return can be turned down with a reason, or closed when the parcel never comes', async () => {
  const visitor = await guest();
  const id = await cashOrder(visitor, { lines: [{ bookId: 'attar', format: 'paperback', qty: 1 }, { bookId: 'salt-road', format: 'paperback', qty: 1 }] });
  await deliver(id);
  for (const bookId of ['attar', 'salt-road']) await requestReturn(visitor, { orderId: id, bookId, format: 'paperback', reason: 'changed_mind', refundTo: UPI });
  const key = async (bookId: string): Promise<string> => (await seen(id)).returns.find((r) => r.bookId === bookId)?.key ?? '';
  await assert.rejects(run('operations', `return-decisions/${await key('attar')}`, { to: 'rejected', reason: '' }));
  await run('operations', `return-decisions/${await key('attar')}`, { to: 'rejected', reason: 'It has been written in' });
  await assert.rejects(run('operations', `return-decisions/${await key('salt-road')}`, { to: 'closed' }), { code: 'wrong_step' });
  await run('operations', `return-decisions/${await key('salt-road')}`, { to: 'approved' });
  await run('operations', `return-decisions/${await key('salt-road')}`, { to: 'closed' });
  const after = await seen(id);
  assert.deepEqual([after.status, after.owed], ['delivered', 0]);
  assert.deepEqual(after.returns.map((r) => r.status).sort(), ['closed', 'rejected']);
  assert.deepEqual((await database().select({ to: returns.refundTo }).from(returns)).map((r) => r.to), [null, null], 'bank details are not kept when nothing is refunded');
  assert.ok((await mailTo(BUYER.email)).some((m) => m.text.includes('did not reach us')));
});

test('a parcel that comes back returns to stock and owes a paid customer their money', async () => {
  const visitor = await guest();
  const [cash, paid] = [await cashOrder(visitor), await paidOrder(visitor)];
  for (const id of [cash, paid]) {
    await run('operations', `order-steps/${id}`, { to: 'packed' });
    await run('operations', `order-parcels/${id}`, SENT);
    await run('operations', `order-steps/${id}`, { to: 'rto' });
  }
  const [one, two] = [await seen(cash), await seen(paid)];
  assert.deepEqual([one.status, one.owed, one.undelivered], ['rto', 0, true]);
  assert.deepEqual([two.status, two.owed, two.undelivered], ['return_received', 898, true]);
});

test('cash from a courier is recorded only when it adds up, and once', async () => {
  const visitor = await guest();
  const [first, second, open] = [await cashOrder(visitor), await cashOrder(visitor), await cashOrder(visitor)];
  await deliver(first);
  await deliver(second);
  const pay = (orderIds: string[], amount: number, reference = REFERENCE) => run('accounts', 'remittances', { orderIds, amount, reference });
  await assert.rejects(pay([first, second], 898), /1,796/);
  await assert.rejects(pay([first, open], 1796), (error: Error) => error.message.includes(open));
  await assert.rejects(pay([first], 898, 'x'), /reference/i);
  await pay([first, second], 1796);
  await assert.rejects(pay([first], 898));
  assert.deepEqual((await seen(first)).remittance, { reference: REFERENCE });
  assert.equal((await database().select().from(payments).where(eq(payments.orderId, first)))[0]?.status, 'cash_received');
});

test('an old finished order leaves the screen, but one that still needs something stays', async () => {
  const visitor = await guest();
  const [settled, unpaid] = [await cashOrder(visitor), await cashOrder(visitor)];
  await deliver(settled);
  await deliver(unpaid);
  await run('accounts', 'remittances', { orderIds: [settled], amount: 898, reference: REFERENCE });
  await database().update(orders).set({ createdAt: new Date(Date.now() - 120 * 86_400_000) });
  assert.deepEqual((await adminState(as('owner'))).orders.map((o) => o.id), [unpaid]);
});

test('staff see what was emailed, and can send a failed one again', async () => {
  const id = await cashOrder(await guest());
  await run('operations', `order-steps/${id}`, { to: 'packed' });
  await run('operations', `order-parcels/${id}`, SENT);
  const [latest] = await database().select().from(notices).where(eq(notices.orderId, id)).orderBy(desc(notices.createdAt)).limit(1);
  assert.ok(latest);
  await database().update(notices).set({ status: 'failed', error: 'The mail service was down' }).where(eq(notices.id, latest.id));
  const failed = (await adminState(as('operations'))).notices.find((n) => n.id === latest.id);
  assert.deepEqual([failed?.status, failed?.to, failed?.orderId, failed?.what], ['failed', BUYER.email, id, 'Order shipped']);
  await run('operations', 'notices', {});
  assert.equal((await adminState(as('operations'))).notices.find((n) => n.id === latest.id)?.status, 'sent');
});
