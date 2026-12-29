import { revalidatePath } from 'next/cache';
import { after, type NextRequest } from 'next/server';
import { z } from 'zod';
import { runAdmin } from '@/lib/server/admin-routes';
import { adminState } from '@/lib/server/catalogue-state';
import { ApiError } from '@/lib/server/errors';
import { FILE_KINDS, isFileKind, keepUpload } from '@/lib/server/files';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { sheetHtml, staffPapers } from '@/lib/server/invoices';
import { queueStockAlerts } from '@/lib/server/reader-signals';
import { gstReport, salesReport } from '@/lib/server/reports';
import { openManuscript } from '@/lib/server/submissions';
import { finishUpload, startUpload } from '@/lib/server/uploads';
import { STAFF_COOKIE, api, fileAnswer, json, readBody, readBytes, signedInStaff } from '@/lib/server/http';
import { can, staffFromToken } from '@/lib/server/staff-auth';

const pathOf = (request: NextRequest): string[] => request.nextUrl.pathname.split('/').slice(3).map(decodeURIComponent);

/* Every change answers with the whole up-to-date picture, so the screen always shows what is really saved. */
const change = api(async (request) => {
  const person = await signedInStaff(request);
  const path = pathOf(request);
  await runAdmin(person, request.method, path, () => readBody(request));
  /* The shop's page titles and the sitemap are kept ready-made. A change to the catalogue makes them again. */
  if (['books', 'ebooks', 'authors', 'import'].includes(path[0] ?? '')) {
    revalidatePath('/', 'layout');
    revalidatePath('/sitemap.xml');
  }
  /* A book, a return or a cancelled order may put a sold-out book back on sale. */
  if (['books', 'import', 'stock-moves', 'warehouses', 'order-cancel', 'return-parcels', 'print-receipts'].includes(path[0] ?? '')) after(async () => { if (await queueStockAlerts()) await sendWaitingNotices(); });
  const still = await staffFromToken(request.cookies.get(STAFF_COOKIE)?.value);
  return json(still ? { state: await adminState(still) } : { signedOut: true });
});

/* The same picture without changing anything, so a screen left open shows new orders. Reports, invoices and manuscripts are fetched when opened. */
const look = api(async (request) => {
  const person = await signedInStaff(request);
  const [what = '', id = ''] = pathOf(request);
  const query = request.nextUrl.searchParams;
  if (what === 'state') return json({ state: await adminState(person) });
  if (what === 'sales') return json(await salesReport(person, { from: query.get('from') ?? '', to: query.get('to') ?? '', by: query.get('by') ?? '' }));
  if (what === 'gst') return json(await gstReport(person, query.get('month') ?? ''));
  if (what === 'papers' && id) return json({ sheets: (await staffPapers(person, id, query.get('kind') === 'credit')).map(sheetHtml).join('') });
  if (what === 'manuscripts' && id) return fileAnswer(await openManuscript(person, id));
  throw new ApiError('not_found', 'There is nothing at that address.', 404);
});

const StartInput = z.object({ size: z.number() });
const FinishInput = z.object({ id: z.string(), name: z.string().default('') });
/* A small file is the body itself. A big one is sent straight to the storage between "start" and "finish". */
const upload = api(async (request) => {
  const person = await signedInStaff(request);
  if (!can(person, 'books.edit')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  const kind = pathOf(request)[1] ?? '';
  if (!isFileKind(kind)) throw new ApiError('not_found', 'There is nothing at that address.', 404);
  const step = pathOf(request)[2];
  if (step === 'start') return json({ link: await startUpload(kind, StartInput.parse(await readBody(request)).size) });
  if (step === 'finish') return json(await finishUpload(kind, FinishInput.parse(await readBody(request))));
  if (step) throw new ApiError('not_found', 'There is nothing at that address.', 404);
  let name = '';
  try { name = decodeURIComponent(request.headers.get('x-file-name') ?? ''); } catch { /* an unreadable name is replaced by a plain one */ }
  return json(await keepUpload(kind, name, await readBytes(request, FILE_KINDS[kind])));
});

export const POST = (request: NextRequest): Promise<Response> => (pathOf(request)[0] === 'files' && pathOf(request).length > 1 ? upload(request) : change(request));
export { look as GET, change as PUT, change as PATCH, change as DELETE };
