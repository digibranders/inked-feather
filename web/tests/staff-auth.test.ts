import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { roles, signInCodes, staff, staffSessions } from '../db/schema.ts';
import { readLocalMail } from '../lib/server/mail.ts';
import { MAX_TRIES, can, endStaffSession, requestStaffCode, staffFromToken, verifyStaffCode } from '../lib/server/staff-auth.ts';

const EMAIL = 'packer@example.com';

before(freshDatabase);
after(closeDatabase);
beforeEach(async () => {
  await database().delete(signInCodes);
  await database().delete(staff);
  await database().delete(roles);
  await database().insert(roles).values([{ key: 'owner', label: 'Owner' }, { key: 'operations', label: 'Operations', permissions: ['orders.view'] }]);
  await database().insert(staff).values({ name: 'Asha', email: EMAIL, role: 'operations' });
});

async function codeSentTo(email: string): Promise<string> {
  const mail = (await readLocalMail(100)).find((m) => m.to === email);
  const code = mail?.subject.match(/^\d{6}/)?.[0];
  assert.ok(code, `an email with a code was sent to ${email}`);
  return code;
}
const signIn = async (): Promise<string> => {
  await requestStaffCode(EMAIL, 'here');
  return (await verifyStaffCode(EMAIL, await codeSentTo(EMAIL))).token;
};
const wrongFor = (code: string): string => (code === '000000' ? '111111' : '000000');

test('a code from the email signs a staff member in', async () => {
  const person = await staffFromToken(await signIn());
  assert.equal(person?.name, 'Asha');
  assert.equal(person?.roleLabel, 'Operations');
  assert.ok(person && can(person, 'orders.view') && !can(person, 'staff'));
});

test('an unknown email gets the same answer and no email', async () => {
  const known = await requestStaffCode(EMAIL, 'here');
  const unknown = await requestStaffCode('stranger@example.com', 'here');
  assert.deepEqual(unknown, known);
  assert.equal((await readLocalMail(100)).some((m) => m.to === 'stranger@example.com'), false);
});

test('a code works once', async () => {
  await signIn();
  await assert.rejects(verifyStaffCode(EMAIL, await codeSentTo(EMAIL)), { code: 'wrong_code' });
});

test('an expired code is refused', async () => {
  await requestStaffCode(EMAIL, 'here');
  await database().update(signInCodes).set({ expiresAt: new Date(Date.now() - 1000) });
  await assert.rejects(verifyStaffCode(EMAIL, await codeSentTo(EMAIL)), { code: 'wrong_code' });
});

test('guesses sent all at once still run out, and then the right code fails too', async () => {
  await requestStaffCode(EMAIL, 'here');
  const code = await codeSentTo(EMAIL);
  const guesses = await Promise.allSettled(Array.from({ length: 20 }, () => verifyStaffCode(EMAIL, wrongFor(code))));
  assert.ok(guesses.every((g) => g.status === 'rejected'));
  const [row] = await database().select().from(signInCodes);
  assert.equal(row?.tries, MAX_TRIES);
  await assert.rejects(verifyStaffCode(EMAIL, code), { code: 'wrong_code' });
});

test('asking twice at the same moment sends one code', async () => {
  const asked = await Promise.allSettled([requestStaffCode(EMAIL, 'a'), requestStaffCode(EMAIL, 'b')]);
  assert.deepEqual(asked.map((a) => a.status).sort(), ['fulfilled', 'rejected']);
});

test('one address cannot ask for codes without end', async () => {
  for (let i = 0; i < 30; i += 1) await requestStaffCode(`p${i}@example.com`, 'flood');
  await assert.rejects(requestStaffCode('one-more@example.com', 'flood'), { code: 'too_many' });
});

test('signing out, being switched off and running out of time all end the session', async () => {
  const token = await signIn();
  await database().update(staff).set({ active: false }).where(eq(staff.email, EMAIL));
  assert.equal(await staffFromToken(token), null, 'switched off');
  await database().update(staff).set({ active: true }).where(eq(staff.email, EMAIL));
  assert.ok(await staffFromToken(token));
  await database().update(staffSessions).set({ expiresAt: new Date(Date.now() - 1000) });
  assert.equal(await staffFromToken(token), null, 'out of time');
  await database().update(staffSessions).set({ expiresAt: new Date(Date.now() + 60000) });
  await endStaffSession(token);
  assert.equal(await staffFromToken(token), null, 'signed out');
});

test('neither the code nor the token is stored as it is', async () => {
  const token = await signIn();
  const [code] = await database().select().from(signInCodes);
  const [session] = await database().select().from(staffSessions);
  assert.match(code?.codeHash ?? '', /^[0-9a-f]{64}$/);
  assert.notEqual(session?.tokenHash, token);
});
