import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  unsubscribe, useNotificationActions, useNotifications, usePreferences, useSavePreferences, type EmailMode, type Notification,
} from '../entities/notification';
import { describeError } from '../shared/api';
import { Alert, Button, Card, Spinner } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const EMAIL: { value: EmailMode; label: string }[] = [
  { value: 'instant', label: 'Right away' }, { value: 'digest', label: 'Daily digest' }, { value: 'off', label: 'Off' },
];

/** The user's notifications (FR-NOT-10, 11, 17) and which channels each type uses (FR-NOT-13, 14). */
export function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useNotifications(unreadOnly);
  const { read, readAll } = useNotificationActions();
  const navigate = useNavigate();
  const items = list.data?.pages.flatMap(p => p.items) ?? [];
  const unread = list.data?.pages[0]?.unread ?? 0;

  /** Opening one marks it read; the page it links to checks access again (FR-NOT-03). */
  const open = async (n: Notification) => {
    if (!n.read) await read.mutateAsync(n.id).catch(() => undefined);
    void navigate(n.link);
  };

  return (
    <main id="main" className="page">
      <h1>Notifications</h1>
      <Card>
        <div className="actions">
          <span aria-live="polite">{unread === 0 ? 'Nothing unread.' : `${unread} unread`}</span>
          <label><input type="checkbox" checked={unreadOnly} onChange={e => setUnreadOnly(e.target.checked)} /> Unread only</label>
          <Button variant="secondary" disabled={unread === 0} busy={readAll.isPending} onClick={() => readAll.mutate()}>Mark all as read</Button>
        </div>
        {list.isPending && <Spinner />}
        {list.error && <Alert>{describeError(list.error)}</Alert>}
        {list.data && !items.length && <p className="hint">{unreadOnly ? 'No unread notifications.' : 'No notifications yet. Mentions, reviews and finished designs show up here.'}</p>}
        <ul className="notification-list">
          {items.map(n => (
            <li key={n.id} className={n.read ? '' : 'unread'}>
              <div>
                <a href={n.link} onClick={e => { e.preventDefault(); void open(n); }}>
                  {n.title}{n.read ? '' : <span className="visually-hidden"> (unread)</span>}
                </a>
                {n.body && <p className="body">{n.body}</p>}
              </div>
              <span className="when">{dateTime(n.updatedAt)}</span>
              {!n.read && <Button variant="link" onClick={() => read.mutate(n.id)} aria-label={`Mark "${n.title}" as read`}>Mark read</Button>}
            </li>
          ))}
        </ul>
        {list.hasNextPage && <Button variant="secondary" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older</Button>}
      </Card>
      <Preferences />
    </main>
  );
}

function Preferences() {
  const prefs = usePreferences();
  const save = useSavePreferences();
  return (
    <Card>
      <h2 id="prefs">What you hear about</h2>
      <p className="hint">Emails can come one at a time (at most 10 an hour; the rest wait for the digest) or once a day at 8:00 IST.</p>
      {prefs.isPending && <Spinner />}
      {prefs.error && <Alert>{describeError(prefs.error)}</Alert>}
      {save.error && <Alert>{describeError(save.error)}</Alert>}
      {prefs.data && (
        <table className="prefs-table" aria-labelledby="prefs">
          <thead><tr><th scope="col">When</th><th scope="col">In the app</th><th scope="col">Email</th></tr></thead>
          <tbody>
            {prefs.data.types.map(t => (
              <tr key={t.type}>
                <th scope="row">{t.label}{t.mandatory && <span className="hint"> (always sent: it is about your data)</span>}</th>
                <td>
                  <input type="checkbox" aria-label={`${t.label}: in the app`} checked={t.inApp} disabled={t.mandatory || save.isPending}
                    onChange={e => save.mutate({ [t.type]: { inApp: e.target.checked } })} />
                </td>
                <td>
                  <select aria-label={`${t.label}: email`} value={t.email} disabled={save.isPending}
                    onChange={e => save.mutate({ [t.type]: { email: e.target.value as EmailMode } })}>
                    {EMAIL.filter(o => !t.mandatory || o.value !== 'off').map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** The one-click link in an email (FR-NOT-16). Works signed out; the token says who and which type. */
export function UnsubscribePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ label?: string; error?: string }>({});
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    if (!token) { setState({ error: 'This link has no unsubscribe token.' }); return; }
    unsubscribe(token).then(r => setState({ label: r.label }), (e: unknown) => setState({ error: describeError(e) }));
  }, [token]);
  return (
    <main id="main" className="page">
      <h1>Email preferences</h1>
      {!state.label && !state.error && <Spinner label="Unsubscribing" />}
      {state.label && (
        <Alert tone="success" title="Unsubscribed">
          You will no longer get emails for “{state.label}”. You will still see these in the app.
        </Alert>
      )}
      {state.error && <Alert>{state.error}</Alert>}
      <p><Link to="/notifications">Choose which emails you get</Link> (sign-in needed).</p>
    </main>
  );
}
