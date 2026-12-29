/* An edition can be sold on another website instead of through our checkout. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { freshShop, guest, basket, setShelf, staffByRole } from './customer-helpers.ts';
import { closeDatabase } from '../db/client.ts';
import { runAdmin } from '../lib/server/admin-routes.ts';
import { adminState, shopState } from '../lib/server/catalogue-state.ts';
import { quote } from '../lib/server/customer-pricing.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';
import { priceSoldHere } from '../lib/catalogue.ts';

let as: (role: string) => StaffMember;
const BOOK = 'salt-road';
const AMAZON = 'https://www.amazon.in/dp/1';
const FLIPKART = 'https://www.flipkart.com/p/1';

const current = async () => {
  const found = (await adminState(as('owner'))).books.find((b) => b.id === BOOK);
  assert.ok(found);
  return found;
};
const save = async (changes: Record<string, unknown>): Promise<void> => {
  const book = await current();
  await runAdmin(as('owner'), 'PUT', ['books', BOOK], async () => ({ ...book, sales: undefined, ...changes }));
};
const priced = async (format: string) => quote({ lines: basket({ lines: [{ bookId: BOOK, format, qty: 1 }] }).lines }, await guest());

before(async () => {
  await freshShop();
  as = await staffByRole();
  await setShelf(100);
});
after(closeDatabase);

test('a linked edition is kept, shown to the shop and refused at our checkout', async () => {
  await save({ sales: { print: { url: AMAZON, label: '' } } });
  assert.deepEqual((await current()).sales, { print: { url: AMAZON, label: '' } });
  assert.deepEqual((await shopState()).books.find((b) => b.id === BOOK)?.sales, { print: { url: AMAZON, label: '' } });
  await assert.rejects(priced('paperback'), /sold on amazon\.in/i);
  await assert.rejects(priced('hardcover'), /sold on amazon\.in/i);
});

test('a linked e-book is on the shop without a file, and cannot be bought here', async () => {
  await save({ sales: { ebook: { url: FLIPKART, label: 'Flipkart' } } });
  const shown = (await shopState()).books.find((b) => b.id === BOOK);
  assert.ok(shown?.prices.ebook, 'the e-book price is offered');
  await assert.rejects(priced('ebook'), /sold on Flipkart/);
  assert.ok((await priced('paperback')).total > 0, 'the printed book is sold here again');
});

test('only a plain web address is accepted, and choosing our checkout clears the link', async () => {
  for (const url of ['javascript:alert(1)', 'ftp://example.org/x', 'https://name:secret@example.org/', 'amazon.in/dp/1']) {
    await assert.rejects(save({ sales: { print: { url, label: '' } } }), /web address/, url);
  }
  await save({ sales: { print: { url: AMAZON, label: '' } } });
  await save({});
  assert.equal((await current()).sales, undefined);
  assert.ok((await priced('paperback')).total > 0);
});

test('the publisher can say which shop a link goes to', async () => {
  await save({ sales: { print: { url: 'https://bit.ly/abc', label: '', shop: 'flipkart' } } });
  assert.equal((await current()).sales?.print?.shop, 'flipkart');
  await assert.rejects(save({ sales: { print: { url: AMAZON, label: '', shop: 'somewhere' } } }), /shop/);
  await save({});
});

test('search engines are only told a price for what is sold here', () => {
  const book = (sales?: Record<string, unknown>) => ({ prices: { hardcover: 699, paperback: 399, ebook: 199 }, sales }) as Parameters<typeof priceSoldHere>[0];
  assert.equal(priceSoldHere(book()), 199);
  assert.equal(priceSoldHere(book({ ebook: { url: AMAZON } })), 399);
  assert.equal(priceSoldHere(book({ print: { url: AMAZON }, ebook: { url: FLIPKART } })), null);
});
