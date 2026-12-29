import { visitorOf } from '@/lib/server/customer-request';
import { ApiError } from '@/lib/server/errors';
import { api, fileAnswer } from '@/lib/server/http';
import { openEbook } from '@/lib/server/library';

export const GET = api(async (request) => {
  const query = request.nextUrl.searchParams;
  let file: Awaited<ReturnType<typeof openEbook>>;
  try {
    file = await openEbook(await visitorOf(request), { book: query.get('book') ?? '', key: query.get('key') ?? '' });
  } catch (error) {
    /* Someone who opened an old link by itself is taken to their library, not shown a page of code. */
    if (error instanceof ApiError && request.headers.get('sec-fetch-mode') === 'navigate') return new Response(null, { status: 303, headers: { 'Location': '/library', 'Cache-Control': 'no-store' } });
    throw error;
  }
  return fileAnswer(file);
});
