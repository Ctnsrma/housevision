import { useState, type FormEvent } from 'react';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { PLATFORM_ROLES, ROLE_LABEL, searchUsers, setActive, setRoles, useAdminRefresh, type AdminUser } from '../../entities/admin';
import { useMe } from '../../entities/user';
import { describeError } from '../../shared/api';
import { resetForUser } from '../../features/two-factor/api';
import { dateTime, humanize } from '../../shared/lib/format';
import { Alert, Button, Card, Spinner, TextField } from '../../shared/ui';

/** Find accounts and switch them off or on (FR-ADM-19, 20); a Super Admin also manages admin roles (ROLES Matrix 4). */
export function UsersAdmin({ canManageRoles }: { canManageRoles: boolean }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const results = useQuery({ queryKey: ['admin', 'users', q], queryFn: () => searchUsers(q), enabled: q.length >= 2 });
  const submit = (e: FormEvent) => { e.preventDefault(); setQ(text.trim()); };
  return (
    <Card>
      <h2>Accounts</h2>
      <p className="hint">Account facts only. Admins do not see users' projects.</p>
      <form className="search-row" onSubmit={submit} role="search">
        <TextField label="Name or email" value={text} onChange={e => setText(e.target.value)} minLength={2} />
        <Button type="submit" disabled={text.trim().length < 2}>Search</Button>
      </form>
      {results.isFetching && <Spinner label="Searching" />}
      {results.error && <Alert>{describeError(results.error)}</Alert>}
      {results.data && (results.data.length === 0
        ? <p className="empty">No account matches “{q}”.</p>
        : <ul className="user-list">{results.data.map(u => <UserRow key={u.id} u={u} canManageRoles={canManageRoles} />)}</ul>)}
    </Card>
  );
}

function UserRow({ u, canManageRoles }: { u: AdminUser; canManageRoles: boolean }) {
  const me = useMe();
  const qc = useQueryClient();
  const refresh = useAdminRefresh();
  const [mode, setMode] = useState<'none' | 'active' | 'roles' | 'twoFactor'>('none');
  const [reason, setReason] = useState('');
  const [roles, setRolesDraft] = useState(u.roles.filter(r => r !== 'user'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const self = me.data?.id === u.id;
  const active = u.status !== 'deactivated';
  const done = async () => { setMode('none'); setReason(''); await qc.invalidateQueries({ queryKey: ['admin', 'users'] }); await refresh(); };
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await f(); await done(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <li className="user-row">
      <div className="user-facts">
        <strong>{u.name}</strong> <span className="hint">{u.email}</span>
        <div>
          <span className={`badge ${u.status === 'active' ? 'badge-ok' : 'badge-warn'}`}>{humanize(u.status)}</span>{' '}
          {u.roles.filter(r => r !== 'user').map(r => <span key={r} className="badge">{ROLE_LABEL[r] ?? r}</span>)}{' '}
          {u.twoFactor && <span className="badge">Two-factor on</span>}{' '}
          <span className="hint">{humanize(u.accountType)} · joined {dateTime(u.createdAt)}{u.lastActiveAt ? ` · last active ${dateTime(u.lastActiveAt)}` : ''}{u.emailVerified ? '' : ' · email not verified'}</span>
        </div>
      </div>
      {self ? <span className="hint">This is you</span> : (
        <div className="actions">
          <Button variant={active ? 'danger' : 'secondary'} onClick={() => setMode(mode === 'active' ? 'none' : 'active')}>{active ? 'Deactivate' : 'Reactivate'}</Button>
          {canManageRoles && <Button variant="secondary" onClick={() => setMode(mode === 'roles' ? 'none' : 'roles')}>Roles</Button>}
          {canManageRoles && u.twoFactor && <Button variant="secondary" onClick={() => setMode(mode === 'twoFactor' ? 'none' : 'twoFactor')}>Reset two-factor</Button>}
        </div>
      )}
      {error !== undefined && <Alert>{describeError(error)}</Alert>}
      {mode === 'active' && (
        <div className="inline-form">
          <p>{active ? `${u.name} will be signed out everywhere and cannot sign in until reactivated.` : `${u.name} will be able to sign in again.`}</p>
          <TextField label="Reason" hint="Kept in the audit log" value={reason} onChange={e => setReason(e.target.value)} />
          <div className="actions">
            <Button variant={active ? 'danger' : 'primary'} busy={busy} onClick={() => void run(() => setActive(u.id, !active, reason.trim() || undefined))}>
              {active ? `Deactivate ${u.name}` : `Reactivate ${u.name}`}
            </Button>
            <Button variant="secondary" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </div>
      )}
      {mode === 'twoFactor' && (
        <div className="inline-form">
          <p>For someone who lost their phone and recovery codes. Check who is asking first, for example by a call to a number you already know. {u.name} will be signed out everywhere and can sign in with the password alone, then set up two-factor again.</p>
          <TextField label="Reason" hint="Kept in the audit log" value={reason} onChange={e => setReason(e.target.value)} />
          <div className="actions">
            <Button variant="danger" busy={busy} onClick={() => void run(() => resetForUser(u.id, reason.trim() || undefined))}>Turn off two-factor for {u.name}</Button>
            <Button variant="secondary" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </div>
      )}
      {mode === 'roles' && (
        <div className="inline-form">
          <fieldset><legend>Admin roles for {u.name}</legend>
            <div className="checks">{PLATFORM_ROLES.map(r => (
              <label key={r} className="check"><input type="checkbox" checked={roles.includes(r)}
                onChange={e => setRolesDraft(e.target.checked ? [...roles, r] : roles.filter(x => x !== r))} /> {ROLE_LABEL[r]}</label>))}
            </div>
          </fieldset>
          <p className="hint">Taking a role away signs {u.name} out; a new role applies at their next sign-in, once they use two-factor sign-in.</p>
          <TextField label="Reason" hint="Kept in the audit log" value={reason} onChange={e => setReason(e.target.value)} />
          <div className="actions">
            <Button busy={busy} onClick={() => void run(() => setRoles(u.id, roles, reason.trim() || undefined))}>Save roles</Button>
            <Button variant="secondary" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </div>
      )}
    </li>
  );
}
