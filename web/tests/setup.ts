/* Every test runs on its own database, which is emptied and rebuilt first. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { runMigrations } from '../db/migrate.ts';
import { database } from '../db/client.ts';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://localhost/inked_feather_web_test';
process.env.AUTH_SECRET = 'only-for-tests-only-for-tests-only-for-tests';
process.env.MAIL_MODE = 'local';
process.env.MAIL_FOLDER = mkdtempSync(join(tmpdir(), 'inked-mail-'));

export async function freshDatabase(): Promise<void> {
  if (!/_test$/.test(new URL(process.env.DATABASE_URL ?? '').pathname)) throw new Error('Tests only run on a database whose name ends in _test');
  await database().execute(sql`drop schema if exists drizzle cascade`);
  await database().execute(sql`drop schema public cascade`);
  await database().execute(sql`create schema public`);
  await runMigrations();
}
