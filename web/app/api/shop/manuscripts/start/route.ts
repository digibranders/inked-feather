import { addressOf, api, json, readBody } from '@/lib/server/http';
import { startManuscript } from '@/lib/server/submissions';

export const POST = api(async (request) => json({ link: await startManuscript(await readBody(request), addressOf(request)) }));
