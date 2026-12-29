import { api, json, signedInStaff } from '@/lib/server/http';
import { visitReport } from '@/lib/server/page-views';

export const GET = api(async (request) => {
  const query = request.nextUrl.searchParams;
  return json(await visitReport(await signedInStaff(request), { from: query.get('from') ?? '', to: query.get('to') ?? '', group: query.get('group') }));
});
