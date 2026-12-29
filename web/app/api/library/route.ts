import { visitorOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';
import { ebookLink, listLibrary } from '@/lib/server/library';

export const GET = api(async (request) => json(await listLibrary(await visitorOf(request))));
/* Asks for a download link. It works for a few minutes, for this account only. */
export const POST = api(async (request) => json(await ebookLink(await visitorOf(request), await readBody(request))));
