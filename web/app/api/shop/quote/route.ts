import { quote } from '@/lib/server/customer-pricing';
import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { releaseExpired } from '@/lib/server/orders';

export const POST = api(async (request) => {
  await releaseExpired();
  return json(await quote(await readBody(request), await visitorOf(request)));
});
