/* Big files. Vercel refuses a request over 4.5 MB, so the browser sends such a file straight to the online storage through a
   signed link, then tells us. It counts for nothing until we have opened it here and seen what it is. */
import { and, eq } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { files } from '../../db/schema.ts';
import { ApiError } from './errors.ts';
import { FILE_KINDS, clearLeftovers, keepUpload, type FileKind, type KeptFile } from './files.ts';
import { deleteFile, openFile, storesOnline, uploadLink } from './storage.ts';

const MB = 1024 * 1024;
export const MANUSCRIPT_MOST = 15 * MB;
const MOST = { ...FILE_KINDS, manuscript: MANUSCRIPT_MOST } as const;
type Purpose = keyof typeof MOST;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/* Null means there is no online storage, so the file comes to this server as before. */
export async function startUpload(purpose: Purpose, size: number): Promise<{ id: string; url: string } | null> {
  if (!Number.isInteger(size) || size < 1) throw new ApiError('bad_request', 'The request could not be read.', 400);
  if (size > MOST[purpose]) throw new ApiError('too_large', `That file is over ${MOST[purpose] / MB} MB.`, 413);
  if (!storesOnline()) return null;
  await clearLeftovers();
  const id = crypto.randomUUID();
  const storageKey = `${id}.part`;
  const url = uploadLink(storageKey, size);
  /* Written down first, so a file that is sent and then forgotten is still found and cleared. */
  await database().insert(files).values({ id, kind: 'upload', name: purpose, storageKey, mime: 'application/octet-stream', bytes: size, private: true });
  return { id, url };
}

export async function openUpload(purpose: Purpose, id: string): Promise<Buffer> {
  const [sent] = ID.test(id) ? await database().select().from(files).where(and(eq(files.id, id), eq(files.kind, 'upload'), eq(files.name, purpose))) : [];
  const bytes = sent ? await openFile(sent.storageKey).catch((error: unknown) => { console.error(`Upload ${id} could not be opened:`, error); return null; }) : null;
  if (!bytes || bytes.length !== sent?.bytes) throw new ApiError('no_file', 'The file did not arrive. Choose it again.', 409);
  return bytes;
}

/* What could not be deleted from the storage does no harm there, so it never undoes what was just saved. */
export async function dropUpload(id: string): Promise<void> {
  const [gone] = await database().delete(files).where(and(eq(files.id, id), eq(files.kind, 'upload'))).returning({ key: files.storageKey });
  if (gone) await deleteFile(gone.key).catch((error: unknown) => console.error(`Upload ${id} could not be deleted:`, error));
}

export async function finishUpload(kind: FileKind, { id, name }: { id: string; name: string }): Promise<KeptFile> {
  const bytes = await openUpload(kind, id);
  try {
    return await keepUpload(kind, name, bytes);
  } finally {
    await dropUpload(id);
  }
}
