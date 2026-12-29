/* Royalties, print runs, trade orders, manuscripts and visits. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { basket, forgetCustomers, freshShop, guest, mailTo, setShelf, shelf, staffByRole } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { activity, invoices, orderLines, pageViews, returns, settings, stockMoves, submissions } from '../db/schema.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import { adminState } from '../lib/server/catalogue-state.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { moveOrder, requestReturn } from '../lib/server/orders.ts';
import { recordView, visitReport } from '../lib/server/page-views.ts';
import { salesReport } from '../lib/server/reports.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';
import { openManuscript, receiveManuscript } from '../lib/server/submissions.ts';
import { writeZip } from '../lib/server/zip.ts';

process.env.FILES_FOLDER = mkdtempSync(join(tmpdir(), 'inked-scripts-'));
let as: (role: string) => StaffMember;
const run = (role: string, path: string, body: unknown = {}, method = 'POST'): Promise<void> => runAdmin(as(role), method, path.split('/'), async () => body);
const AUTHOR = 'farah-qureshi';
const writer = (authorId: string): StaffMember => ({ ...as('catalogue'), role: 'author', permissions: ['own'], authorId });
const day = (shift = 0): string => new Date(Date.now() + shift * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const RATES = { hardcover: 10, paperback: 7.5, ebook: 25, advance: 0, startsOn: day(-30) };

before(async () => {
  await freshShop();
  as = await staffByRole();
  await database().insert(settings).values({ key: 'business', value: { tds: 10, gstin: '27ABCDE1234F1Z5', address: '1 Press Lane, Mumbai' } });
});
after(closeDatabase);
beforeEach(async () => { await forgetCustomers(); await setShelf(100); });

/* ---- royalties ---- */
async function delivered(lines: Record<string, unknown>[], visitor?: Awaited<ReturnType<typeof guest>>): Promise<string> {
  const { orderId } = await placeOrder(visitor ?? await guest(), basket({ lines }));
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', { courier: 'Delhivery', tracking: 'DL123456789' });
  await moveOrder(orderId, 'delivered');
  return orderId;
}
const accountOf = async (authorId = AUTHOR, person = as('accounts')) => {
  const found = (await adminState(person)).royalties.find((r) => r.authorId === authorId);
  assert.ok(found, `${authorId} has an account`);
  return found;
};

test('royalty is earned on delivered copies, less the advance, what was paid and the tax', async () => {
  await run('accounts', `royalty-contracts/${AUTHOR}`, { ...RATES, advance: 100 }, 'PUT');
  await delivered([{ bookId: 'attar', format: 'paperback', qty: 4 }]);
  await placeOrder(await guest(), basket()); /* not delivered, so nothing is earned */
  /* 4 x 449 = 1796, at 7.5% = 134.70, so 135. Less 100 leaves 35. Tax 10% = 3.50, so 4. To pay 31. */
  const { statement } = await accountOf();
  assert.deepEqual([statement.earned, statement.recouped, statement.unearned, statement.gross, statement.tds, statement.payable], [135, 100, 0, 35, 4, 31]);
  assert.deepEqual(statement.rows.map((r) => [r.format, r.copies, r.value, r.rate, r.royalty]), [['paperback', 4, 1796, 7.5, 135]]);
});

test('a payout must be the exact amount, is recorded once, and leaves nothing to pay', async () => {
  await run('accounts', `royalty-contracts/${AUTHOR}`, RATES, 'PUT');
  await delivered([{ bookId: 'attar', format: 'paperback', qty: 4 }]);
  await assert.rejects(run('accounts', `royalty-payouts/${AUTHOR}`, { amount: 100, reference: 'UTR0011223' }), /₹121/);
  const both = await Promise.allSettled([1, 2].map((n) => run('accounts', `royalty-payouts/${AUTHOR}`, { amount: 121, reference: `UTR001122${n}` })));
  assert.deepEqual(both.map((b) => b.status).sort(), ['fulfilled', 'rejected']);
  const account = await accountOf();
  assert.deepEqual([account.payouts.length, account.payouts[0]?.net, account.statement.paid, account.statement.payable], [1, 121, 135, 0]);
});

test('new rates count from their day on and never change what was earned before', async () => {
  await run('accounts', `royalty-contracts/${AUTHOR}`, RATES, 'PUT');
  const old = await delivered([{ bookId: 'attar', format: 'paperback', qty: 4 }]);
  await database().execute(sql`update order_events set created_at = now() - interval '10 days' where order_id = ${old} and status = 'delivered'`);
  await run('accounts', `royalty-contracts/${AUTHOR}`, { ...RATES, paperback: 10, startsOn: day() }, 'PUT');
  await delivered([{ bookId: 'attar', format: 'paperback', qty: 4 }]);
  /* 135 at the old rate and 179.60, so 180, at the new one. */
  const { statement, rates } = await accountOf();
  assert.deepEqual([statement.rows.map((r) => [r.rate, r.royalty]), statement.earned, rates?.paperback], [[[7.5, 135], [10, 180]], 315, 10]);
  await run('accounts', `royalty-payouts/${AUTHOR}`, { amount: 283, reference: 'UTR0099887' }); /* 315 less 31.50, so 32, in tax */
  await assert.rejects(run('accounts', `royalty-contracts/${AUTHOR}`, { ...RATES, paperback: 5, startsOn: day(-20) }, 'PUT'), { code: 'invalid' });
});

test('without a contract nothing is owed, and the copies waiting for one are counted', async () => {
  await delivered([{ bookId: 'attar', format: 'paperback', qty: 2 }]);
  const { rates, statement } = await accountOf();
  assert.deepEqual([rates, statement.earned, statement.waiting?.copies, statement.waiting?.since], [null, 0, 2, day()]);
});

test('a returned book earns nothing', async () => {
  const visitor = await guest();
  await run('accounts', `royalty-contracts/${AUTHOR}`, RATES, 'PUT');
  const orderId = await delivered([{ bookId: 'attar', format: 'paperback', qty: 2 }], visitor);
  await requestReturn(visitor, { orderId, bookId: 'attar', format: 'paperback', reason: 'damaged', refundTo: { kind: 'upi', upi: 'asha@okaxis' } });
  const [asked] = await database().select({ id: returns.id }).from(returns).innerJoin(orderLines, eq(orderLines.id, returns.orderLineId)).where(eq(orderLines.orderId, orderId));
  await run('owner', `return-decisions/${asked?.id}`, { to: 'approved' });
  await run('owner', `return-parcels/${asked?.id}`, { restock: false });
  assert.equal((await accountOf()).statement.earned, 0);
});

test('an author sees only their own statement, and other roles see none', async () => {
  await run('accounts', `royalty-contracts/${AUTHOR}`, RATES, 'PUT');
  assert.deepEqual((await adminState(writer(AUTHOR))).royalties.map((r) => r.authorId), [AUTHOR]);
  assert.deepEqual((await adminState(as('operations'))).royalties, []);
  await assert.rejects(run('operations', `royalty-contracts/${AUTHOR}`, RATES, 'PUT'), { code: 'not_allowed' });
  await assert.rejects(runAdmin(writer(AUTHOR), 'POST', ['royalty-payouts', AUTHOR], async () => ({})), { code: 'not_allowed' });
  await assert.rejects(run('accounts', `royalty-contracts/${AUTHOR}`, { ...RATES, ebook: 61 }, 'PUT'), { code: 'invalid' });
});

/* ---- print runs ---- */
const RUN = { bookId: 'attar', format: 'paperback', qty: 100, printer: 'Sagar Offset', unitCost: 62.5, due: day(20) };
const firstRun = async (role = 'operations') => {
  const [found] = (await adminState(as(role))).printRuns;
  assert.ok(found);
  return found;
};

test('a print run goes on the shelves when it arrives, once, and is in the stock history', async () => {
  await setShelf(0);
  await run('operations', 'print-runs', RUN);
  const made = await firstRun();
  assert.deepEqual([made.status, made.qty, made.unitCost], ['ordered', 100, 62.5]);
  assert.equal((await shelf()).onHand, 0);
  await assert.rejects(run('operations', `print-receipts/${made.id}`, { split: { bom: 0 } }), { code: 'invalid' });
  await assert.rejects(run('operations', `print-receipts/${made.id}`, { split: { bom: 200 } }), { code: 'invalid' });
  await assert.rejects(run('operations', `print-receipts/${made.id}`, { split: { moon: 100 } }), { code: 'not_found' });
  /* The printer sent two short. */
  const both = await Promise.allSettled([1, 2].map(() => run('operations', `print-receipts/${made.id}`, { split: { bom: 60, del: 38 } })));
  assert.deepEqual(both.map((b) => b.status).sort(), ['fulfilled', 'rejected']);
  assert.deepEqual([(await shelf()).onHand, (await shelf('attar', 'paperback', 'del')).onHand, (await shelf()).moves], [60, 38, 60]);
  assert.equal((await firstRun()).received, 98);
  assert.equal((await database().select().from(stockMoves).where(eq(stockMoves.reason, 'printed'))).length, 2);
});

test('a print run can be cancelled until it arrives, and a wrong one is refused', async () => {
  await run('operations', 'print-runs', RUN);
  const { id } = await firstRun();
  await run('operations', `print-cancel/${id}`);
  assert.equal((await firstRun()).status, 'cancelled');
  await assert.rejects(run('operations', `print-receipts/${id}`, { split: { bom: 100 } }), { code: 'wrong_step' });
  await assert.rejects(run('operations', 'print-runs', { ...RUN, bookId: 'blue-hour', format: 'hardcover' }), { code: 'not_found' });
  await assert.rejects(run('operations', 'print-runs', { ...RUN, due: day(-1) }), { code: 'invalid' });
  await assert.rejects(run('accounts', 'print-runs', RUN), { code: 'not_allowed' });
});

/* ---- trade ---- */
const TRADE = { shop: 'Champaca', email: 'orders@champaca.example', address: '7 Edward Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560052', gstin: '', discount: 35, lines: [{ bookId: 'attar', format: 'paperback', qty: 25 }] };
const firstTrade = async () => {
  const [found] = (await adminState(as('operations'))).trade;
  assert.ok(found);
  return found;
};
const step = (id: string, to: string, extra: Record<string, unknown> = {}, role = 'operations') => run(role, `trade-steps/${id}`, { to, ...extra });

test('a trade order keeps its price, takes stock when it is sent, and gets an invoice', async () => {
  await setShelf(10);
  await run('operations', 'trade-orders', TRADE);
  const made = await firstTrade();
  /* 25 x 449 = 11225, less 35% = 7296.25 */
  assert.deepEqual([made.status, made.total, made.lines[0]?.unit], ['enquiry', 7296.25, 449]);
  await assert.rejects(step(made.id, 'dispatched'), { code: 'wrong_step' });
  await step(made.id, 'quoted');
  await step(made.id, 'confirmed');
  await step(made.id, 'dispatched');
  const left = await Promise.all(['bom', 'del', 'blr', 'ccu'].map(async (w) => (await shelf('attar', 'paperback', w)).onHand));
  assert.equal(left.reduce((a, b) => a + b, 0), 15);
  const [bill] = await database().select().from(invoices).where(eq(invoices.tradeId, made.id));
  assert.deepEqual([bill?.body.totalPaise, bill?.body.buyer.name, bill?.body.intraState, bill?.body.lines[0]?.discountPaise], [729625, 'Champaca', false, 392875]);
  await assert.rejects(step(made.id, 'paid', { reference: 'UTR5566778' }), { code: 'not_allowed' });
  await assert.rejects(step(made.id, 'paid', {}, 'accounts'), { code: 'invalid' });
  await step(made.id, 'paid', { reference: 'UTR5566778' }, 'accounts');
  assert.equal((await firstTrade()).status, 'paid');
  const report = await salesReport(as('accounts'), { from: day(), to: day(), by: 'warehouse' });
  assert.deepEqual(report.rows.map((r) => [r.key, r.copies, r.revenue]), [['trade', 25, 7296.25]]);
});

test('a trade order is not sent without the copies, nor from copies set aside for readers', async () => {
  await setShelf(0);
  await setShelf(25, 'bom');
  await placeOrder(await guest(), basket());
  await run('operations', 'trade-orders', TRADE);
  const { id } = await firstTrade();
  await step(id, 'quoted');
  await step(id, 'confirmed');
  await assert.rejects(step(id, 'dispatched'), { code: 'not_enough' });
  assert.equal((await firstTrade()).status, 'confirmed');
  await run('operations', `trade-cancel/${id}`);
  await assert.rejects(run('operations', `trade-cancel/${id}`), { code: 'wrong_step' });
});

test('a trade order that makes no sense is refused', async () => {
  const wrong = (extra: Record<string, unknown>) => assert.rejects(run('operations', 'trade-orders', { ...TRADE, ...extra }), (error: { code?: string }) => ['invalid', 'not_found'].includes(error.code ?? ''));
  await wrong({ lines: [{ bookId: 'attar', format: 'paperback', qty: 9 }] });
  await wrong({ discount: 56 });
  await wrong({ gstin: '123' });
  await wrong({ lines: [{ bookId: 'blue-hour', format: 'hardcover', qty: 20 }] });
  await assert.rejects(run('catalogue', 'trade-orders', TRADE), { code: 'not_allowed' });
});

test('an author earns on trade copies once the shop has paid', async () => {
  await run('accounts', `royalty-contracts/${AUTHOR}`, RATES, 'PUT');
  await run('operations', 'trade-orders', TRADE);
  const { id } = await firstTrade();
  for (const to of ['quoted', 'confirmed', 'dispatched']) await step(id, to);
  assert.equal((await accountOf()).statement.earned, 0);
  await step(id, 'paid', { reference: 'UTR5566778' }, 'accounts');
  assert.equal((await accountOf()).statement.earned, 547); /* 7296.25 at 7.5% = 547.22 */
});

/* ---- manuscripts ---- */
const SCRIPT = { name: 'Sunita Rao', email: 'sunita@example.com', title: 'The Weighbridge', genre: 'Fiction', words: '78000', synopsis: 'A clerk notices the same truck crossing twice a night for a year.' };
const DOCX = writeZip([['[Content_Types].xml', Buffer.from('<Types/>')], ['word/document.xml', Buffer.from('<w:document/>')]]);
const PDF = Buffer.from('%PDF-1.4\nbody\nstartxref\n9\n%%EOF\n');

test('a manuscript is kept with its file, and only the right staff can open it', async () => {
  const { id } = await receiveManuscript(SCRIPT, DOCX, 'here');
  const [seen] = (await adminState(as('catalogue'))).submissions;
  assert.deepEqual([seen?.id, seen?.title, seen?.words, seen?.status], [id, 'The Weighbridge', 78000, 'new']);
  assert.ok(!JSON.stringify(seen).includes('.docx'), 'the place it is kept is not shown');
  assert.deepEqual((await adminState(as('accounts'))).submissions, []);
  const file = await openManuscript(as('catalogue'), id);
  assert.ok(file.bytes.equals(DOCX));
  assert.equal(file.filename, 'The Weighbridge.docx');
  await assert.rejects(openManuscript(as('accounts'), id), { code: 'not_allowed' });
  await assert.rejects(openManuscript(as('catalogue'), 'M-999'), { code: 'not_found' });
  assert.equal((await mailTo(SCRIPT.email)).filter((m) => m.subject.includes('The Weighbridge')).length, 1);
});

test('a manuscript form with mistakes, or a file of another kind, is refused and nothing is kept', async () => {
  const fields = async (input: Record<string, string>, file: Buffer) => receiveManuscript({ ...SCRIPT, ...input }, file, 'here').then(() => [], (error: { fields?: object }) => Object.keys(error.fields ?? {}));
  assert.deepEqual(await fields({ name: '', email: 'no', words: 'many', synopsis: 'Short' }, PDF), ['name', 'email', 'words', 'synopsis']);
  assert.deepEqual(await fields({}, Buffer.from('MZ this is a program')), ['file']);
  assert.deepEqual(await fields({}, writeZip([['evil.exe', Buffer.from('x')]])), ['file']);
  assert.equal((await database().select().from(submissions)).length, 0);
});

test('the writer is told the decision, which can be made once', async () => {
  const { id } = await receiveManuscript(SCRIPT, PDF, 'here');
  await assert.rejects(run('catalogue', `submissions/${id}`, { status: 'declined', note: '' }), { code: 'invalid' });
  await run('catalogue', `submissions/${id}`, { status: 'reading', note: '' });
  const before = (await mailTo(SCRIPT.email)).length;
  await run('catalogue', `submissions/${id}`, { status: 'declined', note: 'Not a fit for our list this year.' });
  const mails = await mailTo(SCRIPT.email);
  assert.equal(mails.length, before + 1);
  assert.ok(mails.some((m) => m.text.includes('Not a fit for our list this year.')));
  await assert.rejects(run('catalogue', `submissions/${id}`, { status: 'offer', note: 'Yes' }), { code: 'wrong_step' });
  assert.equal((await database().select().from(activity).where(and(eq(activity.subject, 'The Weighbridge')))).length, 2);
});

/* ---- visits ---- */
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const seen = (extra: Record<string, unknown> = {}) => ({ visitor: 'abcd1234', visit: 'v1234567', path: '/book/attar', source: 'google.com', touch: true, timezone: 'Asia/Kolkata', ...extra });

test('visits are counted without anything that names the visitor', async () => {
  assert.equal(await recordView(seen(), { agent: PHONE, country: null }), true);
  await recordView(seen({ path: '/order/IF-10500?x=1' }), { agent: PHONE, country: null });
  await recordView(seen({ visitor: 'zzzz9999', visit: 'v7654321', path: '/', source: 'Direct' }), { agent: PHONE, country: 'AE' });
  assert.equal(await recordView(seen(), { agent: 'Googlebot/2.1', country: null }), false);
  assert.equal(await recordView(seen({ visitor: "x' or 1=1" }), { agent: PHONE, country: null }), false);
  const paths = (await database().select().from(pageViews)).map((v) => v.path).sort();
  assert.deepEqual(paths, ['/', '/book/attar', '/order/[id]']);
  const { summary, online } = await visitReport(as('owner'), { from: day(), to: day(), group: null });
  assert.deepEqual([summary.visitors, summary.views, summary.perVisitor, summary.bounceRate, online], [2, 3, 1.5, 50, 2]);
  assert.deepEqual(summary.countries, [{ name: 'India', visitors: 1, views: 2 }, { name: 'United Arab Emirates', visitors: 1, views: 1 }]);
  assert.deepEqual([summary.devices[0]?.name, summary.browsers[0]?.name, summary.group], ['Mobile', 'Safari', 'hour']);
  assert.equal(summary.series.reduce((n, p) => n + p.views, 0), 3);
});

test('a longer range fills the empty days and compares with the days before', async () => {
  await recordView(seen(), { agent: PHONE, country: null });
  await recordView(seen({ visit: 'v2222222' }), { agent: PHONE, country: null });
  await database().execute(sql`update page_views set created_at = now() - interval '7 days' where id = (select min(id) from page_views)`);
  const { summary } = await visitReport(as('owner'), { from: day(-6), to: day(), group: 'day' });
  assert.deepEqual([summary.series.length, summary.series.map((p) => p.views).join(''), summary.views, summary.change.views], [7, '0000001', 1, 0]);
  await assert.rejects(visitReport(as('owner'), { from: 'yesterday', to: day(), group: 'day' }), { code: 'invalid' });
  await assert.rejects(visitReport(as('operations'), { from: day(), to: day(), group: null }), { code: 'not_allowed' });
});
