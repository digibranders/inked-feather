import { after } from 'next/server';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { requestReturn, returnOverview } from '@/lib/server/orders';

export const GET = api(async (request) => json(await returnOverview(await visitorOf(request))));
export const POST = api(async (request) => {
  const made = await requestReturn(await visitorOf(request), await readBody(request));
  after(() => sendWaitingNotices(made.orderId));
  return json(made);
});
