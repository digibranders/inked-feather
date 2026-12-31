import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alertError, forgetAlerts } from '../lib/server/error-alerts.ts';
import { readLocalMail } from '../lib/server/mail.ts';

Object.assign(process.env, { MAIL_MODE: 'local', MAIL_FOLDER: mkdtempSync(join(tmpdir(), 'inked-alert-')) });
delete process.env.VERCEL;
const sent = async () => (await readLocalMail(100)).filter((m) => m.to === 'dev@example.com');
beforeEach(() => { forgetAlerts(); process.env.ALERT_EMAIL = 'dev@example.com'; });
after(() => { delete process.env.ALERT_EMAIL; });

test('an error is emailed once, without the customer details inside it', async () => {
  const error = Object.assign(new Error('Failed query: select * from users params: asha@example.com'), { name: 'DrizzleQueryError', cause: { code: '57014' } });
  await alertError('POST /api/checkout', error);
  await alertError('POST /api/checkout', error);
  const mails = await sent();
  assert.equal(mails.length, 1);
  assert.match(mails[0]?.subject ?? '', /POST \/api\/checkout/);
  assert.match(mails[0]?.text ?? '', /DrizzleQueryError \(57014\)/);
  assert.doesNotMatch(mails[0]?.text ?? '', /asha@|select/);
});

test('with no address set nothing is sent, and alerting never throws', async () => {
  delete process.env.ALERT_EMAIL;
  const before = (await sent()).length;
  await alertError('GET /x', new Error('boom'));
  assert.equal((await sent()).length, before);
  process.env.ALERT_EMAIL = 'dev@example.com';
  process.env.VERCEL = '1';
  try { await alertError('GET /y', 'not even an Error'); } finally { delete process.env.VERCEL; }
});
