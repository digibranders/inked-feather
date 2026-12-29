import { z } from 'zod';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { startPayment } from '@/lib/server/payments';

const Body = z.object({ orderId: z.string().catch('') }).catch({ orderId: '' });

export const POST = api(async (request) => json(await startPayment(await visitorOf(request), Body.parse(await readBody(request)).orderId)));
