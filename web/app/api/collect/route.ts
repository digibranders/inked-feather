import { addressOf, api, readBody } from '@/lib/server/http';
import { flooding, recordView } from '@/lib/server/page-views';

/* One page view from the shop. The answer is always the same, so it says nothing about what was kept. */
export const POST = api(async (request) => {
  if (!flooding(addressOf(request))) await recordView(await readBody(request), { agent: request.headers.get('user-agent') ?? '', country: request.headers.get('x-vercel-ip-country') });
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
});
