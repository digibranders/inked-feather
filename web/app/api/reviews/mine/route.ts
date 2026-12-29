import { visitorOf } from '@/lib/server/customer-request';
import { api, json } from '@/lib/server/http';
import { reviewGate } from '@/lib/server/reviews';

/* Whether this visitor may review the book. */
export const GET = api(async (request) => json(await reviewGate(await visitorOf(request), request.nextUrl.searchParams.get('book') ?? '')));
