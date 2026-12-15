'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });

const PHONE = '9876543210';
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

test.beforeEach(() => {
  api.reset();
  api.setClock(null);
});

test('a new code can be asked for only after the wait, and the wait is told to the caller', async () => {
  let at = Date.now();
  api.setClock(() => at);
  const first = await api.auth.sendOtp(PHONE);
  assert.equal(first.resendIn, api.RESEND_SECONDS);
  at += 10 * 1000;
  await assert.rejects(api.auth.sendOtp(PHONE), (e) => e.code === 'too_soon' && e.status === 429 && e.retryIn === api.RESEND_SECONDS - 10);
  at += api.RESEND_SECONDS * 1000;
  await api.auth.sendOtp(PHONE);
});

test('a different number or email can be tried straight away', async () => {
  await api.auth.sendOtp(PHONE);
  await api.auth.sendOtp('9123456780');
  await api.auth.sendOtp('asha@example.com');
});

test('a wrong code says how many tries are left, and five wrong tries lock that code', async () => {
  await api.auth.sendOtp(PHONE);
  const left = [];
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(api.auth.verify({ phone: PHONE, code: '000000' }), (e) => {
      left.push(e.fields.code);
      return e.code === 'wrong_code';
    });
  }
  assert.match(left[0], /4 tries left/);
  assert.match(left[3], /1 try left/);
  assert.match(left[4], /new code/i);
  await rejects(api.auth.verify({ phone: PHONE, code: api.DEMO_OTP }), 'too_many_tries');
});

test('asking for a fresh code gives five new tries', async () => {
  let at = Date.now();
  api.setClock(() => at);
  await api.auth.sendOtp(PHONE);
  for (let i = 0; i < 5; i += 1) await assert.rejects(api.auth.verify({ phone: PHONE, code: '111111' }));
  at += api.RESEND_SECONDS * 1000 + 1;
  await api.auth.sendOtp(PHONE);
  assert.deepEqual(await api.auth.verify({ phone: PHONE, code: api.DEMO_OTP }), { phone: PHONE });
});

test('a code stops working after five minutes', async () => {
  let at = Date.now();
  api.setClock(() => at);
  await api.auth.sendOtp(PHONE);
  at += 5 * 60 * 1000 + 1000;
  await rejects(api.auth.verify({ phone: PHONE, code: api.DEMO_OTP }), 'code_expired');
});

test('a code works only once', async () => {
  await api.auth.sendOtp(PHONE);
  await api.auth.verify({ phone: PHONE, code: api.DEMO_OTP });
  await rejects(api.auth.verify({ phone: PHONE, code: api.DEMO_OTP }), 'no_code');
});
