import { z } from 'zod';
import { ApiError } from '@/lib/server/errors';
import { addressOf, api, json, readBody } from '@/lib/server/http';
import { requestStaffCode } from '@/lib/server/staff-auth';

const Body = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) });

export const POST = api(async (request) => {
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('bad_email', 'Enter an email such as name@example.com.', 422);
  return json(await requestStaffCode(body.data.email, addressOf(request)));
});
