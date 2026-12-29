import { sql } from 'drizzle-orm';
import { database } from '@/db/client';
import { api, json } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

/* For uptime checks: answers only when the database does. */
export const GET = api(async () => {
  await database().execute(sql`select 1`);
  return json({ ok: true });
});
