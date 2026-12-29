import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { BUYER, basket, email, forgetCustomers, freshShop, guest, mailTo, signIn, staffByRole } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { notices, orders, pushDevices } from '../db/schema.ts';
import { adminNotices } from '../lib/server/admin-orders.ts';
import { endSession, openSession, visitorFromToken, type Visitor } from '../lib/server/customer-auth.ts';
import { placeOrder } from '../lib/server/customer-checkout.ts';
import { sendWaitingNotices } from '../lib/server/customer-notices.ts';
import { cancelLocked, cancelOrder, getOrder, lockOrder, moveOrder } from '../lib/server/orders.ts';
import { DeviceInput, forgetDevice, hasDevice, keepDevice } from '../lib/server/push.ts';
import { encryptPush, pushPublicKey, vapidHeader } from '../lib/server/push-crypto.ts';

const COURIER = { courier: 'Delhivery', tracking: 'DL123456789' };
const bytes = (text: string) => Buffer.from(text, 'base64url');

/* A made-up browser: it has the keys, so it can read what the shop sends it. */
function browser(name = 'one') {
  const keys = createECDH('prime256v1');
  keys.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
  const read = (body: Buffer): Record<string, string> => {
    const [salt, sender, sealed] = [body.subarray(0, 16), body.subarray(21, 86), body.subarray(86)];
    const secret = hkdfSync('sha256', keys.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), sender]), 32);
    const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, 'Content-Encoding: aes128gcm\0', 16));
    const nonce = Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, 'Content-Encoding: nonce\0', 12));
    const open = createDecipheriv('aes-128-gcm', key, nonce);
    open.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString()) as Record<string, string>;
  };
  return { endpoint, read, device: { endpoint, keys: { p256dh: keys.getPublicKey('base64url'), auth: auth.toString('base64url') } } };
}

const realFetch = globalThis.fetch;
let sent: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
let answer: () => Response = () => new Response(null, { status: 201 });

before(freshShop);
after(closeDatabase);
beforeEach(async () => {
  await forgetCustomers();
  sent = [];
  answer = () => new Response(null, { status: 201 });
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body: Buffer.from(init?.body as Uint8Array) });
    return answer();
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const session = (visitor: Visitor): string => { assert.ok(visitor.sessionId); return visitor.sessionId; };
async function shipped(visitor: Visitor): Promise<string> {
  const { orderId } = await placeOrder(visitor, basket());
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await sendWaitingNotices(orderId);
  return orderId;
}

test('messages are locked exactly as the worked example in RFC 8291', () => {
  const sender = createECDH('prime256v1');
  sender.setPrivateKey(bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const locked = encryptPush('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { sender, salt: bytes('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(locked.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the shop signs each message with a key that stays the same', () => {
  assert.equal(pushPublicKey(), pushPublicKey());
  const point = bytes(pushPublicKey());
  assert.equal(point.length, 65);
  const [, token = '', key] = vapidHeader('https://web.push.apple.com/abc').match(/^vapid t=([^,]+), k=(.+)$/) ?? [];
  assert.equal(key, pushPublicKey());
  const [head = '', claims = '', signature = ''] = token.split('.');
  const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, bytes(signature)));
  const said = JSON.parse(bytes(claims).toString()) as { aud: string; exp: number; sub: string };
  assert.equal(said.aud, 'https://web.push.apple.com');
  assert.ok(said.exp > Date.now() / 1000 && said.exp < Date.now() / 1000 + 86_400);
  assert.match(said.sub, /^https:\/\//);
});

test('a guest who turned messages on hears when the order ships, and nothing about where they live', async () => {
  const visitor = await guest();
  const phone = browser();
  await keepDevice(session(visitor), DeviceInput.parse(phone.device));
  const orderId = await shipped(visitor);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.url, phone.endpoint);
  assert.equal(sent[0]?.headers['Content-Encoding'], 'aes128gcm');
  const message = phone.read(sent[0]?.body ?? Buffer.alloc(0));
  assert.equal(message.title, 'Your order is on its way');
  assert.match(message.body ?? '', /Delhivery/);
  assert.equal(message.url, `/order/${orderId}`);
  for (const secret of [BUYER.phone, BUYER.email, BUYER.name, 'Hill Road']) assert.ok(!JSON.stringify(message).includes(secret));
  await sendWaitingNotices(orderId);
  assert.equal(sent.length, 1, 'never the same message twice');
});

test('every device of the same account is told, and nobody else', async () => {
  const one = await signIn(email(BUYER.email));
  const two = await signIn(email(BUYER.email));
  const other = await signIn(email('ravi@example.com'));
  await keepDevice(session(one.visitor), browser('one').device);
  await keepDevice(session(two.visitor), browser('two').device);
  await keepDevice(session(other.visitor), browser('other').device);
  await shipped(one.visitor);
  assert.deepEqual(sent.map((s) => s.url.split('/').at(-1)).sort(), ['one', 'two']);
});

test('signing out, or turning messages off, stops them', async () => {
  const { token, visitor } = await signIn(email(BUYER.email));
  await keepDevice(session(visitor), browser().device);
  await endSession(token);
  assert.equal((await database().select().from(pushDevices)).length, 0);
  const again = await guest();
  await keepDevice(session(again), browser().device);
  assert.equal(await hasDevice(session(again)), true);
  await forgetDevice(session(again));
  assert.equal(await hasDevice(session(again)), false);
  await shipped(again);
  assert.equal(sent.length, 0);
});

test('a browser belongs to whoever used it last, and a session keeps one', async () => {
  const [first, second] = [await guest(), await guest()];
  await keepDevice(session(first), browser('same').device);
  await keepDevice(session(second), browser('same').device);
  await keepDevice(session(second), browser('newer').device);
  assert.deepEqual((await database().select().from(pushDevices)).map((d) => [d.sessionId, d.endpoint.split('/').at(-1)]), [[second.sessionId, 'newer']]);
});

test('customers are not told what they did themselves, but they are told when the shop cancels', async () => {
  const visitor = await guest();
  const phone = browser();
  await keepDevice(session(visitor), phone.device);
  const mine = await placeOrder(visitor, basket());
  await cancelOrder(visitor, mine.orderId, { reason: 'mistake' });
  await sendWaitingNotices();
  assert.equal(sent.length, 0);
  const theirs = await placeOrder(visitor, basket());
  await database().transaction(async (tx) => { await cancelLocked(tx, await lockOrder(tx, theirs.orderId), 'shop', { note: 'Damaged copy' }); });
  await sendWaitingNotices();
  assert.deepEqual(sent.map((s) => phone.read(s.body).title), ['Your order was cancelled']);
});

test('a browser that is gone is forgotten, and the email still goes', async () => {
  const visitor = await guest();
  await keepDevice(session(visitor), browser().device);
  answer = () => new Response(null, { status: 410 });
  const orderId = await shipped(visitor);
  assert.equal(await hasDevice(session(visitor)), false);
  assert.ok((await mailTo(BUYER.email)).some((m) => m.subject.includes(`${orderId} is on its way`)));
});

test('a push service that is down never holds up the order or shows as a failed email', async () => {
  const visitor = await guest();
  await keepDevice(session(visitor), browser().device);
  answer = () => { throw new Error('offline'); };
  const orderId = await shipped(visitor);
  assert.equal(await hasDevice(session(visitor)), true);
  const [push] = await database().select().from(notices).where(eq(notices.channel, 'push'));
  assert.equal(push?.status, 'failed');
  assert.ok((await adminNotices((await staffByRole())('owner'))).every((n) => n.to.includes('@') && n.status === 'sent'), 'the list has emails only');
  assert.ok(orderId);
});

test('old news is dropped instead of arriving days late', async () => {
  const visitor = await guest();
  await keepDevice(session(visitor), browser().device);
  const { orderId } = await placeOrder(visitor, basket());
  await moveOrder(orderId, 'packed');
  await moveOrder(orderId, 'shipped', COURIER);
  await database().execute(sql`update notices set created_at = now() - interval '2 days' where channel = 'push'`);
  await sendWaitingNotices();
  assert.equal(sent.length, 0);
});

test('only the push services of real browsers are accepted, so the shop cannot be made to call anything else', () => {
  const ok = browser().device;
  for (const endpoint of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(DeviceInput.safeParse({ ...ok, endpoint }).success, endpoint);
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'https://a:b@fcm.googleapis.com/x', 'https://evilpush.apple.com/x', 'nonsense']) assert.ok(!DeviceInput.safeParse({ ...ok, endpoint }).success, endpoint);
  assert.ok(!DeviceInput.safeParse({ ...ok, keys: { ...ok.keys, p256dh: 'AAAA' } }).success);
  assert.ok(!DeviceInput.safeParse({ ...ok, keys: { ...ok.keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') } }).success, 'not a point on the curve');
  assert.ok(!DeviceInput.safeParse({ ...ok, keys: { ...ok.keys, auth: 'AAAA' } }).success);
});

test('a guest who signs in keeps their messages', async () => {
  const { token } = await openSession();
  const before = await visitorFromToken(token);
  await keepDevice(session(before), browser().device);
  const { visitor } = await signIn(email(BUYER.email), token);
  assert.equal(await hasDevice(session(visitor)), true);
});

test('messages are only offered on an order that this browser can be told about', async () => {
  const visitor = await guest();
  const { orderId } = await placeOrder(visitor, basket());
  assert.equal((await getOrder(visitor, orderId)).can.notify, true);
  const [row] = await database().select().from(orders).where(eq(orders.id, orderId));
  const byLink: Visitor = { ...(await guest()), links: [row?.accessHash ?? ''] };
  assert.equal((await getOrder(byLink, orderId)).can.notify, false);
});
