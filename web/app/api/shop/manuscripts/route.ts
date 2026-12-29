import { ApiError } from '@/lib/server/errors';
import { addressOf, api, json, readBytes } from '@/lib/server/http';
import { receiveManuscript } from '@/lib/server/submissions';
import { MANUSCRIPT_MOST } from '@/lib/server/uploads';

const FORM_WORDS = 64 * 1024;

export const POST = api(async (request) => {
  /* Read up to the limit first, so a huge upload is dropped before it is taken apart. */
  const bytes = await readBytes(request, MANUSCRIPT_MOST + FORM_WORDS);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(bytes), { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData();
  } catch {
    throw new ApiError('bad_request', 'The form could not be read.', 400);
  }
  const file = form.get('file');
  const fields = Object.fromEntries([...form].filter(([name]) => name !== 'file'));
  return json(await receiveManuscript(fields, file instanceof File ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0), addressOf(request)));
});
