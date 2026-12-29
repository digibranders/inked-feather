import { removeAddress, saveAddress } from '@/lib/server/customer-profile';
import { customerOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';

export const POST = api(async (request) => json(await saveAddress((await customerOf(request)).userId, await readBody(request))));
export const DELETE = api(async (request) => json(await removeAddress((await customerOf(request)).userId, request.nextUrl.searchParams.get('id') ?? '')));
