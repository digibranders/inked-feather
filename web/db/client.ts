import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

export type Database = NodePgDatabase<typeof schema>;

export class DatabaseMissing extends Error {
  constructor() {
    super('DATABASE_URL is not set');
    this.name = 'DatabaseMissing';
  }
}

/* One pool per process. The dev server reloads this file, so the pool is kept on the global object. */
const kept = globalThis as typeof globalThis & { inkedPool?: Pool };

/* Opened on first use, so the shop's pages still work on a server that has no database. */
export function database(): Database {
  if (!kept.inkedPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new DatabaseMissing();
    kept.inkedPool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 });
    kept.inkedPool.on('error', (error) => console.error(`Database connection lost: ${error.message}`));
  }
  return drizzle(kept.inkedPool, { schema });
}

export async function closeDatabase(): Promise<void> {
  await kept.inkedPool?.end();
  kept.inkedPool = undefined;
}
