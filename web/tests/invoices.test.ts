/* Invoices, credit notes, the GST report and the sales report, against orders added up by hand. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { HOME, basket, forgetCustomers, freshShop, guest, staffByRole } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { creditNotes, invoices, orderLines, refunds, returns, settings } from '../db/schema.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { customerInvoice, orderPapers, papersPage, staffPapers } from '../lib/server/invoices.ts';
import { cancelByShop, moveOrder, requestReturn } from '../lib/server/orders.ts';
import { payRefund, testCharge, verifyPayment } from '../lib/server/payments.ts';
import { gstReport, salesReport } from '../lib/server/reports.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';

let as: (role: string) => StaffMember;
const run = (role: string, path: string, body: unknown = {}): Promise<void> => runAdmin(as(role), 'POST', path.split('/'), async () => body);
const PARCEL = { courier: 'Delhivery', tracking: 'DL123456789' };
const GSTIN = '27ABCDE1234F1Z5'; /* 27 is Maharashtra */

before(async () => {
  await freshShop();
  as = await staffByRole();
  await database().insert(settings).values({ key: 'business', value: { tds: 10, gstin: GSTIN, address: '1 Press Lane, Mumbai' } });
});
after(closeDatabase);
beforeEach(forgetCustomers);

const line = (format: string, qty = 1) => ({ bookId: 'attar', format, qty });
const cash = async (visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> => (await placeOrder(visitor, basket({ lines: [line('paperback')], ...extra }))).orderId;
async function online(visitor: Visitor, extra: Record<string, unknown>): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI', ...extra }));
  await verifyPayment(visitor, { orderId, ...(await testCharge(visitor, { orderId, outcome: 'success' })) });
  return orderId;
}
async function deliver(id: string): Promise<void> {
  await moveOrder(id, 'packed');
  await moveOrder(id, 'shipped', PARCEL);
  await moveOrder(id, 'delivered');
}
async function sendBack(visitor: Visitor, orderId: string, format: string): Promise<void> {
  await requestReturn(visitor, { orderId, bookId: 'attar', format, reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okaxis' } });
  const [asked] = await database().select({ id: returns.id }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(eq(orderLines.orderId, orderId));
  assert.ok(asked);
  await run('operations', `return-decisions/${asked.id}`, { to: 'approved' }).catch(() => run('owner', `return-decisions/${asked.id}`, { to: 'approved' }));
  await run('operations', `return-parcels/${asked.id}`, { restock: false });
}
const invoiceOf = async (orderId: string) => (await database().select().from(invoices).where(eq(invoices.orderId, orderId)))[0];
const creditsOf = (orderId: string) => database().select().from(creditNotes).where(eq(creditNotes.orderId, orderId));
const month = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
const today = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

test('a printed order gets its invoice when it is packed, once, with the delivery charge on it', async () => {
  const id = await cash(await guest());
  assert.equal(await invoiceOf(id), undefined);
  await moveOrder(id, 'packed');
  const made = await invoiceOf(id);
  assert.match(made?.number ?? '', /^IF\/\d\d-\d\d\/00001$/);
  await moveOrder(id, 'shipped', PARCEL);
  assert.equal((await invoiceOf(id))?.number, made?.number);
  const body = made?.body;
  assert.ok(body);
  assert.deepEqual(body.lines.map((l) => [l.format, l.hsn, l.rate, l.amountPaise, l.taxPaise]), [['paperback', '4901', 0, 44900, 0], ['delivery', '4901', 0, 4900, 0]]);
  assert.deepEqual([body.totalPaise, body.taxablePaise, body.seller.gstin, body.seller.state, body.placeOfSupply, body.intraState, body.title], [49800, 49800, GSTIN, 'Maharashtra', 'Maharashtra', true, 'Bill of supply']);
});

test('an e-book order gets its invoice when it is paid, with the tax inside the price', async () => {
  const id = await online(await guest(), { lines: [line('ebook')], address: null });
  const body = (await invoiceOf(id))?.body;
  assert.ok(body);
  /* 229.00 / 1.05 = 218.095, so 218.10 and 10.90, split 5.45 and 5.45. */
  assert.deepEqual([body.title, body.taxablePaise, body.cgstPaise, body.sgstPaise, body.igstPaise, body.totalPaise], ['Tax invoice', 21810, 545, 545, 0, 22900]);
});

test('a buyer in another state is charged IGST', async () => {
  const id = await online(await guest(), { lines: [line('hardcover'), line('ebook')], address: { ...HOME, city: 'Bengaluru', state: 'Karnataka', pincode: '560001' } });
  await moveOrder(id, 'packed');
  const body = (await invoiceOf(id))?.body;
  assert.deepEqual([body?.intraState, body?.placeOfSupply, body?.cgstPaise, body?.igstPaise], [false, 'Karnataka', 0, 1090]);
});

test('numbers have no gaps, even when orders are packed together or a step fails', async () => {
  const visitor = await guest();
  const ids = [];
  for (let i = 0; i < 4; i += 1) ids.push(await cash(visitor));
  await assert.rejects(moveOrder(ids[0] ?? '', 'packed', [], null, async () => { throw new Error('stopped half way'); }));
  await Promise.all(ids.map((id) => moveOrder(id, 'packed')));
  const numbers = (await database().select({ n: invoices.number }).from(invoices)).map((r) => Number(r.n.split('/')[2])).sort((a, b) => a - b);
  assert.deepEqual(numbers, [1, 2, 3, 4]);
});

test('an invoice stays as it was when the settings or the book change later', async () => {
  const id = await cash(await guest());
  await moveOrder(id, 'packed');
  await database().update(settings).set({ value: { tds: 10, gstin: '', address: 'Somewhere else' } }).where(eq(settings.key, 'business'));
  await moveOrder(id, 'shipped', PARCEL);
  assert.equal((await invoiceOf(id))?.body.seller.address, '1 Press Lane, Mumbai');
  await database().update(settings).set({ value: { tds: 10, gstin: GSTIN, address: '1 Press Lane, Mumbai' } }).where(eq(settings.key, 'business'));
});

test('cancelling before an invoice needs no credit note, and after it needs one for everything', async () => {
  const visitor = await guest();
  const [early, late] = [await cash(visitor), await cash(visitor)];
  await cancelByShop(early, 'No copies left');
  await moveOrder(late, 'packed');
  await cancelByShop(late, 'No copies left');
  assert.equal((await creditsOf(early)).length, 0);
  const [note] = await creditsOf(late);
  assert.match(note?.number ?? '', /^CN\/\d\d-\d\d\/00001$/);
  assert.deepEqual([note?.body.totalPaise, note?.body.corrects, note?.invoiceNumber], [49800, (await invoiceOf(late))?.number, (await invoiceOf(late))?.number]);
});

test('a parcel that came back undelivered is credited in full', async () => {
  const id = await cash(await guest());
  await moveOrder(id, 'packed');
  await moveOrder(id, 'shipped', PARCEL);
  await moveOrder(id, 'rto');
  assert.deepEqual((await creditsOf(id)).map((n) => n.body.totalPaise), [49800]);
});

test('credit notes for books sent back add up to what is refunded', async () => {
  const visitor = await guest();
  const id = await cash(visitor);
  await deliver(id);
  await sendBack(visitor, id, 'paperback');
  const [note] = await creditsOf(id);
  /* The only printed book came back, so the delivery charge goes back too. */
  assert.deepEqual([note?.body.totalPaise, note?.body.lines.map((l) => l.format)], [49800, ['paperback', 'delivery']]);
  const owed = await database().select().from(refunds);
  assert.deepEqual(owed.map((r) => r.amountPaise), [49800]);
});

/* Three orders, added up by hand:
     1. paperback 449 + delivery 49                                                  = 498.00, kept
     2. e-book 229                                                                   = 229.00, kept
     3. hardcover 749 + e-book 229 - 98 off (75.05 and 22.95) = 673.95 + 206.05      = 880.00, hardcover sent back
   Left: 449 + 49 + 229 + 206.05 = 933.05. The 5% part: 435.05, of which tax 10.90 + 9.81 = 20.71. */
async function threeOrders(): Promise<{ visitor: Visitor; ids: string[] }> {
  const visitor = await guest();
  const third = await online(visitor, { lines: [line('hardcover'), line('ebook')], coupon: 'FIRSTPAGE10' });
  await deliver(third);
  await sendBack(visitor, third, 'hardcover');
  const first = await cash(visitor);
  await deliver(first);
  const second = await online(visitor, { lines: [line('ebook')], address: null });
  /* None of these is a sale. */
  await cancelByShop(await cash(visitor), 'Asked us to');
  await placeOrder(visitor, basket({ paymentMethod: 'UPI', lines: [line('paperback')] }));
  return { visitor, ids: [first, second, third] };
}

test('the GST report matches three orders added up by hand', async () => {
  await threeOrders();
  const report = await gstReport(as('accounts'), month());
  assert.deepEqual([report.invoices, report.credits], [3, 1]);
  assert.deepEqual(report.rows, [
    { hsn: '4901', rate: 0, taxable: 498, cgst: 0, sgst: 0, igst: 0, total: 498 },
    { hsn: '998431', rate: 5, taxable: 414.34, cgst: 10.36, sgst: 10.35, igst: 0, total: 435.05 },
  ]);
  assert.deepEqual([report.taxable, report.tax, report.total], [912.34, 20.71, 933.05]);
  const added = report.register.reduce((sum, r) => sum + Math.round((r.taxable + r.cgst + r.sgst + r.igst) * 100), 0);
  assert.equal(added, 93305);
  assert.equal(report.months[0], month());
});

test('a month with no sales is empty, and a month that makes no sense is refused', async () => {
  const empty = await gstReport(as('accounts'), '2020-01');
  assert.deepEqual([empty.rows, empty.total], [[], 0]);
  await assert.rejects(gstReport(as('accounts'), '2020-13'), { code: 'invalid' });
});

test('the sales report matches the same orders, before delivery fees', async () => {
  await threeOrders();
  const by = (group: string) => salesReport(as('accounts'), { from: today(), to: today(), by: group });
  assert.deepEqual((await by('format')).rows, [{ key: 'paperback', name: 'Paperback', copies: 1, revenue: 449 }, { key: 'ebook', name: 'E-book', copies: 2, revenue: 435.05 }]);
  assert.deepEqual((await by('book')).rows.map((r) => [r.copies, r.revenue]), [[3, 884.05]]);
  assert.deepEqual((await by('warehouse')).rows.map((r) => [r.key, r.copies]), [['bom', 1], ['download', 2]]);
  assert.deepEqual((await salesReport(as('accounts'), { from: '2020-01-01', to: '2020-02-01', by: 'book' })).rows, []);
  await assert.rejects(by('customer'), { code: 'invalid' });
});

test('money reports are only for roles that see sales', async () => {
  await assert.rejects(gstReport(as('operations'), month()), { code: 'not_allowed' });
  await assert.rejects(salesReport(as('operations'), { from: today(), to: today(), by: 'book' }), { code: 'not_allowed' });
});

test('a customer opens the invoice and credit note of their own order only', async () => {
  const { visitor, ids } = await threeOrders();
  const papers = await customerInvoice(visitor, ids[2] ?? '');
  assert.deepEqual(papers.map((p) => p.title), ['Tax invoice', 'Credit note']);
  await assert.rejects(customerInvoice(await guest(), ids[2] ?? ''), { code: 'not_found' });
  const waiting = await cash(visitor);
  await assert.rejects(customerInvoice(visitor, waiting), { code: 'no_invoice' });
});

test('staff need the right to see orders, and names are never run as code on the page', async () => {
  const visitor = await guest();
  const id = await cash(visitor, { contact: { name: 'Asha <b>Rao</b>', email: 'asha@example.com', phone: '9876543210' } });
  await moveOrder(id, 'packed');
  await assert.rejects(orderPapers(as('catalogue'), id), { code: 'not_allowed' });
  const page = papersPage(await orderPapers(as('operations'), id));
  assert.ok(page.includes('Asha &lt;b&gt;Rao&lt;/b&gt;') && !page.includes('<b>Rao'));
});

test('staff open the invoice or the credit note, and only those who refund see credit notes', async () => {
  const { ids } = await threeOrders();
  const [first = '', , third = ''] = ids;
  assert.deepEqual((await staffPapers(as('operations'), third, false)).map((p) => p.title), ['Tax invoice']);
  assert.deepEqual((await staffPapers(as('accounts'), third, true)).map((p) => p.title), ['Credit note']);
  await assert.rejects(staffPapers(as('operations'), third, true), { code: 'not_allowed' });
  await assert.rejects(staffPapers(as('accounts'), first, true), { code: 'not_found' });
});

test('a refund that is sent changes nothing on paper', async () => {
  const { ids } = await threeOrders();
  const [due] = await database().select().from(refunds);
  assert.equal(due?.amountPaise, 67395);
  await payRefund(due?.id ?? '');
  assert.equal((await creditsOf(ids[2] ?? '')).length, 1);
  const { rows } = await database().execute<{ n: number }>(sql`select count(*)::int as n from credit_notes`);
  assert.equal(rows[0]?.n, 1);
});
