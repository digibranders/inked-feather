import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { localMail, readLocalMail } from '@/lib/server/mail';

export const metadata: Metadata = { title: 'Test inbox' };
export const dynamic = 'force-dynamic';

/* Emails the shop would have sent. Exists only on this computer. */
export default async function MailPage() {
  if (!localMail()) notFound();
  const mail = await readLocalMail();
  return (
    <main className="mail">
      <h1>Test inbox</h1>
      <p>Emails that would have been sent. This page exists only on this computer.</p>
      {mail.length === 0 && <p>Nothing has been sent yet.</p>}
      {mail.map((m) => (
        <article key={`${m.at}${m.to}`}>
          <h2>{m.subject}</h2>
          <small>To {m.to} · {new Date(m.at).toLocaleString('en-IN')}</small>
          <pre>{m.text}</pre>
        </article>
      ))}
    </main>
  );
}
