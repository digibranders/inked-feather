import { eq } from 'drizzle-orm';
import type { NextRequest } from 'next/server';
import { database } from '@/db/client';
import { files } from '@/db/schema';
import { STAFF_COOKIE, streamed } from '@/lib/server/http';
import { can, staffFromToken } from '@/lib/server/staff-auth';
import { openFile } from '@/lib/server/storage';

const missing = (): Response => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/* Pictures are for everyone. An e-book is only for staff who edit books, until customers can download what they bought. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return missing();
  try {
    const [file] = await database().select().from(files).where(eq(files.id, id));
    if (!file || file.kind === 'upload') return missing();
    if (file.private) {
      const person = await staffFromToken(request.cookies.get(STAFF_COOKIE)?.value);
      if (!person || !can(person, 'books.edit')) return missing();
    }
    return new Response(streamed(await openFile(file.storageKey)), {
      headers: {
        'Content-Type': file.mime,
        'Cache-Control': file.private ? 'private, no-store' : 'public, max-age=31536000, immutable',
        /* Vercel keeps a copy of a picture near visitors, so the storage is asked for it once and not on every visit. */
        ...(file.private ? {} : { 'Vercel-CDN-Cache-Control': 'public, max-age=31536000' }),
        ...(file.private ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` } : {}),
      },
    });
  } catch (error) {
    console.error(`File ${id} could not be sent:`, error);
    return new Response('The file is not available right now', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
