import { visitorOf } from '@/lib/server/customer-request';
import { api, json } from '@/lib/server/http';
import { getOrder, listOrders } from '@/lib/server/orders';

/* One order with ?id=, or everything the signed-in customer has ordered. */
export const GET = api(async (request) => {
  const [visitor, id] = [await visitorOf(request), request.nextUrl.searchParams.get('id')];
  return json(id === null ? await listOrders(visitor) : await getOrder(visitor, id));
});
