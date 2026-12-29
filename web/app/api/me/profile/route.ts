import { getProfile, rememberDetails, updateProfile } from '@/lib/server/customer-profile';
import { customerOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';

export const GET = api(async (request) => json(await getProfile((await customerOf(request)).userId)));
export const PUT = api(async (request) => json(await updateProfile((await customerOf(request)).userId, await readBody(request))));
/* After an order, when the buyer asked for their details to be kept. */
export const POST = api(async (request) => json(await rememberDetails((await customerOf(request)).userId, await readBody(request))));
