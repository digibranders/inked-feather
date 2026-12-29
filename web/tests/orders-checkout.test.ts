import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { BOOK, BUYER, HOME, basket, email, forgetCustomers, freshShop, guest, mailTo, setShelf, shelf, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { books, offers, orders, users } from '../db/schema.ts';
import { NOBODY } from '../lib/server/customer-auth.ts';
import { deliveryFor, placeOrder } from '../lib/server/customer-checkout.ts';
import { quote } from '../lib/server/customer-pricing.ts';
import { cancelOrder, listOrders, releaseExpired } from '../lib/server/orders.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';

const lines = (qty = 1, format = 'paperback', bookId = BOOK): unknown[] => [{ bookId, format, qty }];
const addOffer = (row: Partial<typeof offers.$inferInsert> & { code: string }): Promise<unknown> => database().insert(offers).values({ kind: 'percent', percent: 10, usesPerCustomer: 9, ...row });

before(freshShop);
after(closeDatabase);
beforeEach(async () => {
  await forgetCustomers();
  await database().delete(offers).where(sql`code <> 'FIRSTPAGE10'`);
  await database().update(books).set({ state: 'live' });
});

/* ---- price ---- */
test('the server works out the price, delivery and discount', async () => {
  assert.partialDeepStrictEqual(await quote({ lines: lines() }, NOBODY), { subtotal: 449, shipping: 49, discount: 0, total: 498 });
  assert.partialDeepStrictEqual(await quote({ lines: lines(2) }, NOBODY), { subtotal: 898, shipping: 0, total: 898 });
  assert.partialDeepStrictEqual(await quote({ lines: lines(2), coupon: ' firstpage10 ' }, NOBODY), { discount: 90, total: 808, coupon: { code: 'FIRSTPAGE10', status: 'applied', message: '' } });
  assert.partialDeepStrictEqual(await quote({ lines: lines(1, 'ebook') }, NOBODY), { shipping: 0, total: 229, promisedBy: null });
});

test('the same book twice in a cart counts as one line', async () => {
  const priced = await quote({ lines: [...lines(1), ...lines(2)] }, NOBODY);
  assert.deepEqual(priced.lines.map((l) => l.qty), [3]);
});

test('each kind of offer, and why one does not apply', async () => {
  await Promise.all([
    addOffer({ code: 'FLAT100', kind: 'amount', percent: null, amountPaise: 10_000, minOrderPaise: 100_000 }),
    addOffer({ code: 'SHIPFREE', kind: 'delivery', percent: null }),
    addOffer({ code: 'KIDS', genre: 'Children' }),
    addOffer({ code: 'ENDED', endsAt: new Date('2020-01-01') }),
    addOffer({ code: 'LATER', startsAt: new Date(Date.now() + 86_400_000) }),
    addOffer({ code: 'OFF', active: false }),
  ]);
  const with_ = async (coupon: string, qty = 1): Promise<string> => { const q = await quote({ lines: lines(qty), coupon }, NOBODY); return q.coupon.message || `${q.discount}/${q.shipping}`; };
  assert.equal(await with_('FLAT100', 3), '100/0');
  assert.equal(await with_('FLAT100'), 'Add ₹551 more to use FLAT100.');
  assert.equal(await with_('SHIPFREE'), '0/0');
  assert.equal(await with_('KIDS'), 'KIDS is for Children books only.');
  assert.equal(await with_('ENDED'), 'ENDED has ended.');
  for (const code of ['LATER', 'OFF', 'NOPE']) assert.equal(await with_(code), 'That discount code is not valid.');
});

test('a book that is no longer sold cannot be priced', async () => {
  await database().update(books).set({ state: 'draft' }).where(eq(books.id, BOOK));
  await assert.rejects(quote({ lines: lines() }, NOBODY), { code: 'book_gone' });
  await assert.rejects(quote({ lines: [] }, NOBODY), { code: 'empty_cart' });
});

test('delivery comes from the nearest warehouse, or takes longer from another', async () => {
  assert.partialDeepStrictEqual(await deliveryFor({ pincode: '400050', bookId: BOOK, format: 'paperback', qty: 1 }), { serviceable: true, warehouseId: 'bom', days: 3, city: 'Mumbai' });
  await setShelf(0, 'bom');
  assert.partialDeepStrictEqual(await deliveryFor({ pincode: '400050', bookId: BOOK, format: 'paperback', qty: 1 }), { serviceable: true, warehouseId: 'del', days: 6 });
  await assert.rejects(deliveryFor({ pincode: '999999', bookId: BOOK, format: 'paperback', qty: 1 }), { code: 'bad_pincode' });
});

/* ---- placing an order ---- */
test('cash on delivery confirms at once, sets copies aside and sends one email', async () => {
  const visitor = await guest();
  const start = await shelf();
  const placed = await placeOrder(visitor, basket());
  assert.match(placed.orderId, /^IF-\d+$/);
  assert.partialDeepStrictEqual(placed, { status: 'confirmed', total: 898, payment: null });
  assert.deepEqual(await shelf(), { onHand: start.onHand, reserved: 2, moves: start.moves - 2 });
  await sendWaitingNotices();
  const mails = (await mailTo(BUYER.email)).filter((m) => m.subject.includes(placed.orderId));
  assert.equal(mails.length, 1);
  assert.match(mails[0]?.text ?? '', /\/api\/orders\/open\?order=IF-\d+&key=/);
});

test('totals sent by the browser are ignored, except to notice that a price changed', async () => {
  const visitor = await guest();
  const placed = await placeOrder(visitor, basket({ total: 1, subtotal: 1, discount: 800 }));
  assert.equal(placed.total, 898);
  await assert.rejects(placeOrder(visitor, basket({ shownTotal: 500 })), { code: 'price_changed' });
});

test('every wrong detail is named, and nothing is ordered', async () => {
  const visitor = await guest();
  await assert.rejects(placeOrder(visitor, basket({ contact: {}, address: { ...HOME, pincode: '999999' }, paymentMethod: 'Cheque' })), (e: { code: string; fields: Record<string, string> }) => {
    assert.deepEqual(Object.keys(e.fields).sort(), ['email', 'name', 'payment', 'phone', 'pincode']);
    return e.code === 'invalid';
  });
  await assert.rejects(placeOrder(visitor, basket({ lines: lines(1, 'ebook') })), { code: 'invalid' }, 'an e-book cannot be paid for in cash');
  assert.equal((await database().select().from(orders)).length, 0);
});

test('a double tap makes one order', async () => {
  const visitor = await guest();
  const order = basket();
  const placed = await Promise.all([1, 2, 3, 4].map(() => placeOrder(visitor, order)));
  assert.equal(new Set(placed.map((p) => p.orderId)).size, 1);
  assert.equal((await shelf()).reserved, 2);
});

test('one visitor cannot reach another order by reusing its key', async () => {
  const order = basket();
  const [a, b] = [await placeOrder(await guest(), order), await placeOrder(await guest(), order)];
  assert.notEqual(a.orderId, b.orderId);
});

test('the last copy is sold once, however many people want it', async () => {
  await setShelf(0);
  await setShelf(1, 'blr');
  const visitors = await Promise.all(Array.from({ length: 6 }, guest));
  const tried = await Promise.allSettled(visitors.map((v, i) => placeOrder(v, basket({ lines: lines(1), contact: { ...BUYER, email: `r${i}@example.com`, phone: `987654321${i}` } }))));
  assert.equal(tried.filter((t) => t.status === 'fulfilled').length, 1);
  assert.ok(tried.every((t) => t.status === 'fulfilled' || (t.reason as { code: string }).code === 'out_of_stock'));
  assert.partialDeepStrictEqual(await shelf(BOOK, 'paperback', 'blr'), { onHand: 1, reserved: 1 });
});

test('people buying the same two books in a different order do not block each other', async () => {
  const pair = [...lines(1, 'paperback'), ...lines(1, 'hardcover')];
  const visitors = await Promise.all(Array.from({ length: 8 }, guest));
  const tried = await Promise.allSettled(visitors.map((v, i) => placeOrder(v, basket({ lines: i % 2 ? pair : [...pair].reverse(), contact: { ...BUYER, email: `r${i}@example.com`, phone: `987654321${i}` } }))));
  assert.deepEqual(tried.filter((t) => t.status === 'rejected'), []);
});

/* ---- offers with limits ---- */
test('a first-order offer works once for a person, by account, email or mobile', async () => {
  const first = await placeOrder(await guest(), basket({ coupon: 'FIRSTPAGE10' }));
  assert.equal(first.total, 808);
  await assert.rejects(placeOrder(await guest(), basket({ coupon: 'FIRSTPAGE10', contact: { ...BUYER, phone: '9000000001' } })), { code: 'offer_refused' });
  await assert.rejects(placeOrder(await guest(), basket({ coupon: 'FIRSTPAGE10', contact: { ...BUYER, email: 'new@example.com' } })), { code: 'offer_refused' });
  const { visitor } = await signIn(email(BUYER.email));
  assert.equal((await quote({ lines: lines(), coupon: 'FIRSTPAGE10' }, visitor)).coupon.status, 'invalid');
});

test('a first-order offer cannot be used twice by ordering at the same moment', async () => {
  const [a, b] = [await guest(), await guest()];
  const tried = await Promise.allSettled([a, b].map((v) => placeOrder(v, basket({ coupon: 'FIRSTPAGE10' }))));
  assert.deepEqual(tried.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
});

test('a cancelled order gives the offer back', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket({ coupon: 'FIRSTPAGE10' }));
  await cancelOrder(visitor, orderId, { reason: 'mistake' });
  assert.equal((await placeOrder(visitor, basket({ coupon: 'FIRSTPAGE10' }))).total, 808);
});

test('limits for each customer and in total are kept', async () => {
  await addOffer({ code: 'TWICE', usesPerCustomer: 2 });
  await addOffer({ code: 'ONLYONE', usesTotal: 1 });
  const visitor = await guest();
  for (let i = 0; i < 2; i += 1) await placeOrder(visitor, basket({ coupon: 'TWICE' }));
  await assert.rejects(placeOrder(visitor, basket({ coupon: 'TWICE' })), { code: 'offer_refused' });
  await placeOrder(visitor, basket({ coupon: 'ONLYONE' }));
  await assert.rejects(placeOrder(await guest(), basket({ coupon: 'ONLYONE', contact: { ...BUYER, email: 'z@example.com', phone: '9000000002' } })), { code: 'offer_refused' });
});

/* ---- unpaid orders ---- */
test('an unpaid order lets its copies go after half an hour', async () => {
  const visitor = await guest();
  const start = await shelf();
  const { orderId } = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  assert.equal((await shelf()).reserved, 2);
  assert.equal(await releaseExpired(), 0, 'not before its time');
  await database().update(orders).set({ holdUntil: new Date(Date.now() - 1000) });
  await Promise.all([releaseExpired(), releaseExpired()]);
  assert.deepEqual(await shelf(), { ...start, reserved: 0 });
  assert.partialDeepStrictEqual((await database().select().from(orders).where(eq(orders.id, orderId)))[0], { status: 'cancelled', cancelReason: 'unpaid' });
});

test('copies held by a lapsed order can be bought straight away', async () => {
  await setShelf(0);
  await setShelf(2, 'bom');
  await placeOrder(await guest(), basket({ paymentMethod: 'UPI' }));
  await database().update(orders).set({ holdUntil: new Date(Date.now() - 1000) });
  await placeOrder(await guest(), basket({ contact: { ...BUYER, email: 'new@example.com' } }));
});

test('changing the cart after a failed payment replaces the unpaid order', async () => {
  await setShelf(0);
  await setShelf(2, 'bom');
  const visitor = await guest();
  const first = await placeOrder(visitor, basket({ paymentMethod: 'UPI', coupon: 'FIRSTPAGE10' }));
  const second = await placeOrder(visitor, basket({ paymentMethod: 'COD', coupon: 'FIRSTPAGE10', replaces: first.orderId }));
  assert.notEqual(second.orderId, first.orderId);
  assert.partialDeepStrictEqual(await shelf(), { onHand: 2, reserved: 2 });
  const other = await guest();
  await setShelf(5, 'bom');
  const theirs = await placeOrder(visitor, basket({ paymentMethod: 'UPI' }));
  await placeOrder(other, basket({ contact: { ...BUYER, email: 'x@example.com' }, replaces: theirs.orderId }));
  assert.equal((await database().select().from(orders).where(eq(orders.id, theirs.orderId)))[0]?.status, 'pending_payment', 'nobody can cancel an order that is not theirs this way');
});

/* ---- who may order, and whose order it is ---- */
test('a blocked customer cannot order, signed in or not', async () => {
  const { visitor } = await signIn(email(BUYER.email));
  await database().update(users).set({ blockedAt: new Date() });
  await assert.rejects(placeOrder(visitor, basket()), { code: 'blocked' });
  await assert.rejects(placeOrder(await guest(), basket()), { code: 'blocked' });
});

test('ten orders an hour is the most for one person', async () => {
  const visitor = await guest();
  for (let i = 0; i < 10; i += 1) await placeOrder(visitor, basket({ lines: lines(1) }));
  await assert.rejects(placeOrder(visitor, basket({ lines: lines(1) })), { code: 'too_many' });
});

test('a guest order joins the account only through a proven email or this browser', async () => {
  const { orderId } = await placeOrder(await guest(), basket());
  const stranger = await signIn(email('ben@example.com'));
  assert.deepEqual(await listOrders(stranger.visitor), []);
  const owner = await signIn(email(BUYER.email));
  assert.deepEqual((await listOrders(owner.visitor)).map((o) => o.id), [orderId]);
});
