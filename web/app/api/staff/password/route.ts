import { z } from 'zod';
import { ApiError } from '@/lib/server/errors';
import { addressOf, api, readBody, signInAnswer } from '@/lib/server/http';
import { verifyStaffPassword } from '@/lib/server/staff-auth';

const Body = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(1).max(200) });

export const POST = api(async (request) => {
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('bad_login', 'Enter your email and password.', 422);
  return signInAnswer(request, await verifyStaffPassword(body.data.email, body.data.password, addressOf(request)));
});
