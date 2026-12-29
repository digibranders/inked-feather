import { z } from 'zod';
import { keepFavourite, mergeFavourites } from '@/lib/server/customer-profile';
import { customerOf } from '@/lib/server/customer-request';
import { ApiError } from '@/lib/server/errors';
import { api, json, readBody } from '@/lib/server/http';

const Body = z.union([z.object({ bookId: z.string().max(200), keep: z.boolean() }), z.object({ add: z.array(z.string().max(200)).max(500) })]);

export const POST = api(async (request) => {
  const { userId } = await customerOf(request);
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('bad_request', 'The request could not be read.');
  return json({ favourites: 'add' in body.data ? await mergeFavourites(userId, body.data.add) : await keepFavourite(userId, body.data.bookId, body.data.keep) });
});
