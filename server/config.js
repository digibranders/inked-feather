/* Settings come from the environment. The password and session secret are made on first run
   and kept in server/.env, which is not committed. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = path.join(__dirname, '.env');

function load(file = FILE) {
  if (!fs.existsSync(file)) {
    const random = () => crypto.randomBytes(18).toString('base64url');
    fs.writeFileSync(file, `ANALYTICS_PASSWORD=${random()}\nSESSION_SECRET=${random()}${random()}\n`, { mode: 0o600, flag: 'wx' });
  }
  const saved = Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n')
    .map((line) => /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)).filter(Boolean).map((found) => [found[1], found[2]]));
  const value = (name) => process.env[name] || saved[name];
  return {
    password: value('ANALYTICS_PASSWORD'),
    secret: value('SESSION_SECRET'),
    database: value('DATABASE_URL') || 'inked_feather',
    sample: value('SAMPLE_TRAFFIC') === '1',
  };
}

module.exports = { load };
