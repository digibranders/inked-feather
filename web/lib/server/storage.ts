/* Where uploaded files are kept: a private folder on this computer for now. A live server needs online storage first. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from './errors.ts';

const KEY = /^[0-9a-f-]{36}\.(jpg|png|webp|epub|pdf|docx)$/;

function place(key: string): string {
  if (process.env.VERCEL) throw new ApiError('no_storage', 'File storage is not set up on this server yet.', 503);
  if (!KEY.test(key)) throw new Error('That is not a storage key');
  return join(/* turbopackIgnore: true */ process.env.FILES_FOLDER ?? join(process.cwd(), '.files'), key);
}

export async function storeFile(key: string, bytes: Uint8Array): Promise<void> {
  const path = place(key);
  await mkdir(/* turbopackIgnore: true */ join(path, '..'), { recursive: true });
  await writeFile(/* turbopackIgnore: true */ path, bytes, { flag: 'wx' });
}
export const openFile = (key: string): Promise<Buffer> => readFile(/* turbopackIgnore: true */ place(key));
export const deleteFile = (key: string): Promise<void> => rm(/* turbopackIgnore: true */ place(key), { force: true });
