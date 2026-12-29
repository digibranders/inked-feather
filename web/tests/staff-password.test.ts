import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { roles, signInCodes, staff, staffSessions } from '../db/schema.ts';
import { PASSWORD_TRIES, passwordSignInOn, secondStepFor, staffFromToken, verifyStaffPassword } from '../lib/server/staff-auth.ts';

const EMAIL = 'boss@example.com';
const PASSWORD = 'made-up for tests only';

before(freshDatabase);
after(closeDatabase);
beforeEach(async () => {
  process.env.ADMIN_EMAIL = ' Boss@Example.com ';
  process.env.ADMIN_PASSWORD = PASSWORD;
  await database().delete(signInCodes);
  await database().delete(staff);
  await database().delete(roles);
});

const wrong = { code: 'wrong_password' };

test('the right password signs the owner in, even on an empty database', async () => {
  const { token, secondStep } = await verifyStaffPassword(EMAIL, PASSWORD, 'here');
  assert.equal(secondStep, false);
  const person = await staffFromToken(token);
  assert.equal(person?.role, 'owner');
  assert.equal(person?.email, EMAIL);
  await verifyStaffPassword(EMAIL, PASSWORD, 'here');
  assert.equal((await database().select().from(staff)).length, 1, 'the owner is added once');
});

test('two first sign-ins at the same moment both work', async () => {
  const both = await Promise.allSettled([verifyStaffPassword(EMAIL, PASSWORD, 'a'), verifyStaffPassword(EMAIL, PASSWORD, 'b')]);
  assert.deepEqual(both.map((b) => b.status), ['fulfilled', 'fulfilled']);
});

test('a wrong password and a wrong email get the same answer', async () => {
  const badPassword = await verifyStaffPassword(EMAIL, 'nope', 'here').catch((e: Error) => e.message);
  const badEmail = await verifyStaffPassword('other@example.com', PASSWORD, 'here').catch((e: Error) => e.message);
  assert.equal(badPassword, badEmail);
  await assert.rejects(verifyStaffPassword(EMAIL, PASSWORD.toUpperCase(), 'here'), wrong);
  assert.equal((await database().select().from(staffSessions)).length, 0);
});

test('guesses sent all at once still run out, and then the right password waits too', async () => {
  const guesses = await Promise.allSettled(Array.from({ length: 20 }, () => verifyStaffPassword(EMAIL, 'guess', 'attacker')));
  const codes = guesses.map((g) => (g.status === 'rejected' ? (g.reason as { code: string }).code : 'in'));
  assert.equal(codes.filter((c) => c === 'wrong_password').length, PASSWORD_TRIES);
  assert.equal(codes.filter((c) => c === 'too_many').length, 20 - PASSWORD_TRIES);
  await assert.rejects(verifyStaffPassword(EMAIL, PASSWORD, 'attacker'), { code: 'too_many' });
  await verifyStaffPassword(EMAIL, PASSWORD, 'somewhere else');
});

test('guesses from many addresses run out as well', async () => {
  for (let i = 0; i < 30; i += 1) await assert.rejects(verifyStaffPassword(EMAIL, 'guess', `address ${i}`), wrong);
  await assert.rejects(verifyStaffPassword(EMAIL, 'guess', 'one more'), { code: 'too_many' });
});

test('the wait shown is the time really left, and asking again does not make it longer', async () => {
  for (let i = 0; i < PASSWORD_TRIES; i += 1) await assert.rejects(verifyStaffPassword(EMAIL, 'oops', 'here'), wrong);
  const locked = () => verifyStaffPassword(EMAIL, 'oops', 'here').then(() => assert.fail('let in'), (e: { message: string; retryIn: number }) => e);
  const first = await locked();
  assert.ok(first.retryIn > 890 && first.retryIn <= 900, String(first.retryIn));
  assert.match(first.message, /in 15 minutes/);
  await database().update(signInCodes).set({ createdAt: new Date(Date.now() - 12.5 * 60_000) });
  const later = await locked();
  assert.ok(later.retryIn > 145 && later.retryIn <= 150, String(later.retryIn));
  assert.match(later.message, /in 3 minutes/);
  await database().update(signInCodes).set({ createdAt: new Date(Date.now() - 14.5 * 60_000) });
  assert.match((await locked()).message, /in 1 minute\./);
});

test('the wait ends after 15 minutes, and signing in clears earlier mistakes', async () => {
  for (let i = 0; i < PASSWORD_TRIES; i += 1) await assert.rejects(verifyStaffPassword(EMAIL, 'oops', 'here'), wrong);
  await database().update(signInCodes).set({ createdAt: new Date(Date.now() - 16 * 60_000) });
  await assert.rejects(verifyStaffPassword(EMAIL, 'oops', 'here'), wrong);
  await verifyStaffPassword(EMAIL, PASSWORD, 'here');
  for (let i = 0; i < PASSWORD_TRIES; i += 1) await assert.rejects(verifyStaffPassword(EMAIL, 'oops', 'here'), wrong);
});

test('someone switched off stays out, and a changed role is kept', async () => {
  await database().insert(roles).values({ key: 'accounts', label: 'Accounts' });
  await database().insert(staff).values({ name: 'Boss', email: EMAIL, role: 'accounts' });
  assert.equal((await staffFromToken((await verifyStaffPassword(EMAIL, PASSWORD, 'here')).token))?.role, 'accounts');
  await database().update(staff).set({ active: false });
  await assert.rejects(verifyStaffPassword(EMAIL, PASSWORD, 'here'), wrong);
});

test('two-step sign-in still asks for the second code', async () => {
  await verifyStaffPassword(EMAIL, PASSWORD, 'here');
  await database().update(staff).set({ twoStep: true }).where(eq(staff.email, EMAIL));
  const { token, secondStep } = await verifyStaffPassword(EMAIL, PASSWORD, 'here');
  assert.equal(secondStep, true);
  assert.equal(await staffFromToken(token), null);
  assert.ok(await secondStepFor(token));
});

test('it is off unless both settings are there, and a short password is refused', async () => {
  assert.equal(passwordSignInOn(), true);
  process.env.ADMIN_PASSWORD = '';
  assert.equal(passwordSignInOn(), false);
  await assert.rejects(verifyStaffPassword(EMAIL, '', 'here'), { code: 'password_off' });
  process.env.ADMIN_PASSWORD = 'short';
  await assert.rejects(verifyStaffPassword(EMAIL, 'short', 'here'), { code: 'password_too_short' });
  process.env.ADMIN_PASSWORD = PASSWORD;
  delete process.env.ADMIN_EMAIL;
  assert.equal(passwordSignInOn(), false);
});

test('after the password is changed, the old one stops working', async () => {
  process.env.ADMIN_PASSWORD = 'a different long password';
  await assert.rejects(verifyStaffPassword(EMAIL, PASSWORD, 'here'), wrong);
  await verifyStaffPassword(EMAIL, 'a different long password', 'here');
});
