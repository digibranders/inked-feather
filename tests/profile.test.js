'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });

const PHONE = '9876543210';
const home = { line1: '12 Lake Road, Indiranagar', city: 'Bengaluru', pincode: '560038' };
const office = { line1: '4 Harbour Street, Fort', city: 'Mumbai', pincode: '400001' };

const signIn = async (phone = PHONE) => {
  await api.auth.sendOtp(phone);
  await api.auth.verify({ phone, code: api.DEMO_OTP });
};
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

test.beforeEach(() => api.reset());

test('a profile is only for someone signed in', async () => {
  await rejects(api.profile.get(), 'auth_required');
  await rejects(api.profile.update({ name: 'Asha Rao' }), 'auth_required');
  await rejects(api.profile.saveAddress(home), 'auth_required');
  await rejects(api.profile.removeAddress('a1'), 'auth_required');
});

test('the verified number cannot be edited, the other details can', async () => {
  await signIn();
  const saved = await api.profile.update({ name: '  Asha Rao ', email: 'Asha@Example.com', phone: '9000000000' });
  assert.equal(saved.identity, 'phone');
  assert.equal(saved.phone, PHONE);
  assert.equal(saved.name, 'Asha Rao');
  assert.equal(saved.email, 'asha@example.com');
});

test('bad details are refused field by field', async () => {
  await signIn();
  await assert.rejects(api.profile.update({ name: 'A', email: 'nope' }), (e) => Boolean(e.fields.name && e.fields.email));
  await assert.rejects(api.profile.saveAddress({ line1: 'x', city: '', pincode: '12' }),
    (e) => Boolean(e.fields.address && e.fields.city && e.fields.pincode));
});

test('the first address is the default, and the default can move', async () => {
  await signIn();
  const first = await api.profile.saveAddress(home);
  assert.equal(first.addresses.length, 1);
  assert.equal(first.addresses[0].isDefault, true);
  const second = await api.profile.saveAddress({ ...office, isDefault: true });
  assert.deepEqual(second.addresses.map((a) => a.isDefault), [false, true]);
});

test('removing the default hands it to another address', async () => {
  await signIn();
  const { addresses: [a] } = await api.profile.saveAddress(home);
  await api.profile.saveAddress(office);
  const left = await api.profile.removeAddress(a.id);
  assert.equal(left.addresses.length, 1);
  assert.equal(left.addresses[0].isDefault, true);
});

test('an address can be edited, and no more than five are kept', async () => {
  await signIn();
  const { addresses: [a] } = await api.profile.saveAddress(home);
  const edited = await api.profile.saveAddress({ ...office, id: a.id });
  assert.equal(edited.addresses.length, 1);
  assert.equal(edited.addresses[0].city, 'Mumbai');
  for (let i = 1; i < 5; i += 1) await api.profile.saveAddress({ ...home, line1: `${i} Lake Road, Indiranagar` });
  await rejects(api.profile.saveAddress(office), 'too_many');
});

test('profiles are private to the person who saved them', async () => {
  await signIn();
  await api.profile.update({ name: 'Asha Rao' });
  await api.profile.saveAddress(home);
  await api.auth.signOut();
  await signIn('9123456780');
  const other = await api.profile.get();
  assert.equal(other.name, '');
  assert.deepEqual(other.addresses, []);
});

test('typing an email on a phone profile does not claim that email\'s orders', async () => {
  await api.checkout({
    lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1 }],
    contact: { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9000000001' }, address: home, paymentMethod: 'COD',
  });
  api.forgetSession();
  await signIn();
  await api.profile.update({ name: 'Asha Rao', email: 'ravi@example.com' });
  assert.deepEqual(await api.orders.list(), []);
});

test('details kept from checkout fill the profile without repeating an address', async () => {
  await signIn();
  const details = { name: 'Asha Rao', email: 'asha@example.com', phone: PHONE, address: home };
  await api.profile.remember(details);
  const again = await api.profile.remember({ ...details, address: { ...home, line1: '12 LAKE ROAD, Indiranagar ' } });
  assert.equal(again.name, 'Asha Rao');
  assert.equal(again.addresses.length, 1);
});

test('an order placed while signed in stays on the account, even with another delivery number', async () => {
  await signIn();
  await api.checkout({
    lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1 }],
    contact: { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9000000001' }, address: home, paymentMethod: 'COD',
  });
  assert.equal((await api.orders.list()).length, 1);
});
