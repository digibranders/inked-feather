/* After the sale: e-books, reviews, messages, the newsletter, blocked customers, searches and "tell me when it is back". */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { BOOK, BUYER, basket, email, forgetCustomers, freshShop, guest, mailTo, setShelf, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { customerRecords, files, messages, newsletter, notices, roles, searchTerms, staff, stockAlerts } from '../db/schema.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import { adminState, shopState, type AdminState } from '../lib/server/catalogue-state.ts';
import type { Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { confirmNewsletter, joinNewsletter, sendContact, sendFeedback } from '../lib/server/customer-messages.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import { stampEbook } from '../lib/server/ebook-stamp.ts';
import { keepUpload } from '../lib/server/files.ts';
import { ebookLink, listLibrary, openEbook } from '../lib/server/library.ts';
import { cancelByShop, cancelOrder, getOrder, moveOrder } from '../lib/server/orders.ts';
import { testCharge, verifyPayment } from '../lib/server/payments.ts';
import { askWhenBack, queueStockAlerts, recordSearch } from '../lib/server/reader-signals.ts';
import { createReview, reviewGate, reviewsOf } from '../lib/server/reviews.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';
import { readZip, writeZip } from '../lib/server/zip.ts';

process.env.FILES_FOLDER = mkdtempSync(join(tmpdir(), 'inked-files-'));

const people = new Map<string, StaffMember>();
const as = (role: string): StaffMember => {
  const person = people.get(role);
  assert.ok(person, `there is a sample ${role}`);
  return person;
};
const run = (role: string, path: string, body: unknown = {}, method = 'POST'): Promise<void> => runAdmin(as(role), method, path.split('/'), async () => body);
const state = (role = 'owner'): Promise<AdminState> => adminState(as(role));

const EPUB = writeZip([
  ['mimetype', Buffer.from('application/epub+zip')],
  ['META-INF/container.xml', Buffer.from('<container><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')],
  ['OEBPS/book.opf', Buffer.from('<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>')],
  ['OEBPS/a.xhtml', Buffer.from(`<html><body>${'A long page. '.repeat(200)}</body></html>`)],
]);
const PDF = Buffer.from('%PDF-1.4\nbody\nstartxref\n9\n%%EOF\n');

async function giveEbook(bytes: Buffer = EPUB): Promise<void> {
  await database().delete(files).where(eq(files.bookId, BOOK));
  const { id } = await keepUpload('ebook', 'attar-final.epub', bytes);
  await database().update(files).set({ bookId: BOOK, linked: true }).where(eq(files.id, id));
}

before(async () => {
  await freshShop();
  const powers = new Map((await database().select().from(roles)).map((r) => [r.key, r.permissions]));
  for (const p of await database().select().from(staff)) people.set(p.role, { id: p.id, name: p.name, email: p.email, role: p.role, roleLabel: p.role, permissions: powers.get(p.role) ?? [], authorId: p.authorId });
});
after(closeDatabase);
beforeEach(async () => {
  await forgetCustomers();
  await database().delete(files).where(eq(files.bookId, BOOK));
});

const EBOOK = { lines: [{ bookId: BOOK, format: 'ebook', qty: 1 }], address: undefined };
async function paid(visitor: Visitor, extra: Record<string, unknown> = {}): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI', ...extra }));
  await verifyPayment(visitor, { orderId, ...(await testCharge(visitor, { orderId, outcome: 'success' })) });
  return orderId;
}
async function deliver(id: string): Promise<void> {
  await moveOrder(id, 'packed');
  await moveOrder(id, 'shipped', { courier: 'Delhivery', tracking: 'DL123456789' });
  await moveOrder(id, 'delivered');
}
const buyer = async (): Promise<Visitor> => (await signIn(email(BUYER.email))).visitor;
const keyOf = (url: string): { book: string; key: string } => {
  const query = new URL(url, 'http://shop.test').searchParams;
  return { book: query.get('book') ?? '', key: query.get('key') ?? '' };
};

/* ---- e-books ---- */
test('a buyer can download their e-book, with their name inside, and nobody else can', async () => {
  await giveEbook();
  await paid(await guest(), EBOOK);
  const visitor = await buyer();
  assert.partialDeepStrictEqual(await listLibrary(visitor), [{ bookId: BOOK, formats: ['EPUB'], ready: true }]);
  const link = await ebookLink(visitor, { bookId: BOOK });
  const file = await openEbook(visitor, keyOf(link.url));
  assert.match(file.filename, /\.epub$/);
  const inside = readZip(file.bytes);
  assert.equal(inside[0]?.name, 'mimetype');
  assert.match(inside.find((e) => e.name.endsWith('buyer.xhtml'))?.read().toString() ?? '', /Asha Rao/);

  const stranger = (await signIn(email('other@example.com'))).visitor;
  assert.deepEqual(await listLibrary(stranger), []);
  await assert.rejects(ebookLink(stranger, { bookId: BOOK }), { status: 403 });
  await assert.rejects(openEbook(stranger, keyOf(link.url)), { status: 403 });
  await assert.rejects(openEbook(await guest(), keyOf(link.url)), { status: 401 });
});

test('a download link stops working after a few minutes, and cannot be made up or moved to another book', async () => {
  await giveEbook();
  await paid(await guest(), EBOOK);
  const visitor = await buyer();
  const { book, key } = keyOf((await ebookLink(visitor, { bookId: BOOK })).url);
  await assert.rejects(openEbook(visitor, { book, key }, new Date(Date.now() + 11 * 60_000)), { code: 'link_expired' });
  const [until = '', hash = ''] = key.split('.');
  await assert.rejects(openEbook(visitor, { book, key: `${Number(until) + 9_000_000}.${hash}` }), { code: 'link_expired' });
  await assert.rejects(openEbook(visitor, { book: 'tide-table', key }), { code: 'not_owned' });
  await paid(visitor, { ...EBOOK, lines: [{ bookId: 'tide-table', format: 'ebook', qty: 1 }] });
  await assert.rejects(openEbook(visitor, { book: 'tide-table', key }), { code: 'link_expired' });
});

test('an unpaid or cancelled e-book is not in the library', async () => {
  await giveEbook();
  const visitor = await buyer();
  await placeOrder(visitor, basket({ paymentMethod: 'UPI', ...EBOOK }));
  assert.deepEqual(await listLibrary(visitor), []);
  const id = await paid(visitor, EBOOK);
  const { url } = await ebookLink(visitor, { bookId: BOOK });
  await cancelByShop(id, 'Sold by mistake');
  assert.deepEqual(await listLibrary(visitor), []);
  await assert.rejects(openEbook(visitor, keyOf(url)), { status: 403 });
});

test('an e-book cannot be downloaded and then cancelled for a refund', async () => {
  await giveEbook();
  const visitor = await buyer();
  const id = await paid(visitor, EBOOK);
  assert.equal((await getOrder(visitor, id)).can.cancel, true);
  await openEbook(visitor, keyOf((await ebookLink(visitor, { bookId: BOOK })).url));
  assert.equal((await getOrder(visitor, id)).can.cancel, false);
  await assert.rejects(cancelOrder(visitor, id, { reason: 'mistake' }), { code: 'downloaded' });
});

test('an e-book whose file has gone says so to someone who bought it', async () => {
  await giveEbook();
  const visitor = await buyer();
  await paid(visitor, EBOOK);
  await database().delete(files).where(eq(files.bookId, BOOK));
  assert.partialDeepStrictEqual(await listLibrary(visitor), [{ bookId: BOOK, ready: false }]);
  await assert.rejects(ebookLink(visitor, { bookId: BOOK }), { code: 'not_ready' });
});

test('the order email says where the e-book is', async () => {
  await giveEbook();
  await paid(await guest(), { ...EBOOK, contact: { ...BUYER, email: 'where@example.com' } });
  await sendWaitingNotices();
  assert.match((await mailTo('where@example.com'))[0]?.text ?? '', /\/library/);
});

test('the name in the file is safe whatever was typed, and a file that cannot be marked is still handed over', () => {
  const page = readZip(stampEbook(EPUB, 'application/epub+zip', { name: '<b>&"Asha\u0000', orderId: 'IF-1' })).find((e) => e.name.endsWith('buyer.xhtml'));
  assert.match(page?.read().toString() ?? '', /&lt;b&gt;&amp;&quot;Asha/);
  const marked = stampEbook(PDF, 'application/pdf', { name: 'Asha\n%%EOF Rao', orderId: 'IF-1' }).toString();
  assert.ok(marked.startsWith(PDF.toString()) && marked.endsWith('%%EOF\n') && marked.includes('IF-1'));
  assert.equal(marked.split('\n').filter((l) => l === '%%EOF').length, 2);
  assert.match(marked, /\nstartxref\n9\n%%EOF\n$/, 'a PDF must end by saying where its contents list is');
  const odd = Buffer.from('%PDF-1.4 no ending');
  assert.deepEqual(stampEbook(odd, 'application/pdf', { name: 'Asha', orderId: 'IF-1' }), odd);
  const broken = Buffer.from('not a zip at all');
  assert.deepEqual(stampEbook(broken, 'application/epub+zip', { name: 'Asha', orderId: 'IF-1' }), broken);
});

/* ---- reviews ---- */
const REVIEW = { bookId: BOOK, rating: 4, title: 'Quietly good', text: 'I read it in one evening.' };

test('only someone who received the book may review it, once', async () => {
  assert.equal((await reviewGate(await guest(), BOOK)).state, 'signed_out');
  const visitor = await buyer();
  assert.equal((await reviewGate(visitor, BOOK)).state, 'not_purchased');
  await assert.rejects(createReview(visitor, REVIEW), { code: 'not_eligible' });
  const id = await paid(visitor);
  assert.equal((await reviewGate(visitor, BOOK)).state, 'awaiting_delivery');
  await deliver(id);
  assert.equal((await reviewGate(visitor, BOOK)).state, 'eligible');
  await assert.rejects(createReview(visitor, { ...REVIEW, rating: 6, text: 'x' }), (e: { fields: object }) => { assert.deepEqual(Object.keys(e.fields).sort(), ['rating', 'text']); return true; });
  await createReview(visitor, REVIEW);
  assert.equal((await reviewGate(visitor, BOOK)).state, 'already_reviewed');
  await assert.rejects(createReview(visitor, REVIEW), { code: 'not_eligible' });
});

test('a review shows in the shop once approved, and goes when hidden', async () => {
  const visitor = await buyer();
  await deliver(await paid(visitor));
  await createReview(visitor, REVIEW);
  assert.deepEqual((await reviewsOf(BOOK)).reviews, []);
  const [waiting] = (await state('catalogue')).reviews;
  assert.partialDeepStrictEqual(waiting, { bookId: BOOK, state: 'pending', reviewer: 'Asha R.', rating: 4 });
  assert.deepEqual((await state('operations')).reviews, [], 'only staff who moderate reviews are sent them');
  await assert.rejects(run('operations', `reviews/${waiting?.id}`, { state: 'approved' }), { status: 403 });
  await run('catalogue', `reviews/${waiting?.id}`, { state: 'approved' });
  const shown = await reviewsOf(BOOK);
  assert.partialDeepStrictEqual(shown, { ratings: [0, 0, 0, 1, 0], reviews: [{ title: REVIEW.title, reviewer: 'Asha R.', verified: true }] });
  assert.ok(!JSON.stringify(shown).includes(BUYER.email));
  assert.deepEqual((await shopState()).books.find((b) => b.id === BOOK)?.ratings, [0, 0, 0, 1, 0]);
  await run('catalogue', `reviews/${waiting?.id}`, { state: 'hidden' });
  assert.deepEqual((await reviewsOf(BOOK)).ratings, [0, 0, 0, 0, 0]);
});

/* ---- messages ---- */
test('staff answer a message by email, once', async () => {
  await sendContact({ name: 'Meera', email: 'meera@example.com', topic: 'Order or delivery', text: 'Where is my parcel?' }, 'here');
  const [message] = (await state('operations')).messages;
  assert.partialDeepStrictEqual(message, { kind: 'contact', status: 'new', name: 'Meera' });
  assert.deepEqual((await state('catalogue')).messages, []);
  await run('operations', `message-replies/${message?.id}`, { reply: 'It arrives tomorrow.' });
  const [mail] = await mailTo('meera@example.com');
  assert.match(mail?.text ?? '', /It arrives tomorrow\.[\s\S]*Where is my parcel\?/);
  assert.partialDeepStrictEqual((await state('operations')).messages[0], { status: 'answered', reply: 'It arrives tomorrow.' });
  await assert.rejects(run('operations', `message-replies/${message?.id}`, { reply: 'Again' }), { status: 409 });
});

test('a message can be closed without a reply, and feedback without an email cannot be answered', async () => {
  await sendFeedback({ rating: 2, topic: 'Delivery', text: 'Slow' }, 'here');
  const [message] = (await state('operations')).messages;
  assert.partialDeepStrictEqual(message, { kind: 'feedback', rating: 2, status: 'new' });
  await assert.rejects(run('operations', `message-replies/${message?.id}`, { reply: 'Sorry' }), { status: 409 });
  await run('operations', `message-close/${message?.id}`);
  assert.equal((await state('operations')).messages[0]?.status, 'closed');
  assert.equal((await database().select().from(messages)).length, 1);
});

/* ---- newsletter ---- */
test('an email joins the newsletter only after its owner opens the link', async () => {
  await database().delete(newsletter);
  await joinNewsletter({ email: 'News@Example.com' }, 'here');
  assert.deepEqual((await state('operations')).newsletter.map((n) => [n.email, n.confirmed]), [['news@example.com', false]]);
  const key = new URL((await mailTo('news@example.com'))[0]?.text.match(/http\S+/)?.[0] ?? '').searchParams.get('key') ?? '';
  assert.ok(key && !decodeURIComponent(key).includes('news@'), 'the address is not readable in the link');
  assert.equal(await confirmNewsletter('made-up'), false);
  assert.equal(await confirmNewsletter(key), true);
  assert.equal((await state('operations')).newsletter[0]?.confirmed, true);
  await run('operations', 'newsletter-leave', { email: 'news@example.com' });
  assert.deepEqual((await state('operations')).newsletter, []);
  assert.equal(await confirmNewsletter(key), false, 'an old link does not bring back someone who left');
});

/* ---- customers ---- */
test('a blocked customer cannot order again, signed in or not, until allowed', async () => {
  await database().delete(customerRecords);
  const id = (await placeOrder(await guest(), basket())).orderId;
  await run('operations', `customer-notes/${id}`, { note: 'Calls before noon' });
  await assert.rejects(run('operations', `customer-blocks/${id}`, { reason: '' }), { status: 422 });
  await assert.rejects(run('catalogue', `customer-blocks/${id}`, { reason: 'Refused parcels' }), { status: 403 });
  await run('operations', `customer-blocks/${id}`, { reason: 'Refused three parcels' });
  const [record] = (await state('accounts')).customers;
  assert.partialDeepStrictEqual(record, { phone: BUYER.phone, email: BUYER.email, note: 'Calls before noon', blocked: 'Refused three parcels' });
  assert.deepEqual((await state('catalogue')).customers, []);
  const same = basket({ contact: { ...BUYER, phone: '9000000001' } });
  await assert.rejects(placeOrder(await guest(), same), { code: 'blocked' });
  const another = basket({ contact: { name: 'Someone Else', email: 'new@example.com', phone: '9000000002' } });
  await assert.rejects(placeOrder(await buyer(), another), { code: 'blocked' }, 'a new contact does not help the same account');
  await run('operations', `customer-allow/${record?.id}`);
  await placeOrder(await guest(), same);
  assert.equal((await state()).customers[0]?.note, 'Calls before noon', 'the note stays');
});

/* ---- searches ---- */
test('searches are counted for everyone together, without anything private', async () => {
  await database().delete(searchTerms);
  await recordSearch({ term: '  Tagore ', found: 0 });
  await recordSearch({ term: 'tagore', found: 2 });
  await recordSearch({ term: 'asha@example.com', found: 0 });
  await recordSearch({ term: '98765 43210', found: 0 });
  await recordSearch({ term: '', found: 0 });
  await recordSearch('nonsense');
  assert.deepEqual((await state('catalogue')).searches.map(({ term, count, found }) => ({ term, count, found })), [{ term: 'tagore', count: 2, found: 2 }]);
});

/* ---- back in stock ---- */
test('someone waiting for a sold-out book is told once when it is back', async () => {
  await setShelf(0);
  const ask = { bookId: BOOK, format: 'paperback', email: 'Wait@Example.com' };
  await askWhenBack(ask, 'here');
  await database().execute(sql`delete from sign_in_codes`);
  await askWhenBack(ask, 'here');
  assert.equal((await database().select().from(stockAlerts)).length, 1);
  assert.deepEqual((await state('catalogue')).wanted, [{ bookId: BOOK, format: 'paperback', people: 1 }]);
  assert.equal(await queueStockAlerts(), 0);
  await setShelf(3, 'bom');
  await Promise.all([queueStockAlerts(), queueStockAlerts()]);
  await sendWaitingNotices();
  const mail = await mailTo('wait@example.com');
  assert.equal(mail.length, 1);
  assert.match(mail[0]?.text ?? '', new RegExp(`/book/${BOOK}`));
  assert.equal(await queueStockAlerts(), 0);
  assert.equal((await database().select().from(notices).where(eq(notices.template, 'back_in_stock')))[0]?.status, 'sent');
});

test('there is nothing to wait for when a book can be bought or is only an e-book', async () => {
  await setShelf(3);
  await assert.rejects(askWhenBack({ bookId: BOOK, format: 'paperback', email: 'a@example.com' }, 'here'), { code: 'in_stock' });
  await assert.rejects(askWhenBack({ bookId: BOOK, format: 'ebook', email: 'a@example.com' }, 'here'), { status: 404 });
  await assert.rejects(askWhenBack({ bookId: BOOK, format: 'paperback', email: 'nope' }, 'here'), { status: 422 });
});
