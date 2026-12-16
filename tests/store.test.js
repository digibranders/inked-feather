/* Runs against a throwaway Postgres database on this computer, and is skipped without one. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createStore } = require('../server/store.js');

const DATABASE = 'inked_feather_test';
const run = (command, args) => execFileSync(command, args, { stdio: 'pipe' });
let ready = true;
try { run('dropdb', ['--if-exists', DATABASE]); run('createdb', [DATABASE]); } catch { ready = false; }

test('views are saved as written and read back by date', { skip: !ready && 'no local Postgres' }, async (t) => {
  t.after(() => run('dropdb', ['--if-exists', DATABASE]));
  const store = createStore({ database: DATABASE });
  await store.setUp();
  await store.setUp();
  const view = { visitor: 'abc12345', visit: 'vis12345', path: "/book/o'brien'); drop table page_views;--", source: 'Direct', country: 'India', device: 'Mobile', browser: 'Chrome' };
  await store.add(view);
  const [row] = await store.between(new Date(Date.now() - 60000), new Date(Date.now() + 60000));
  const { at, ...saved } = row;
  assert.deepEqual(saved, view);
  assert.ok(Math.abs(new Date(at) - Date.now()) < 60000);
  assert.equal(await store.online(), 1);
  assert.deepEqual(await store.between(new Date(0), new Date(1000)), []);
});
