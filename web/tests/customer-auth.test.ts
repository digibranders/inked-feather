import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { codeFor, email, forgetCustomers, freshShop, mailTo, phone, signIn } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { customerSessions, signInCodes, users } from '../db/schema.ts';
import { MAX_TRIES, endSession, openSession, readContact, requestCode, verifyCode, visitorFromToken } from '../lib/server/customer-auth.ts';

const ASHA = email('asha@example.com');
const wrongFor = (code: string): string => (code === '000000' ? '111111' : '000000');

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

test('a code by email opens an account, and the same account next time', async () => {
  const first = await signIn(ASHA);
  assert.equal(first.visitor.email, 'asha@example.com');
  assert.equal(first.visitor.phone, null);
  const second = await signIn(ASHA);
  assert.equal(second.visitor.userId, first.visitor.userId);
  assert.equal((await database().select().from(users)).length, 1);
});

test('a code by text message works the same way, through the test inbox', async () => {
  const { visitor } = await signIn(phone('9876543210'));
  assert.equal(visitor.phone, '9876543210');
});

test('text messages are refused where there is no service to send them', async () => {
  process.env.VERCEL = '1';
  try {
    await assert.rejects(requestCode(phone('9876543210'), 'here'), { code: 'sms_unavailable' });
  } finally { delete process.env.VERCEL; }
  assert.equal((await database().select().from(signInCodes)).length, 0);
});

test('someone new and someone with an account get the same answer', async () => {
  await signIn(ASHA);
  await database().delete(signInCodes);
  assert.deepEqual(await requestCode(ASHA, 'here'), await requestCode(email('new@example.com'), 'here'));
});

test('a code works once', async () => {
  await signIn(ASHA);
  await assert.rejects(verifyCode(ASHA, await codeFor(ASHA)), { code: 'no_code' });
});

test('an expired code is refused', async () => {
  await requestCode(ASHA, 'here');
  await database().update(signInCodes).set({ expiresAt: new Date(Date.now() - 1000) });
  await assert.rejects(verifyCode(ASHA, await codeFor(ASHA)), { code: 'code_expired' });
});

test('a wrong code says how many tries are left', async () => {
  await requestCode(ASHA, 'here');
  await assert.rejects(verifyCode(ASHA, wrongFor(await codeFor(ASHA))), (e: { code: string; fields: { code: string } }) => e.code === 'wrong_code' && /4 tries left/.test(e.fields.code));
});

test('guesses sent all at once still run out, and then the right code fails too', async () => {
  await requestCode(ASHA, 'here');
  const code = await codeFor(ASHA);
  const guesses = await Promise.allSettled(Array.from({ length: 20 }, () => verifyCode(ASHA, wrongFor(code))));
  assert.ok(guesses.every((g) => g.status === 'rejected'));
  assert.equal((await database().select().from(signInCodes))[0]?.tries, MAX_TRIES);
  await assert.rejects(verifyCode(ASHA, code), { code: 'too_many_tries' });
});

test('asking twice at the same moment sends one code, and says how long to wait', async () => {
  const asked = await Promise.allSettled([requestCode(ASHA, 'a'), requestCode(ASHA, 'b')]);
  assert.deepEqual(asked.map((a) => a.status).sort(), ['fulfilled', 'rejected']);
  await assert.rejects(requestCode(ASHA, 'a'), (e: { code: string; retryIn: number }) => e.code === 'too_soon' && e.retryIn > 0);
  assert.equal((await mailTo(ASHA.value)).length >= 1, true);
});

test('one address cannot ask for codes without end', async () => {
  for (let i = 0; i < 30; i += 1) await requestCode(email(`p${i}@example.com`), 'flood');
  await assert.rejects(requestCode(email('one-more@example.com'), 'flood'), { code: 'too_many' });
});

test('signing in gives the visitor a new token, so an old one cannot be used', async () => {
  const guest = await openSession();
  const { token, visitor } = await signIn(ASHA, guest.token);
  assert.notEqual(token, guest.token);
  assert.equal(visitor.sessionId, guest.id);
  assert.equal((await visitorFromToken(guest.token)).sessionId, null);
});

test('a second person signing in on the same browser gets their own session', async () => {
  const first = await signIn(ASHA);
  const second = await signIn(email('ben@example.com'), first.token);
  assert.notEqual(second.visitor.sessionId, first.visitor.sessionId);
  assert.equal((await visitorFromToken(first.token)).userId, null);
});

test('signing out or running out of time ends the session', async () => {
  const { token } = await signIn(ASHA);
  await endSession(token);
  assert.equal((await visitorFromToken(token)).userId, null);
  const again = await signIn(ASHA);
  await database().update(customerSessions).set({ expiresAt: new Date(Date.now() - 1000) });
  assert.equal((await visitorFromToken(again.token)).userId, null);
});

test('neither the code nor the token is stored as it is', async () => {
  const { token } = await signIn(ASHA);
  const [session] = await database().select().from(customerSessions);
  const [code] = await database().select().from(signInCodes).where(eq(signInCodes.target, ASHA.value));
  assert.notEqual(session?.tokenHash, token);
  assert.match(code?.codeHash ?? '', /^[0-9a-f]{64}$/);
});

test('emails and Indian mobile numbers are tidied, anything else is refused', () => {
  assert.deepEqual(readContact(' Asha@Example.COM '), ASHA);
  assert.deepEqual(readContact('+91 98765 43210'), phone('9876543210'));
  assert.throws(() => readContact('asha@'), { code: 'bad_email' });
  assert.throws(() => readContact('12345'), { code: 'bad_phone' });
});
