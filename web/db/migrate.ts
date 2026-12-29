import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';
import { closeDatabase, database } from './client.ts';

export const runMigrations = (): Promise<void> => migrate(database(), { migrationsFolder: join(import.meta.dirname, 'migrations') });

if (import.meta.main) {
  await runMigrations();
  await closeDatabase();
  console.log('The database tables are up to date.');
}
