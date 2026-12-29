import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { BUYER, HOME as DELIVERY, basket, email, forgetCustomers, freshShop, guest, phone, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { books } from '../db/schema.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { getProfile, keepFavourite, listFavourites, mergeFavourites, rememberDetails, removeAddress, saveAddress, updateProfile } from '../lib/server/customer-profile.ts';

const HOME = { line1: '12 Hill Road, Bandra', line2: 'Flat 4', landmark: 'Near the church', city: 'Mumbai', state: 'Maharashtra', pincode: '400050' };
const invalid = (field: string) => (e: { code: string; fields?: Record<string, string> }): boolean => e.code === 'invalid' && Boolean(e.fields?.[field]);

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

test('a profile keeps the verified email and lets the rest be changed', async () => {
  const { visitor } = await signIn(email('asha@example.com'));
  const saved = await updateProfile(visitor.userId ?? '', { name: ' Asha Rao ', email: 'other@example.com', phone: '98765 43210' });
  assert.deepEqual({ name: saved.name, email: saved.email, phone: saved.phone, identity: saved.identity }, { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', identity: 'email' });
});

test('a typed-in contact takes nothing from the person who owns it', async () => {
  const asha = await signIn(email('asha@example.com'));
  await updateProfile(asha.visitor.userId ?? '', { name: 'Asha', phone: '9876543210', email: '' });
  const owner = await signIn(phone('9876543210'));
  assert.notEqual(owner.visitor.userId, asha.visitor.userId);
});

test('a name is needed, and a contact must be a real one', async () => {
  const { visitor } = await signIn(email('asha@example.com'));
  await assert.rejects(updateProfile(visitor.userId ?? '', { name: '' }), invalid('name'));
  await assert.rejects(updateProfile(visitor.userId ?? '', { name: 'Asha', phone: '123' }), invalid('phone'));
});

test('the first address is the default, and choosing another moves it', async () => {
  const id = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  const one = await saveAddress(id, HOME);
  assert.deepEqual(one.addresses.map((a) => a.isDefault), [true]);
  assert.equal(one.addresses[0]?.landmark, 'Near the church');
  const two = await saveAddress(id, { ...HOME, line1: '7 Park Street, Fort', isDefault: true });
  assert.deepEqual(two.addresses.map((a) => [a.line1, a.isDefault]), [[HOME.line1, false], ['7 Park Street, Fort', true]]);
  const left = await removeAddress(id, two.addresses[1]?.id ?? '');
  assert.deepEqual(left.addresses.map((a) => a.isDefault), [true], 'removing the default hands it on');
});

test('an address must be complete and its pincode must exist', async () => {
  const id = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  await assert.rejects(saveAddress(id, { ...HOME, pincode: '999999' }), invalid('pincode'));
  await assert.rejects(saveAddress(id, { ...HOME, state: 'Kerala' }), invalid('state'));
  await assert.rejects(saveAddress(id, { ...HOME, line1: 'x' }), invalid('address'));
});

test('five addresses at most, even when two are saved at the same moment', async () => {
  const id = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  for (let i = 0; i < 4; i += 1) await saveAddress(id, { ...HOME, line1: `${i} Hill Road, Bandra` });
  const both = await Promise.allSettled([saveAddress(id, { ...HOME, line1: '8 Hill Road, Bandra' }), saveAddress(id, { ...HOME, line1: '9 Hill Road, Bandra' })]);
  assert.equal(both.filter((b) => b.status === 'rejected').length, 1);
  assert.equal((await getProfile(id)).addresses.length, 5);
});

test('nobody can change or remove an address that belongs to someone else', async () => {
  const asha = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  const ben = (await signIn(email('ben@example.com'))).visitor.userId ?? '';
  const theirs = (await saveAddress(asha, HOME)).addresses[0]?.id ?? '';
  await assert.rejects(saveAddress(ben, { ...HOME, id: theirs }), { code: 'not_found' });
  await removeAddress(ben, theirs);
  assert.equal((await getProfile(asha)).addresses.length, 1);
});

test('details from checkout are kept once, not twice', async () => {
  const id = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  for (let i = 0; i < 2; i += 1) await rememberDetails(id, { name: 'Asha', phone: '9876543210', email: 'asha@example.com', address: HOME });
  assert.equal((await getProfile(id)).addresses.length, 1);
});

test('saved books follow the account, and books that do not exist are left out', async () => {
  const id = (await signIn(email('asha@example.com'))).visitor.userId ?? '';
  const [a, b] = (await database().select({ id: books.id }).from(books).limit(2)).map((x) => x.id);
  assert.ok(a && b);
  assert.deepEqual((await mergeFavourites(id, [a, 'no-such-book', b, a])).sort(), [a, b].sort());
  await keepFavourite(id, a, false);
  assert.deepEqual(await listFavourites(id), [b]);
  await assert.rejects(keepFavourite(id, 'no-such-book', true), { code: 'not_found' });
});

test('signing in after a guest order fills an empty profile from it', async () => {
  await placeOrder(await guest(), basket());
  const { visitor } = await signIn(phone(BUYER.phone));
  const profile = await getProfile(visitor.userId ?? '');
  assert.partialDeepStrictEqual(profile, { name: BUYER.name, email: BUYER.email, phone: BUYER.phone, identity: 'phone' });
  assert.deepEqual(profile.addresses.map(({ id, ...a }) => { assert.ok(id); return a; }), [{ ...DELIVERY, isDefault: true }]);
});

test('the newest guest order is used, with an address from the newest one that has it', async () => {
  await placeOrder(await guest(), basket());
  await placeOrder(await guest(), basket({ contact: { ...BUYER, name: 'Asha R Rao' }, lines: [{ bookId: 'attar', format: 'ebook', qty: 1 }], paymentMethod: 'UPI', address: null }));
  const { visitor } = await signIn(email(BUYER.email));
  const profile = await getProfile(visitor.userId ?? '');
  assert.equal(profile.name, 'Asha R Rao');
  assert.deepEqual(profile.addresses.map((a) => a.line1), [DELIVERY.line1]);
});

test('a guest order changes nothing a customer saved, and a removed address does not come back', async () => {
  const id = (await signIn(email(BUYER.email))).visitor.userId ?? '';
  await updateProfile(id, { name: 'Asha', email: '', phone: '9123456780' });
  const own = await saveAddress(id, { ...HOME, line1: '7 Park Street, Fort' });
  await placeOrder(await guest(), basket());
  await signIn(email(BUYER.email));
  assert.deepEqual(await getProfile(id), own);
  await removeAddress(id, own.addresses[0]?.id ?? '');
  await signIn(email(BUYER.email));
  assert.deepEqual((await getProfile(id)).addresses, []);
});

test('someone else signing in gets nothing from a guest order', async () => {
  await placeOrder(await guest(), basket());
  const { visitor } = await signIn(email('ben@example.com'));
  assert.partialDeepStrictEqual(await getProfile(visitor.userId ?? ''), { name: '', phone: '', addresses: [] });
});
