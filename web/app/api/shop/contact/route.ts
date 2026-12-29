import { after } from 'next/server';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { sendContact } from '@/lib/server/customer-messages';
import { addressOf, api, json, readBody } from '@/lib/server/http';

export const POST = api(async (request) => {
  await sendContact(await readBody(request), addressOf(request));
  after(() => sendWaitingNotices());
  return json({ sent: true });
});
