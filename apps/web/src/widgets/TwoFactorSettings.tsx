import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import type { User } from '../entities/user';
import { disable, enable, newRecoveryCodes, startSetup } from '../features/two-factor/api';
import { ApiError, describeError } from '../shared/api';
import { Alert, Button, Card, TextField } from '../shared/ui';

const fieldError = (e: unknown, path: string) => (e instanceof ApiError ? e.fieldErrors[path] : undefined);
const generalError = (e: unknown) => (e && !(e instanceof ApiError && e.problem.errors?.length) ? describeError(e) : undefined);

/** Two-factor sign-in with an authenticator app (FR-IDN-21); required for admin roles to work (FR-ADM-02, ADR-024). */
export function TwoFactorSettings({ me }: { me: User }) {
  const qc = useQueryClient();
  const tf = me.twoFactor ?? { enabled: false, required: false, sessionVerified: false, recoveryCodesLeft: 0 };
  const [mode, setMode] = useState<'idle' | 'setup' | 'disable' | 'codes'>('idle');
  const [codes, setCodes] = useState<string[]>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });

  return (
    <Card>
      <h2>Two-factor sign-in</h2>
      <p>
        {tf.enabled
          ? <><span className="badge badge-ok">On</span> Signing in needs your password and a code from your authenticator app. {tf.recoveryCodesLeft} recovery {tf.recoveryCodesLeft === 1 ? 'code' : 'codes'} left.</>
          : <><span className="badge badge-warn">Off</span> Add a second step to signing in: a code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</>}
      </p>
      {tf.required && !tf.enabled && <Alert tone="warning" title="Needed for your admin roles">Your admin roles work only after you turn on two-factor sign-in.</Alert>}
      {tf.required && tf.enabled && !tf.sessionVerified && <Alert tone="info">This session was signed in before two-factor was on here. Sign out and in again to use your admin roles.</Alert>}
      {codes && <RecoveryCodes codes={codes} onDone={() => { setCodes(undefined); setMode('idle'); }} />}
      {!codes && mode === 'idle' && (
        <div className="actions">
          {!tf.enabled && <Button onClick={() => setMode('setup')}>Turn on two-factor sign-in</Button>}
          {tf.enabled && <Button variant="secondary" onClick={() => setMode('codes')}>New recovery codes</Button>}
          {tf.enabled && <Button variant="danger" onClick={() => setMode('disable')}>Turn off</Button>}
        </div>
      )}
      {!codes && mode === 'setup' && <Setup onCancel={() => setMode('idle')} onEnabled={c => { setCodes(c); void refresh(); }} />}
      {!codes && mode === 'codes' && <Regenerate onCancel={() => setMode('idle')} onDone={c => { setCodes(c); void refresh(); }} />}
      {!codes && mode === 'disable' && <Disable required={tf.required} onCancel={() => setMode('idle')} onDone={() => { setMode('idle'); void refresh(); }} />}
    </Card>
  );
}

function Setup({ onCancel, onEnabled }: { onCancel: () => void; onEnabled: (codes: string[]) => void }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string }>();
  const [qr, setQr] = useState<string>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!setup) return;
    let live = true;
    QRCode.toString(setup.otpauthUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(svg => { if (live) setQr(svg); }, () => setQr(undefined));
    return () => { live = false; };
  }, [setup]);
  const run = async (e: FormEvent, f: () => Promise<void>) => {
    e.preventDefault(); setBusy(true); setError(undefined);
    try { await f(); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  if (!setup) return (
    <form className="inline-form" onSubmit={e => void run(e, async () => setSetup(await startSetup(password)))}>
      {generalError(error) && <Alert>{generalError(error)}</Alert>}
      <TextField label="Your password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} error={fieldError(error, '/password')} />
      <div className="actions"><Button type="submit" busy={busy} disabled={!password}>Continue</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
  return (
    <form className="inline-form" onSubmit={e => void run(e, async () => onEnabled(await enable(code.replace(/\s/g, ''))))}>
      <ol className="steps">
        <li>In your authenticator app, add an account and scan this code.
          {qr ? <div className="qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
          <p className="hint">Cannot scan? Type this key instead: <code className="secret">{setup.secret.match(/.{1,4}/g)!.join(' ')}</code></p>
        </li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      {generalError(error) && <Alert>{generalError(error)}</Alert>}
      <TextField label="Code from the app" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={e => setCode(e.target.value)} error={fieldError(error, '/code')} />
      <div className="actions"><Button type="submit" busy={busy} disabled={code.replace(/\s/g, '').length !== 6}>Turn on</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

function Regenerate({ onCancel, onDone }: { onCancel: () => void; onDone: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(undefined);
    try { onDone(await newRecoveryCodes(code.replace(/\s/g, ''))); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <form className="inline-form" onSubmit={e => void submit(e)}>
      <p>New codes replace all the old ones.</p>
      {generalError(error) && <Alert>{generalError(error)}</Alert>}
      <TextField label="Code from the app" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={e => setCode(e.target.value)} error={fieldError(error, '/code')} />
      <div className="actions"><Button type="submit" busy={busy} disabled={code.replace(/\s/g, '').length !== 6}>Make new codes</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

function Disable({ required, onCancel, onDone }: { required: boolean; onCancel: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(undefined);
    try { await disable(password, code.trim()); onDone(); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <form className="inline-form" onSubmit={e => void submit(e)}>
      {required && <Alert tone="warning">Your admin roles stop working when two-factor sign-in is off.</Alert>}
      {generalError(error) && <Alert>{generalError(error)}</Alert>}
      <TextField label="Your password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} error={fieldError(error, '/password')} />
      <TextField label="Code from the app, or a recovery code" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} error={fieldError(error, '/code')} />
      <div className="actions"><Button type="submit" variant="danger" busy={busy} disabled={!password || code.trim().length < 6}>Turn off two-factor sign-in</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/** Shown once: the server keeps only hashes. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([`HouseVision recovery codes\nEach code works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'housevision-recovery-codes.txt' });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="inline-form">
      <Alert tone="success" title="Save your recovery codes">If you lose your phone, each of these codes lets you sign in once. They are shown only now.</Alert>
      <ul className="recovery-codes" aria-label="Recovery codes">{codes.map(c => <li key={c}><code>{c}</code></li>)}</ul>
      <div className="actions"><Button variant="secondary" onClick={download}>Download as a file</Button><Button onClick={onDone}>I have saved them</Button></div>
    </div>
  );
}
