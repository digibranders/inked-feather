import { after } from 'next/server';
import { z } from 'zod';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { cancelOrder } from '@/lib/server/orders';

const Body = z.object({ orderId: z.string().catch('') }).catch({ orderId: '' });

export const POST = api(async (request) => {
  const input = await readBody(request);
  const order = await cancelOrder(await visitorOf(request), Body.parse(input).orderId, input);
  after(() => sendWaitingNotices(order.id));
  return json(order);
});
