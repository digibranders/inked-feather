import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { BUYER, basket, forgetCustomers, freshShop, guest, mailTo } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { notices } from '../db/schema.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import { sendMail } from '../lib/server/mail.ts';

const MAIL = { to: 'reader@example.com', subject: 'Hello', text: 'A short note' };
const ENV = ['BREVO_API_KEY', 'MAIL_FROM', 'MAIL_FROM_NAME', 'MAIL_REPLY_TO', 'VERCEL'];
const realFetch = globalThis.fetch;
let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
const brevo = (status: number): typeof fetch => async (input, init) => {
  sent.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
  return new Response(JSON.stringify(status === 201 ? { messageId: '<1@brevo>' } : { code: 'failed', message: 'no' }), { status });
};
/* As on a live server: no test inbox, and Brevo set up. */
const goLive = (): void => { Object.assign(process.env, { VERCEL: '1', BREVO_API_KEY: 'xkeysib-test', MAIL_FROM: 'orders@example.com' }); };

before(freshShop);
after(async () => { globalThis.fetch = realFetch; ENV.forEach((name) => delete process.env[name]); await closeDatabase(); });
beforeEach(async () => {
  ENV.forEach((name) => delete process.env[name]);
  await forgetCustomers();
  sent = [];
  globalThis.fetch = brevo(201);
});

test('a live server sends through Brevo', async () => {
  goLive();
  process.env.MAIL_REPLY_TO = 'help@example.com';
  await sendMail(MAIL);
  assert.equal(sent[0]?.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(sent[0]?.headers['api-key'], 'xkeysib-test');
  assert.deepEqual(sent[0]?.body, { sender: { email: 'orders@example.com', name: 'Inked Feather' }, to: [{ email: MAIL.to }], subject: 'Hello', textContent: 'A short note', replyTo: { email: 'help@example.com' } });
});

test('this computer keeps its emails, even with a Brevo key', async () => {
  Object.assign(process.env, { BREVO_API_KEY: 'xkeysib-test', MAIL_FROM: 'orders@example.com' });
  await sendMail(MAIL);
  assert.equal(sent.length, 0);
});

test('a live server with no key, or no sender, says it cannot send', async () => {
  process.env.VERCEL = '1';
  await assert.rejects(sendMail(MAIL), { code: 'email_unavailable' });
  process.env.BREVO_API_KEY = 'xkeysib-test';
  await assert.rejects(sendMail(MAIL), { code: 'email_unavailable' });
  assert.equal(sent.length, 0);
});

async function waitingNotice(): Promise<string> {
  const { orderId } = await placeOrder(await guest(), basket());
  return orderId;
}
const noticeFor = async (orderId: string) => (await database().select().from(notices).where(eq(notices.orderId, orderId))).find((n) => n.recipient === BUYER.email);

test('an order email waits and goes again when Brevo is busy or down', async () => {
  const orderId = await waitingNotice();
  goLive();
  for (const status of [429, 503]) {
    globalThis.fetch = brevo(status);
    await sendWaitingNotices(orderId);
    assert.equal((await noticeFor(orderId))?.status, 'waiting');
  }
  globalThis.fetch = async () => { throw new Error('offline'); };
  await sendWaitingNotices(orderId);
  assert.equal((await noticeFor(orderId))?.status, 'waiting');
  globalThis.fetch = brevo(201);
  await sendWaitingNotices(orderId);
  assert.equal((await noticeFor(orderId))?.status, 'sent');
});

test('an email Brevo refuses, or one still failing after a day, is marked failed', async () => {
  const refused = await waitingNotice();
  goLive();
  globalThis.fetch = brevo(400);
  await sendWaitingNotices(refused);
  assert.equal((await noticeFor(refused))?.status, 'failed');

  delete process.env.VERCEL;
  const old = await waitingNotice();
  await database().update(notices).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(notices.orderId, old));
  goLive();
  globalThis.fetch = brevo(503);
  await sendWaitingNotices(old);
  assert.equal((await noticeFor(old))?.status, 'failed');
  delete process.env.VERCEL;
  assert.equal((await mailTo('nobody@example.com')).length, 0);
});
