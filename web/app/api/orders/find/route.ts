import { after } from 'next/server';
import { addressOf, api, json, readBody } from '@/lib/server/http';
import { findOrder } from '@/lib/server/orders';

export const POST = api(async (request) => {
  const { answer, finish } = await findOrder(await readBody(request), addressOf(request));
  after(finish);
  return json(answer);
});
