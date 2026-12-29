import { ApiError } from '@/lib/server/errors';
import { api, json } from '@/lib/server/http';
import { PINCODE_PROBLEM, placeOf } from '@/lib/server/pincodes';

/* Fills in the city and state of an address form. */
export const GET = api(async (request) => {
  const place = placeOf(request.nextUrl.searchParams.get('pincode') ?? '');
  if (!place) throw new ApiError('bad_pincode', PINCODE_PROBLEM, 404, undefined, { pincode: PINCODE_PROBLEM });
  return json(place);
});
