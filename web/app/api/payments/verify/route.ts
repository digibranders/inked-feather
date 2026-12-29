import { after } from 'next/server';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { verifyPayment } from '@/lib/server/payments';

export const POST = api(async (request) => {
  const order = await verifyPayment(await visitorOf(request), await readBody(request));
  after(() => sendWaitingNotices(order.id));
  return json(order);
});
