import { addressOf, api, json, readBody } from '@/lib/server/http';
import { askWhenBack } from '@/lib/server/reader-signals';

export const POST = api(async (request) => {
  await askWhenBack(await readBody(request), addressOf(request));
  return json({ saved: true });
});
