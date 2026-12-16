/* One shared password for the analytics report, and a signed token that expires. */
'use strict';

const crypto = require('node:crypto');

const LIFETIME = 12 * 60 * 60 * 1000;
const TRIES = 5;
const LOCKOUT = 15 * 60 * 1000;

const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

function createAuth({ password, secret, now = Date.now }) {
  if (!password || !secret) throw new Error('A password and a session secret are needed to guard the report');
  const failures = new Map();
  const sign = (expires) => crypto.createHmac('sha256', secret).update(String(expires)).digest('base64url');
  const locked = (who) => {
    const record = failures.get(who);
    if (record && now() - record.since > LOCKOUT) { failures.delete(who); return false; }
    return Boolean(record) && record.count >= TRIES;
  };

  return {
    lifetime: LIFETIME,
    locked,
    signIn(given, who) {
      if (locked(who)) return null;
      if (!same(given, password)) {
        const record = failures.get(who) || { count: 0, since: now() };
        failures.set(who, { count: record.count + 1, since: record.since });
        return null;
      }
      failures.delete(who);
      const expires = now() + LIFETIME;
      return `${expires}.${sign(expires)}`;
    },
    check(token) {
      const [expires, signature] = String(token || '').split('.');
      return Boolean(signature) && same(signature, sign(expires)) && Number(expires) > now();
    },
  };
}

module.exports = { createAuth };
