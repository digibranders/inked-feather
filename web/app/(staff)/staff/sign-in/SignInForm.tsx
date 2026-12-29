'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';

interface Problem {
  message: string;
  retryIn?: number;
}

interface Answer {
  resendIn?: number;
  secondStep?: boolean;
  setup?: { key: string; picture: string } | null;
}

async function send(path: string, body?: Record<string, string>): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch {
    throw { message: 'We could not reach the server. Check your connection and try again.' } satisfies Problem;
  }
  const answer = (await response.json().catch(() => ({}))) as Answer & { error?: Problem };
  if (!response.ok) throw answer.error ?? { message: 'Something went wrong. Please try again.' };
  return answer;
}

interface SignInOptions {
  showLocalMail: boolean;
  withPassword: boolean;
  startAtSecond: boolean;
}

export default function SignInForm({ showLocalMail, withPassword, startAtSecond }: SignInOptions) {
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'second'>(startAtSecond ? 'second' : 'email');
  const [usePassword, setUsePassword] = useState(withPassword);
  const [setup, setSetup] = useState<Answer['setup']>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => { field.current?.focus(); }, [step]);
  useEffect(() => {
    if (step !== 'second') return;
    send('/api/staff/second-step').then((answer) => setSetup(answer.setup ?? null), () => setStep('email'));
  }, [step]);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function attempt(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (problem) {
      const { message, retryIn } = problem as Problem;
      setError(message);
      if (retryIn) setWait(retryIn);
      setBusy(false);
      field.current?.focus();
    }
  }

  const askForCode = () => attempt(async () => {
    const { resendIn = 30 } = await send('/api/staff/code', { email });
    setWait(resendIn);
    setStep('code');
    setBusy(false);
  });

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (step === 'email' && !usePassword) { void askForCode(); return; }
    const form = new FormData(event.currentTarget);
    const typed = (name: string): string => String(form.get(name) ?? '');
    void attempt(async () => {
      const { secondStep } = step === 'email' ? await send('/api/staff/password', { email, password: typed('password') })
        : step === 'second' ? await send('/api/staff/second-step', { code: typed('code') })
          : await send('/api/staff/session', { email, code: typed('code') });
      if (secondStep) {
        setStep('second');
        setBusy(false);
      } else window.location.assign('/admin');
    });
  }

  const describe = error ? { 'aria-invalid': true, 'aria-describedby': 'signin-error' } : {};
  return (
    <div className="signin-card">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local logo gains nothing from the image service */}
      <img src="/assets/logo-feather.webp" alt="" width={40} height={40} />
      <h1>{step === 'second' ? 'Two-step sign-in' : 'Sign in to Inked Feather'}</h1>
      {step === 'email' && <p>{usePassword ? 'For staff and authors.' : 'For staff and authors. We will email you a code.'}</p>}
      {step === 'code' && <p>If <strong>{email}</strong> is on the team, a 6-digit code is on its way. It works for 5 minutes.</p>}
      {step === 'second' && !setup && <p>Enter the code from your authenticator app.</p>}
      {step === 'second' && setup && (
        <>
          <p>An owner has turned this on for your account. Scan this with an authenticator app, such as Google Authenticator, then enter the code it shows.</p>
          <div className="qr" role="img" aria-label="Picture to scan with your authenticator app" dangerouslySetInnerHTML={{ __html: setup.picture }} />
          <p>Cannot scan it? Type this key into the app: <strong>{setup.key.match(/.{1,4}/g)?.join(' ')}</strong></p>
        </>
      )}
      <form className="signin-form" onSubmit={submit} noValidate>
        {step === 'email' ? (
          <label>Work email
            <input key="email" ref={field} type="email" name="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} {...describe} />
          </label>
        ) : (
          <label>6-digit code
            <input key={step} ref={field} className="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...describe} />
          </label>
        )}
        {step === 'email' && usePassword && (
          <label>Password
            <input type="password" name="password" autoComplete="current-password" maxLength={200} {...describe} />
          </label>
        )}
        <p id="signin-error" className="error" role="alert" hidden={!error}>{error}</p>
        <button type="submit" className="signin-main" disabled={busy}>{step === 'email' && !usePassword ? 'Send code' : 'Sign in'}</button>
        {step === 'email' && withPassword && (
          <div className="signin-links">
            <button type="button" onClick={() => { setUsePassword(!usePassword); setError(''); }}>{usePassword ? 'Email me a code instead' : 'Use a password instead'}</button>
          </div>
        )}
        {step === 'code' && (
          <div className="signin-links">
            <button type="button" onClick={() => { setStep('email'); setError(''); }}>Use another email</button>
            <button type="button" disabled={busy || wait > 0} onClick={() => void askForCode()}>{wait > 0 ? `Send again in ${wait}s` : 'Send again'}</button>
          </div>
        )}
      </form>
      {showLocalMail && step === 'code' && <p style={{ marginTop: 16 }}>On this computer, emails are not really sent. <a href="/dev/mail" target="_blank" rel="noopener">Open the test inbox</a></p>}
    </div>
  );
}
