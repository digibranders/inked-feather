/* Runs before each build. On the live deployment it brings the tables up to date, fills a brand-new database and gets the file
   storage ready.
   If it fails, the build fails and the site already online stays as it is. */
import { closeDatabase } from './client.ts';
import { deployDatabaseUrl } from './deploy-url.ts';
import { runMigrations } from './migrate.ts';
import { fillIfNew } from './seed.ts';
import { prepareStorage } from '../lib/server/storage.ts';

const url = deployDatabaseUrl(process.env);
if (url) {
  process.env.DATABASE_URL = url;
  try {
    await runMigrations();
    console.log((await fillIfNew()) ? 'The new database is ready, with the demo books.' : 'The database tables are up to date.');
    console.log((await prepareStorage()) ? 'File storage is ready.' : 'There is no file storage, so uploads are off.');
  } finally {
    await closeDatabase();
  }
}
