import { sendFeedback } from '@/lib/server/customer-messages';
import { addressOf, api, json, readBody } from '@/lib/server/http';

export const POST = api(async (request) => {
  await sendFeedback(await readBody(request), addressOf(request));
  return json({ sent: true });
});
