import { after } from 'next/server';
import { placeOrder } from '@/lib/server/customer-checkout';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { keepSession, visitorWithSession } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';

export const POST = api(async (request) => {
  const input = await readBody(request);
  const { visitor, opened } = await visitorWithSession(request);
  const placed = await placeOrder(visitor, input);
  after(() => sendWaitingNotices(placed.orderId));
  const response = json(placed);
  if (opened) keepSession(request, response, opened);
  return response;
});
