/* Pictures and e-books sent from the admin. A file is judged by what it contains, never by its name. */
import { and, eq, isNull, lt } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { files } from '../../db/schema.ts';
import type { Tx } from './catalogue-state.ts';
import { ApiError } from './errors.ts';
import { deleteFile, storeFile } from './storage.ts';

const MB = 1024 * 1024;
export const FILE_KINDS = { cover: 8 * MB, backdrop: 8 * MB, photo: 8 * MB, ebook: 50 * MB } as const;
export type FileKind = keyof typeof FILE_KINDS;
export const isFileKind = (kind: string): kind is FileKind => Object.hasOwn(FILE_KINDS, kind);

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', epub: 'application/epub+zip', pdf: 'application/pdf' } as const;

/* The first bytes of a file say what it is. An EPUB is a zip whose first entry is "mimetype". */
export function sniff(kind: FileKind, bytes: Uint8Array): keyof typeof TYPES | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (from: number, to: number): string => b.subarray(from, to).toString('latin1');
  if (kind === 'ebook') {
    if (text(0, 5) === '%PDF-') return 'pdf';
    return b.length > 60 && b.readUInt32LE(0) === 0x04034b50 && text(30, 38) === 'mimetype' && text(38, 58) === 'application/epub+zip' ? 'epub' : null;
  }
  if (b.length <= 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' ? 'webp' : null;
}

export interface KeptFile { id: string; url: string; size: number; mime: string; name: string }
export async function keepUpload(kind: FileKind, name: string, bytes: Uint8Array): Promise<KeptFile> {
  if (bytes.byteLength > FILE_KINDS[kind]) throw new ApiError('too_large', `That file is over ${FILE_KINDS[kind] / MB} MB.`, 413);
  const type = sniff(kind, bytes);
  if (!type) throw new ApiError('wrong_type', kind === 'ebook' ? 'That file is not an EPUB or a PDF.' : 'That file is not a PNG, JPG or WebP picture.', 415);
  await clearLeftovers();
  const id = crypto.randomUUID();
  const storageKey = `${id}.${type}`;
  await storeFile(storageKey, bytes);
  const mime = TYPES[type];
  const clean = name.replace(/[^\p{L}\p{N} ._()'’-]+/gu, '').trim().slice(0, 120) || `file.${type}`;
  await database().insert(files).values({ id, kind, name: clean, storageKey, mime, bytes: bytes.byteLength, private: kind === 'ebook' });
  return { id, url: `/files/${id}`, size: bytes.byteLength, mime, name: clean };
}

/* A file uploaded for a form that was never saved belongs to nothing. It goes after a day. */
export async function clearLeftovers(): Promise<void> {
  const old = await database().delete(files).where(and(isNull(files.bookId), eq(files.linked, false), lt(files.createdAt, new Date(Date.now() - 86_400_000)))).returning({ key: files.storageKey });
  await removeStored(old.map((f) => f.key));
}

const FILE_URL = /^\/files\/([0-9a-f-]{36})$/;

/* Ties an uploaded file to what was just saved. Returns the storage keys no longer needed, to delete once the save is certain. */
export async function linkFile(tx: Tx, { kind, url, bookId, replaces }: { kind: FileKind; url: string; bookId: string | null; replaces?: string | null }): Promise<string[]> {
  if (url === replaces) return [];
  const id = FILE_URL.exec(url)?.[1];
  const [linked] = id ? await tx.update(files).set({ bookId, linked: true }).where(and(eq(files.id, id), eq(files.kind, kind), eq(files.linked, false))).returning({ id: files.id }) : [];
  if (!linked) throw new ApiError('no_file', 'That file is no longer here. Choose it again.', 409);
  return replaces ? unlinkFile(tx, replaces) : [];
}

export async function unlinkFile(tx: Tx, url: string): Promise<string[]> {
  const id = FILE_URL.exec(url)?.[1];
  if (!id) return [];
  return (await tx.delete(files).where(eq(files.id, id)).returning({ key: files.storageKey })).map((f) => f.key);
}

/* A leftover file does no harm, so a failed delete is logged and the save still stands. */
export const removeStored = async (keys: string[]): Promise<void> => {
  for (const key of keys) await deleteFile(key).catch((error: unknown) => console.error('A replaced file could not be deleted:', error));
};
