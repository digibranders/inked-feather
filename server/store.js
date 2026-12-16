/* Page views in Postgres, through the psql program so that no library has to be installed.
   Values are passed as psql variables, which quotes them; they are never pasted into the SQL. */
'use strict';

const { execFile } = require('node:child_process');

const COLUMNS = 'visitor, visit, path, source, country, device, browser';

function createStore({ database }) {
  if (!database) throw new Error('A database name or connection address is needed');

  const run = (sql, variables = {}) => new Promise((resolve, reject) => {
    const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', database];
    Object.entries(variables).forEach(([name, value]) => args.push('-v', `${name}=${value}`));
    const child = execFile('psql', args, { timeout: 10000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`Database query failed: ${stderr.trim() || error.message}`));
      else resolve(stdout.trim());
    });
    /* A psql that could not start reports through the callback above. */
    child.stdin.on('error', () => {});
    child.stdin.end(sql);
  });

  return {
    async setUp() {
      await run(`set client_min_messages = warning;
        create table if not exists page_views (
          id bigserial primary key, at timestamptz not null default now(),
          visitor text not null, visit text not null, path text not null, source text not null,
          country text not null, device text not null, browser text not null);
        create index if not exists page_views_at on page_views (at);`);
    },
    async add(view) {
      await run(`insert into page_views (${COLUMNS}) select ${COLUMNS} from json_populate_record(null::page_views, :'row'::json);`, { row: JSON.stringify(view) });
    },
    async between(from, until) {
      return JSON.parse(await run(`select coalesce(json_agg(v order by v.at), '[]') from (
        select at, ${COLUMNS} from page_views where at >= :'since'::timestamptz and at < :'until'::timestamptz) v;`,
      { since: from.toISOString(), until: until.toISOString() }));
    },
    async online() {
      return Number(await run("select count(distinct visitor) from page_views where at > now() - interval '5 minutes';"));
    },
  };
}

module.exports = { createStore };
