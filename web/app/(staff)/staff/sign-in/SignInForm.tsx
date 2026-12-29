'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';

interface Problem {
  code?: string;
  message: string;
  retryIn?: number;
}

/* 125 seconds is 2:05. */
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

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
  const [showPassword, setShowPassword] = useState(false);
  /* After too many wrong passwords: when the next try is allowed, and the seconds left until then. */
  const [lockedUntil, setLockedUntil] = useState(0);
  const [lockedFor, setLockedFor] = useState(0);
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

  useEffect(() => {
    if (!lockedUntil) return undefined;
    /* Counted from the clock, because a phone slows timers down while the page is hidden. */
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setLockedFor(left);
      if (!left) { setLockedUntil(0); setError(''); }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  async function attempt(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (problem) {
      const { code, message, retryIn } = problem as Problem;
      setError(message);
      if (retryIn && code === 'too_many') {
        setLockedFor(retryIn);
        setLockedUntil(Date.now() + retryIn * 1000);
      } else if (retryIn) setWait(retryIn);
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

  const passwordStep = step === 'email' && usePassword;
  const locked = passwordStep && lockedFor > 0;
  const message = locked ? 'Too many wrong tries. You can try again when the time below runs out.' : error;
  const describe = message ? { 'aria-invalid': true, 'aria-describedby': 'signin-error' } : {};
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
        {passwordStep && (
          <div className="signin-password">
            <label htmlFor="signin-password">Password</label>
            <input id="signin-password" type={showPassword ? 'text' : 'password'} name="password" autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={200} {...describe} />
            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-controls="signin-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}</button>
          </div>
        )}
        <p id="signin-error" className="error" role="alert" hidden={!message}>{message}</p>
        <button type="submit" className="signin-main" disabled={busy || locked}>{locked ? `Try again in ${clock(lockedFor)}` : step === 'email' && !usePassword ? 'Send code' : 'Sign in'}</button>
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
