import { api, json, readBody } from '@/lib/server/http';
import { recordSearch } from '@/lib/server/reader-signals';

export const POST = api(async (request) => {
  await recordSearch(await readBody(request));
  return json({ saved: true });
});
