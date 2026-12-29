import { after } from 'next/server';
import { z } from 'zod';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { testCharge } from '@/lib/server/payments';

const Body = z.object({ orderId: z.string().catch(''), outcome: z.enum(['success', 'failure']).catch('failure') }).catch({ orderId: '', outcome: 'failure' });

/* The window of the test gateway. It only answers on this computer. */
export const POST = api(async (request) => {
  const { orderId, outcome } = Body.parse(await readBody(request));
  after(() => sendWaitingNotices(orderId));
  return json(await testCharge(await visitorOf(request), { orderId, outcome }));
});
