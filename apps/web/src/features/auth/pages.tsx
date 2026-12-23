import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, SelectField, TextField } from '../../shared/ui';
import { ApiError, describeError } from '../../shared/api';
import type { AccountType } from '../../entities/user';
import { AuthLayout } from './AuthLayout';
import { completeTwoFactor, confirmReset, login, register, requestReset, verifyEmail } from './api';

const MIN_PASSWORD = 10; // ADR-008

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/projects';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<string>();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try {
      const c = await login(email.trim(), password);
      if (c) { setChallenge(c.challenge); setPassword(''); return; }
      void navigate(from, { replace: true });
    } catch (err) {
      // One message for every failed login, as the server does (no account enumeration).
      setError(err instanceof ApiError && err.status === 401 ? 'Email or password is incorrect, or the account is locked. Try again in a few minutes.' : describeError(err));
    } finally { setBusy(false); }
  }
  if (challenge) return <TwoFactorStep challenge={challenge} onDone={() => void navigate(from, { replace: true })} onRestart={() => setChallenge(undefined)} />;
  return (
    <AuthLayout title="Sign in" footer={<>New to HouseVision? <Link to="/register">Create an account</Link></>}>
      <form onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
        <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
        <Button type="submit" busy={busy}>Sign in</Button>
        <p><Link to="/forgot-password">Forgot your password?</Link></p>
      </form>
    </AuthLayout>
  );
}

/** Second sign-in step: a code from the authenticator app, or a recovery code (FR-IDN-21). */
function TwoFactorStep({ challenge, onDone, onRestart }: { challenge: string; onDone: () => void; onRestart: () => void }) {
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try {
      await completeTwoFactor(challenge, code.replace(/\s/g, recovery ? ' ' : ''));
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That code did not work. Check the newest code in your app; after a few tries, start again.' : describeError(err));
      setCode('');
    } finally { setBusy(false); }
  }
  return (
    <AuthLayout title="Two-factor sign-in" footer={<Button variant="link" onClick={onRestart}>Start again</Button>}>
      <form onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        {recovery
          ? <TextField label="Recovery code" hint="One of the codes you saved when you turned on two-factor. Each works once." autoComplete="off" required value={code} onChange={e => setCode(e.target.value)} />
          : <TextField label="Code from your authenticator app" hint="6 digits" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus value={code} onChange={e => setCode(e.target.value)} />}
        <Button type="submit" busy={busy} disabled={code.trim().length < 6}>Sign in</Button>
        <p><Button variant="link" type="button" onClick={() => { setRecovery(!recovery); setCode(''); setError(undefined); }}>
          {recovery ? 'Use a code from the app' : 'Use a recovery code instead'}
        </Button></p>
      </form>
    </AuthLayout>
  );
}

const ACCOUNT_TYPES: { value: AccountType; label: string }[] = [
  { value: 'homeowner', label: 'Homeowner' }, { value: 'architect', label: 'Architect' },
  { value: 'designer', label: 'Interior designer' }, { value: 'technician', label: 'Technician' },
];

export function RegisterPage() {
  const [v, setV] = useState({ name: '', email: '', password: '', accountType: 'homeowner' as AccountType, acceptTerms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!v.name.trim()) local.name = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) local.email = 'Enter a valid email address';
    if (v.password.length < MIN_PASSWORD) local.password = `Use at least ${MIN_PASSWORD} characters`;
    if (!v.acceptTerms) local.acceptTerms = 'Accept the terms to continue';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true); setError(undefined);
    try {
      await register({ ...v, name: v.name.trim(), email: v.email.trim(), acceptTerms: true });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.problem.errors?.length) setErrors(Object.fromEntries(err.problem.errors.map(x => [x.path.replace(/^\//, ''), x.message])));
      else setError(describeError(err));
    } finally { setBusy(false); }
  }
  if (done) {
    return (
      <AuthLayout title="Check your email" footer={<Link to="/login">Back to sign in</Link>}>
        <Alert tone="success">If the address can be used, we have sent a link to verify it. The link is valid for 24 hours.</Alert>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Create your account" footer={<>Already registered? <Link to="/login">Sign in</Link></>}>
      <form onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <TextField label="Full name" autoComplete="name" value={v.name} error={errors.name} onChange={e => setV({ ...v, name: e.target.value })} />
        <TextField label="Email" type="email" autoComplete="email" value={v.email} error={errors.email} onChange={e => setV({ ...v, email: e.target.value })} />
        <TextField label="Password" type="password" autoComplete="new-password" value={v.password} error={errors.password}
          hint={`At least ${MIN_PASSWORD} characters`} onChange={e => setV({ ...v, password: e.target.value })} />
        <SelectField label="I am a" value={v.accountType} options={ACCOUNT_TYPES} onChange={e => setV({ ...v, accountType: e.target.value as AccountType })} />
        <div className="field checkbox">
          <label><input type="checkbox" checked={v.acceptTerms} onChange={e => setV({ ...v, acceptTerms: e.target.checked })}
            aria-invalid={errors.acceptTerms ? true : undefined} /> I accept the terms of use and privacy notice</label>
          {errors.acceptTerms && <p className="error">{errors.acceptTerms}</p>}
        </div>
        <Button type="submit" busy={busy}>Create account</Button>
      </form>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const token = useSearchParams()[0].get('token');
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token ? 'working' : 'failed');
  const started = useRef(false); // single-use token: never post it twice (React strict mode runs effects twice)
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    verifyEmail(token).then(() => setState('done'), () => setState('failed'));
  }, [token]);
  return (
    <AuthLayout title="Verify email" footer={<Link to="/login">Go to sign in</Link>}>
      {state === 'working' && <p role="status">Verifying…</p>}
      {state === 'done' && <Alert tone="success">Your email is verified. You can now create projects.</Alert>}
      {state === 'failed' && <Alert>This link is invalid or has expired. Sign in to ask for a new one.</Alert>}
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(e: FormEvent) {
    e.preventDefault();
    try { await requestReset(email.trim()); setSent(true); } catch (err) { setError(describeError(err)); }
  }
  return (
    <AuthLayout title="Reset your password" footer={<Link to="/login">Back to sign in</Link>}>
      {sent
        ? <Alert tone="success">If an account uses that address, we have sent a reset link. It is valid for 30 minutes.</Alert>
        : (
          <form onSubmit={submit} noValidate>
            {error && <Alert>{error}</Alert>}
            <TextField label="Email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} />
            <Button type="submit">Send reset link</Button>
          </form>
        )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const token = useSearchParams()[0].get('token') ?? '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) { setError(`Use at least ${MIN_PASSWORD} characters`); return; }
    try { await confirmReset(token, password); setDone(true); } catch (err) { setError(describeError(err)); }
  }
  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/login">Back to sign in</Link>}>
      {done
        ? <Alert tone="success">Your password is changed and you are signed out everywhere. Sign in with the new password.</Alert>
        : (
          <form onSubmit={submit} noValidate>
            {error && <Alert>{error}</Alert>}
            <TextField label="New password" type="password" autoComplete="new-password" hint={`At least ${MIN_PASSWORD} characters`}
              value={password} onChange={e => setPassword(e.target.value)} />
            <Button type="submit">Set password</Button>
          </form>
        )}
    </AuthLayout>
  );
}
