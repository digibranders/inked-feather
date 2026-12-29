import { deliveryFor } from '@/lib/server/customer-checkout';
import { api, json } from '@/lib/server/http';

export const GET = api(async (request) => json(await deliveryFor(Object.fromEntries(request.nextUrl.searchParams))));
