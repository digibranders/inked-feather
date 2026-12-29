import { joinNewsletter } from '@/lib/server/customer-messages';
import { addressOf, api, json, readBody } from '@/lib/server/http';

export const POST = api(async (request) => {
  await joinNewsletter(await readBody(request), addressOf(request));
  return json({ sent: true });
});
