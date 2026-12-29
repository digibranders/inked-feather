import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { createReview, reviewsOf } from '@/lib/server/reviews';

export const GET = api(async (request) => json(await reviewsOf(request.nextUrl.searchParams.get('book') ?? '')));
export const POST = api(async (request) => json(await createReview(await visitorOf(request), await readBody(request))));
