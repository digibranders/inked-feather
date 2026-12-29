/* Problems found by trying to break the shop and the admin. Each test is one of them, so none can come back. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server.js';
import { BOOK, BUYER, basket, email, forgetCustomers, freshShop, guest, signIn, staffByRole } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { files, invoices, offers, orders, refunds, warehouses } from '../db/schema.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import { adminState, shopState } from '../lib/server/catalogue-state.ts';
import { tidyPhone, type Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { quote } from '../lib/server/customer-pricing.ts';
import { api, json, readBody } from '../lib/server/http.ts';
import { ebookLink, listLibrary } from '../lib/server/library.ts';
import { getOrder, moveOrder, requestReturn } from '../lib/server/orders.ts';
import { testCharge } from '../lib/server/payments.ts';
import { reviewGate } from '../lib/server/reviews.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';

let as: (role: string) => StaffMember;
const run = (path: string, body: unknown = {}, method = 'POST', role = 'owner'): Promise<void> => runAdmin(as(role), method, path.split('/'), async () => body);
const POEMS = 'blue-hour';
const EBOOK = [{ bookId: BOOK, format: 'ebook', qty: 1 }];

before(async () => { await freshShop(); as = await staffByRole(); });
after(closeDatabase);
beforeEach(async () => {
  await forgetCustomers();
  await database().delete(offers).where(sql`code <> 'FIRSTPAGE10'`);
});

const buyer = async (): Promise<Visitor> => (await signIn(email(BUYER.email))).visitor;
async function deliver(id: string): Promise<void> {
  await moveOrder(id, 'packed');
  await moveOrder(id, 'shipped', { courier: 'Delhivery', tracking: 'DL123456789' });
  await moveOrder(id, 'delivered');
}

test('an offer on one subject is taken off that subject alone, on the invoice and in refunds', async () => {
  await database().insert(offers).values({ code: 'POEMS', kind: 'percent', percent: 50, genre: 'Poetry', usesPerCustomer: 9 });
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ coupon: 'POEMS', lines: [{ bookId: POEMS, format: 'paperback', qty: 1 }, { bookId: BOOK, format: 'paperback', qty: 1 }] }));
  await deliver(orderId);
  const order = await getOrder(visitor, orderId);
  const poems = order.lines.find((l) => l.bookId === POEMS)?.unit ?? 0;
  assert.equal(order.discount, Math.round(poems / 2));
  const [bill] = await database().select().from(invoices).where(eq(invoices.orderId, orderId));
  const offOn = (bookId: string): number | undefined => bill?.body.lines.find((l) => l.bookId === bookId)?.discountPaise;
  assert.deepEqual([offOn(POEMS), offOn(BOOK)], [order.discount * 100, 0]);
  assert.equal((await requestReturn(visitor, { orderId, bookId: BOOK, reason: 'changed_mind', refundTo: { kind: 'upi', upi: 'asha@okaxis' } })).refund.amount, 449);
  assert.equal((await requestReturn(visitor, { orderId, bookId: POEMS, reason: 'changed_mind', refundTo: { kind: 'upi', upi: 'asha@okaxis' } })).refund.amount, poems - order.discount + order.shipping);
});

test('an e-book in a cash on delivery order opens only once the cash is paid', async () => {
  const visitor = await buyer();
  const { orderId } = await placeOrder(visitor, basket({ lines: [...EBOOK, { bookId: BOOK, format: 'paperback', qty: 1 }] }));
  for (const step of ['packed', 'shipped'] as const) {
    await moveOrder(orderId, step, step === 'shipped' ? { courier: 'Delhivery', tracking: 'DL123456789' } : []);
    assert.deepEqual(await listLibrary(visitor), [], `nothing to read when ${step}`);
    await assert.rejects(ebookLink(visitor, { bookId: BOOK }), { code: 'not_owned' });
    assert.equal((await reviewGate(visitor, BOOK)).state, 'awaiting_delivery');
  }
  await moveOrder(orderId, 'delivered');
  assert.equal((await listLibrary(visitor)).length, 1);
});

test('an e-book with no file is not sold', async () => {
  const [file] = await database().delete(files).where(eq(files.bookId, BOOK)).returning();
  assert.ok(file);
  try {
    await assert.rejects(quote({ lines: EBOOK }, await guest()), { code: 'book_gone' });
    const shown = (await shopState()).books.find((b) => b.id === BOOK);
    assert.deepEqual([shown?.prices.ebook, shown?.prices.paperback], [undefined, 449]);
    assert.equal((await adminState(as('owner'))).books.find((b) => b.id === BOOK)?.prices.ebook, 229, 'staff still see its price');
  } finally { await database().insert(files).values(file); }
});

test('an e-book someone already owns is not sold to them again, and its file cannot be taken away', async () => {
  const visitor = await buyer();
  const pay = { paymentMethod: 'UPI', lines: EBOOK, address: null };
  const { orderId } = await placeOrder(visitor, basket(pay));
  await testCharge(visitor, { orderId, outcome: 'success' });
  await assert.rejects(placeOrder(visitor, basket(pay)), { code: 'already_owned' });
  await placeOrder(await guest(), basket({ ...pay, contact: { ...BUYER, email: 'else@example.com', phone: '9876500000' } }));
  await assert.rejects(run(`ebooks/${BOOK}`, undefined, 'DELETE'), { status: 409 });
});

test('an order an offer makes free needs no payment', async () => {
  await database().insert(offers).values({ code: 'GIFT', kind: 'amount', amountPaise: 1_000_000, usesPerCustomer: 9 });
  const visitor = await buyer();
  const placed = await placeOrder(visitor, basket({ coupon: 'GIFT', paymentMethod: 'UPI', lines: EBOOK, address: null }));
  assert.deepEqual([placed.status, placed.total, placed.payment], ['paid', 0, null]);
  const order = await getOrder(visitor, placed.orderId);
  assert.deepEqual([order.payment.status, order.can.pay, order.invoice, order.holdUntil], ['paid', false, true, null]);
  assert.equal((await listLibrary(visitor)).length, 1);
});

test('a mobile number typed with a 0 in front is understood', () => {
  assert.equal(tidyPhone('09876543210'), '9876543210');
  assert.equal(tidyPhone('098765 43210'), '9876543210');
  assert.equal(tidyPhone('0123456789'), '');
});

test('a cash order an offer makes free leaves nothing for the courier to pay', async () => {
  await database().insert(offers).values({ code: 'GIFT', kind: 'amount', amountPaise: 1_000_000, usesPerCustomer: 9 });
  const { orderId, status, total } = await placeOrder(await guest(), basket({ coupon: 'GIFT' }));
  assert.deepEqual([status, total], ['confirmed', 0]);
  await deliver(orderId);
  assert.equal((await adminState(as('accounts'))).orders.find((o) => o.id === orderId)?.remittance?.reference, 'NOTHING DUE');
});

test('two people recording one refund: the second is told, and only one is kept', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket());
  await deliver(orderId);
  const asked = await requestReturn(visitor, { orderId, bookId: BOOK, reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okaxis' } });
  await run(`return-decisions/${asked.key}`, { to: 'approved' });
  await run(`return-parcels/${asked.key}`, { restock: true });
  const [due] = await database().select().from(refunds);
  const sent = await Promise.allSettled(['FIRSTREF01', 'SECONDREF1'].map((reference) => run(`refunds/${due?.id}`, { reference })));
  assert.deepEqual(sent.map((s) => s.status).sort(), ['fulfilled', 'rejected']);
});

test('a print run takes at most a tenth more than was ordered', async () => {
  await run('print-runs', { bookId: BOOK, format: 'paperback', qty: 100, printer: 'Press', unitCost: 80, due: '2099-01-01' });
  const id = (await adminState(as('owner'))).printRuns[0]?.id;
  await assert.rejects(run(`print-receipts/${id}`, { split: { blr: 111 } }), { code: 'invalid' });
  await run(`print-receipts/${id}`, { split: { blr: 110 } });
});

/* ---- input no form would send ---- */
const send = (body: string, path = 'http://shop.test/api/x'): NextRequest => new NextRequest(path, { method: 'POST', body, headers: { origin: 'http://shop.test', host: 'shop.test' } });

test('characters the database cannot hold are dropped, and unreadable input is a clear refusal', async () => {
  assert.deepEqual(await readBody(send('{"name":"A\\u0000B","list":["x\\u0000"]}')), { name: 'AB', list: ['x'] });
  const status = async (work: () => Promise<unknown>): Promise<number> => (await api(async () => json(await work()))(send('{}'))).status;
  assert.equal(await status(() => quote(null, { sessionId: null, userId: null, name: '', email: null, phone: null, links: [] })), 400);
  assert.equal(await status(() => database().select().from(orders).where(eq(orders.id, '\u0000'))), 400);
  assert.equal(await status(() => runAdmin(as('owner'), 'PATCH', ['staff', 'nobody'], async () => ({ active: true }))), 400);
  assert.equal(await status(async () => { throw new Error('a real fault'); }), 503);
});

/* ---- admin ---- */
test('two roles can both have names in Hindi', async () => {
  await run('roles', { label: 'पैकिंग', permissions: ['overview'] });
  await run('roles', { label: 'लेखा', permissions: ['overview'] });
  await assert.rejects(run('roles', { label: 'लेखा', permissions: ['overview'] }), { code: 'taken' });
});

test('a state must be a real one, because it decides the tax on invoices', async () => {
  const [bengaluru] = await database().select().from(warehouses).where(eq(warehouses.id, 'blr'));
  await database().update(warehouses).set({ zones: ['5'] }).where(eq(warehouses.id, 'blr'));
  const warehouse = { id: 'qa', city: 'Chennai', zones: ['6'], cutoff: '2 pm' };
  await assert.rejects(run('warehouses', { ...warehouse, state: 'Tamilnadu' }), { code: 'invalid' });
  await run('warehouses', { ...warehouse, state: 'tamil nadu' });
  const [made] = await database().select().from(warehouses).where(eq(warehouses.id, 'qa'));
  assert.equal(made?.state, 'Tamil Nadu');
  await database().execute(sql`delete from stock where warehouse_id = 'qa'`);
  await database().delete(warehouses).where(eq(warehouses.id, 'qa'));
  await database().update(warehouses).set({ zones: bengaluru?.zones ?? [] }).where(eq(warehouses.id, 'blr'));
  const trade = { shop: 'Fort Books', email: 'a@example.com', address: '1 Fort Road', city: 'Kochi', pincode: '682001', gstin: '', discount: 10, lines: [{ bookId: BOOK, format: 'paperback', qty: 10 }] };
  await assert.rejects(run('trade-orders', { ...trade, state: 'Kerela' }), { code: 'invalid' });
});

test('an offer can only be for a subject that has books', async () => {
  const offer = { kind: 'percent', rate: 0.1, active: true, isNew: true };
  await assert.rejects(run('offers/WRONG10', { ...offer, subject: 'Nothing' }, 'PUT'), { code: 'invalid' });
  await run('offers/RIGHT10', { ...offer, subject: 'Poetry' }, 'PUT');
});
