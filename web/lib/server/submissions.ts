/* Manuscripts writers send in from the shop. The file is private: it is only ever handed to staff who may read manuscripts. */
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { notices, submissions } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import { countOnly, tidyEmail, type Tx } from './customer-auth.ts';
import { EMAIL_PROBLEM, refuse, type Fields } from './customer-details.ts';
import { sendWaitingNotices } from './customer-notices.ts';
import { alertShop } from './staff-alerts.ts';
import { ApiError } from './errors.ts';
import { can, type StaffMember } from './staff-auth.ts';
import { deleteFile, openFile, storeFile } from './storage.ts';
import { MANUSCRIPT_MOST, dropUpload, openUpload, startUpload } from './uploads.ts';
import { readZip } from './zip.ts';

type Status = typeof submissions.$inferSelect['status'];
export const GENRES = ['Fiction', 'Non-fiction', 'Poetry', 'Children', 'Something else'];
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const;

/* Judged by what is inside, never by the name. A Word file is a zip with a document in it. */
function kindOf(file: Buffer): keyof typeof MIME | null {
  if (file.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  try {
    const names = new Set(readZip(file).map((e) => e.name));
    return names.has('[Content_Types].xml') && names.has('word/document.xml') ? 'docx' : null;
  } catch { return null; }
}

const text = z.string().trim().catch('');
const Script = z.object({ name: text, email: text, title: text, genre: text, words: text, synopsis: text, upload: text });
const between = (value: string, least: number, most: number): boolean => value.length >= least && value.length <= most;

/* A big file is sent ahead of its form. Anyone can ask, so asking is counted and limited like everything else strangers do. */
export async function startManuscript(input: unknown, ip: string): Promise<{ id: string; url: string } | null> {
  const { email: typed, size } = z.object({ email: text, size: z.number().catch(0) }).parse(input);
  const email = tidyEmail(typed);
  if (!email) refuse({ email: EMAIL_PROBLEM });
  await database().transaction((tx) => countOnly(tx, `manuscript-file:${email}`, ip));
  return startUpload('manuscript', size);
}

/* The file comes with the form, or was sent ahead and is named in it. One sent ahead is kept until the form is right. */
export async function receiveManuscript(input: unknown, attached: Buffer, ip: string): Promise<{ id: string }> {
  const m = Script.parse(input);
  const file = m.upload ? await openUpload('manuscript', m.upload) : attached;
  const email = tidyEmail(m.email);
  const words = Number(m.words.replace(/[,\s]/g, '') || Number.NaN);
  const kind = file.length > MANUSCRIPT_MOST ? null : kindOf(file);
  const fields: Fields = {};
  if (!between(m.name, 2, 80)) fields.name = 'Enter your name.';
  if (!email) fields.email = EMAIL_PROBLEM;
  if (!between(m.title, 1, 120)) fields.title = 'Enter the title of your manuscript.';
  if (!GENRES.includes(m.genre)) fields.genre = 'Choose what kind of book it is.';
  if (!Number.isInteger(words) || words < 100 || words > 1_000_000) fields.words = 'Enter about how many words it has, from 100.';
  if (!between(m.synopsis, 30, 2000)) fields.synopsis = 'Tell us what it is about (30 to 2000 characters).';
  if (!kind) fields.file = file.length > MANUSCRIPT_MOST ? 'That file is over 15 MB.' : 'Attach your manuscript as a PDF or a Word file (.docx).';
  refuse(fields);
  if (!kind) throw new Error('The file was checked above');

  const fileKey = `${crypto.randomUUID()}.${kind}`;
  let kept = false;
  try {
    const id = await database().transaction(async (tx) => {
      await countOnly(tx, `manuscript:${email}`, ip);
      await storeFile(fileKey, file);
      kept = true;
      const [made] = await tx.insert(submissions).values({ name: m.name, email, title: m.title, genre: m.genre, words, synopsis: m.synopsis, fileKey, fileMime: MIME[kind], fileBytes: file.length }).returning({ id: submissions.id });
      if (!made) throw new Error('The manuscript could not be saved');
      await writeTo(tx, { email, name: m.name }, 'manuscript_received', `We have your manuscript, ${m.title}`, `Thank you for sending us ${m.title}. Its number is ${made.id}.\n\nWe will write to you when we have read it.`);
      await alertShop(tx, 'staff_manuscript', { subject: `New manuscript: ${m.title}`, lines: [`${m.title}, by ${m.name}`], page: 'submissions' });
      return made.id;
    });
    if (m.upload) await dropUpload(m.upload);
    await sendWaitingNotices();
    return { id };
  } catch (error) {
    if (kept) await removeUnlessSaved(fileKey);
    throw error;
  }
}
async function removeUnlessSaved(fileKey: string): Promise<void> {
  const [saved] = await database().select({ id: submissions.id }).from(submissions).where(eq(submissions.fileKey, fileKey));
  if (!saved) await deleteFile(fileKey);
}

const writeTo = async (tx: Tx, to: { email: string; name: string }, template: string, subject: string, body: string): Promise<void> => {
  await tx.insert(notices).values({ channel: 'email', recipient: to.email, template, subject, body: `Hello ${to.name.split(' ')[0]},\n\n${body}\n\nInked Feather` });
};

/* ---- for staff ---- */
export interface AdminSubmission { id: string; name: string; email: string; title: string; genre: string; words: number; synopsis: string; status: Status; note: string; at: string; size: number; kind: 'PDF' | 'Word' }
export async function adminSubmissions(person: StaffMember, db: ReturnType<typeof database> | Tx = database()): Promise<AdminSubmission[]> {
  if (!can(person, 'submissions')) return [];
  return (await db.select().from(submissions).orderBy(desc(submissions.createdAt)).limit(300)).map((s) => ({
    id: s.id, name: s.name, email: s.email, title: s.title, genre: s.genre, words: s.words, synopsis: s.synopsis, status: s.status, note: s.note, at: s.createdAt.toISOString(), size: s.fileBytes, kind: s.fileMime === MIME.pdf ? 'PDF' : 'Word',
  }));
}

export async function openManuscript(person: StaffMember, id: string): Promise<{ bytes: Buffer; mime: string; filename: string }> {
  if (!can(person, 'submissions')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  const [found] = await database().select().from(submissions).where(eq(submissions.id, id));
  if (!found) throw new ApiError('not_found', 'We could not find that manuscript.', 404);
  const name = found.title.replace(/[^\p{L}\p{N} ._'’-]+/gu, '').trim() || found.id;
  return { bytes: await openFile(found.fileKey), mime: found.fileMime, filename: `${name}.${found.fileKey.split('.').at(-1)}` };
}

export const DecisionInput = z.object({ status: z.enum(['reading', 'offer', 'declined'], 'Choose what happens next'), note: z.string().trim().max(1000, 'Keep the note under 1000 characters').default('') });
const DONE = { reading: 'Started reading a manuscript', offer: 'Made an offer on a manuscript', declined: 'Declined a manuscript' } as const;
/* The writer is emailed the note with an offer or a refusal. Starting to read is only for us. */
export async function decideManuscript(id: string, { status, note }: z.infer<typeof DecisionInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const [script] = await tx.select().from(submissions).where(eq(submissions.id, id)).for('update');
    if (!script) throw new ApiError('not_found', 'We could not find that manuscript.', 404);
    if (script.status === 'offer' || script.status === 'declined' || script.status === status) throw new ApiError('wrong_step', script.status === status ? 'That is already saved.' : 'This submission is already closed.', 409);
    if (status !== 'reading' && note.length < 5) throw new ApiError('invalid', 'Write a short note to the writer. It is emailed to them.', 422);
    await tx.update(submissions).set({ status, note: status === 'reading' ? script.note : note, staffId: person.id }).where(eq(submissions.id, id));
    if (status !== 'reading') await writeTo(tx, script, 'manuscript_decision', `About your manuscript, ${script.title}`, note);
    await logActivity(tx, person, DONE[status], script.title);
  });
  await sendWaitingNotices();
}
