import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';
import { STAFF_COOKIE } from '@/lib/server/http';
import { adminState, asScript } from '@/lib/server/catalogue-state';
import { staffFromToken, type StaffMember } from '@/lib/server/staff-auth';

export const dynamic = 'force-dynamic';

const FOLDER = join(process.cwd(), 'admin-files');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
};
const HEADERS = { 'Cache-Control': 'private, no-store' };

/* Tells the admin who is signed in and everything that is saved. */
async function sessionScript(person: StaffMember): Promise<string> {
  const { id, name, email, role, authorId } = person;
  return `${asScript('IFSession', { id, name, email, role, authorId })}\n${asScript('IFServer', await adminState(person))}`;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  const { path = [] } = await params;
  const page = path.length === 0;
  let person: StaffMember | null = null;
  try {
    person = await staffFromToken(request.cookies.get(STAFF_COOKIE)?.value);
  } catch (error) {
    /* When the database cannot be reached, the admin stays shut. */
    console.error('The admin could not check who is signed in:', error);
    return new Response('The admin is not available right now. Please try again in a moment.', { status: 503, headers: HEADERS });
  }
  if (!person) {
    return page ? NextResponse.redirect(new URL('/staff/sign-in', request.url), { headers: HEADERS }) : new Response('Sign in first', { status: 401, headers: HEADERS });
  }

  const name = page ? 'index.html' : path.join('/');
  if (name === 'session.js') return new Response(await sessionScript(person), { headers: { ...HEADERS, 'Content-Type': TYPES['.js'] ?? '' } });
  /* Only names that are really in the folder are served, so "../" can never reach anything else. */
  const known = await readdir(FOLDER, { recursive: true });
  const type = TYPES[extname(name)];
  if (!type || !known.includes(name)) return new Response('Not found', { status: 404, headers: HEADERS });
  return new Response(new Uint8Array(await readFile(join(FOLDER, name))), { headers: { ...HEADERS, 'Content-Type': type } });
}
