import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { STAFF_COOKIE } from '@/lib/server/http';
import { localMail } from '@/lib/server/mail';
import { passwordSignInOn, secondStepFor, staffFromToken, type StaffMember } from '@/lib/server/staff-auth';
import SignInForm from './SignInForm';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage() {
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  let person: StaffMember | null = null;
  let startAtSecond = false;
  try {
    person = await staffFromToken(token);
    startAtSecond = !person && Boolean(await secondStepFor(token));
  } catch (error) {
    console.error('The sign-in page could not reach the database:', error);
  }
  if (person) redirect('/admin');
  return <main className="signin"><SignInForm showLocalMail={localMail()} withPassword={passwordSignInOn()} startAtSecond={startAtSecond} /></main>;
}
