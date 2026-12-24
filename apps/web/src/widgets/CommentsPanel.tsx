import { useMemo, useRef, useState } from 'react';
import type { Layout } from '@housevision/design-engine';
import { anchorPoint, elementCentre, useThreadActions, useThreads, type Anchor, type Thread, type ThreadFilter } from '../entities/collab';
import type { Member } from '../entities/project';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Field, SelectField, Spinner } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const WHOLE = '';
const floorName = (l: number) => (l === 0 ? 'Ground floor' : `Floor ${l}`);

export interface CommentsProps {
  projectId: string; designId: string; layout: Layout; level: number;
  /** The element selected on the plan, offered as what a new comment is about. */
  selected: string | null;
  names: ReadonlyMap<string, string>;
  members: Member[]; me: string | undefined; isOwner: boolean;
  /** Archived and trashed projects are read-only; an approved one still takes comments (ADR-027). */
  canComment: boolean;
  /** Number shown on the plan pin, by thread id. */
  pins: ReadonlyMap<string, number>;
  onShow: (t: Thread) => void;
}

/** Comments pinned to a point or an element of the plan, with replies, mentions and resolve (FR-COL-21..27). */
export function CommentsPanel(p: CommentsProps) {
  const [filter, setFilter] = useState<ThreadFilter>({ status: 'open' });
  const threads = useThreads(p.projectId, p.designId, filter);
  const name = useMemo(() => {
    const m = new Map(p.members.map(x => [x.userId, x.displayName ?? 'A former member']));
    return (id: string) => (id === p.me ? 'You' : m.get(id) ?? 'A former member');
  }, [p.members, p.me]);

  return (
    <Card>
      <h2>Comments</h2>
      <div className="grid tight">
        <SelectField label="Show" value={filter.status ?? ''} onChange={e => setFilter({ ...filter, status: (e.target.value || undefined) as ThreadFilter['status'] })}
          options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: '', label: 'All' }]} />
        <SelectField label="By" value={filter.author ?? ''} onChange={e => setFilter({ ...filter, author: e.target.value || undefined })}
          options={[{ value: '', label: 'Anyone' }, ...p.members.map(m => ({ value: m.userId, label: name(m.userId) }))]} />
        <SelectField label="Floor" value={filter.floor === undefined ? '' : String(filter.floor)} onChange={e => setFilter({ ...filter, floor: e.target.value === '' ? undefined : Number(e.target.value) })}
          options={[{ value: '', label: 'Every floor' }, ...p.layout.floors.map(f => ({ value: String(f.level), label: floorName(f.level) }))]} />
      </div>
      {threads.isPending && <Spinner label="Loading comments" />}
      {threads.isError && <Alert>{describeError(threads.error)}</Alert>}
      {threads.data && threads.data.items.length === 0 && <p className="hint">No comments here yet.</p>}
      {threads.data && threads.data.items.length > 0 && (
        <ol className="threads">
          {threads.data.items.map(t => <ThreadItem key={t.id} t={t} {...p} name={name} />)}
        </ol>
      )}
      {p.canComment && <NewComment {...p} />}
    </Card>
  );
}

function ThreadItem({ t, name, ...p }: CommentsProps & { t: Thread; name: (id: string) => string }) {
  const { reply, setStatus } = useThreadActions(p.projectId);
  const [error, setError] = useState<string>();
  const [replying, setReplying] = useState(false);
  const at = anchorPoint(p.layout, t.anchor);
  const about = t.anchor.elementId ? (at.removed ? 'an item that was removed' : p.names.get(t.anchor.elementId) ?? 'an item') : 'a point on the plan';
  const pin = p.pins.get(t.id);
  const mayResolve = p.canComment && (t.createdBy === p.me || p.isOwner);
  const toggle = () => setStatus.mutate({ threadId: t.id, to: t.status === 'open' ? 'resolve' : 'reopen' }, { onError: e => setError(describeError(e)) });
  return (
    <li className={`thread thread-${t.status}`}>
      <p className="thread-head">
        {pin !== undefined && <span className="pin-number" aria-hidden="true">{pin}</span>}
        <span>About {about}, {floorName(t.anchor.floor).toLowerCase()}{t.status === 'resolved' ? ' · resolved' : ''}</span>
      </p>
      {at.removed && <p className="hint">Item removed: the comment stays where the item was.</p>}
      <ul className="comments">
        {t.comments.map(c => (
          <li key={c.id}>
            <strong>{name(c.authorId)}</strong> <span className="hint">{dateTime(c.createdAt)}</span>
            <p>{c.body}</p>
            {c.mentions.length > 0 && <p className="hint">Mentioned {c.mentions.map(name).join(', ')}</p>}
          </li>
        ))}
      </ul>
      <div className="button-row">
        <Button variant="link" onClick={() => p.onShow(t)}>Show on plan</Button>
        {p.canComment && !replying && <Button variant="secondary" onClick={() => setReplying(true)}>Reply</Button>}
        {mayResolve && <Button variant="secondary" busy={setStatus.isPending} onClick={toggle}>{t.status === 'open' ? 'Resolve' : 'Reopen'}</Button>}
      </div>
      {p.canComment && replying && (
        <Compose label="Reply" button="Send reply" members={p.members} me={p.me} name={name} busy={reply.isPending}
          send={async (body, mentions) => { await reply.mutateAsync({ threadId: t.id, body, mentions }); setReplying(false); }} />
      )}
      {error && <Alert>{error}</Alert>}
    </li>
  );
}

function NewComment(p: CommentsProps) {
  const { create } = useThreadActions(p.projectId);
  const floor = p.layout.floors.find(f => f.level === p.level) ?? p.layout.floors[0];
  const elements = [...floor.rooms, ...floor.openings, ...(floor.items ?? []), ...(floor.notes ?? [])].map(e => e.id).filter(id => p.names.has(id));
  const [about, setAbout] = useState<string | null>(null);
  const target = about ?? (p.selected && elements.includes(p.selected) ? p.selected : WHOLE);
  // A retry of the same comment reuses its key, so it is posted once (NFR-REL).
  const attempt = useRef({ of: '', key: '' });
  const name = (id: string) => p.members.find(m => m.userId === id)?.displayName ?? 'A member';
  const send = async (body: string, mentions: string[]) => {
    const centre = target ? elementCentre(floor, target) : undefined;
    const anchor: Anchor = { floor: floor.level, x: centre?.x ?? p.layout.plot.width / 2, y: centre?.y ?? p.layout.plot.depth / 2, view: 'plan', ...(target ? { elementId: target } : {}) };
    const of = JSON.stringify([anchor, body, mentions]);
    if (attempt.current.of !== of) attempt.current = { of, key: newIdempotencyKey() };
    await create.mutateAsync({ input: { designId: p.designId, anchor, body, mentions }, key: attempt.current.key });
    attempt.current = { of: '', key: '' };
    setAbout(null);
  };
  return (
    <section className="new-comment" aria-label="New comment">
      <h3>New comment</h3>
      <SelectField label={`About (${floorName(floor.level).toLowerCase()})`} value={target} onChange={e => setAbout(e.target.value)}
        options={[{ value: WHOLE, label: 'The floor as a whole' }, ...elements.map(id => ({ value: id, label: p.names.get(id)! }))]} />
      <Compose label="Comment" button="Add comment" members={p.members} me={p.me} name={name} busy={create.isPending} send={send} />
    </section>
  );
}

/** Text and the people to notify; mentions are picked from the members, so only members can be mentioned (FR-COL-23). */
function Compose({ label, button, members, me, name, busy, send }: {
  label: string; button: string; members: Member[]; me: string | undefined; name: (id: string) => string; busy: boolean;
  send: (body: string, mentions: string[]) => Promise<unknown>;
}) {
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const others = members.filter(m => m.userId !== me);
  const submit = async () => {
    if (!body.trim()) { setError('Write something first.'); return; }
    setError(undefined);
    try { await send(body.trim(), mentions); setBody(''); setMentions([]); }
    catch (e) { setError(describeError(e)); }
  };
  return (
    <div className="compose">
      <Field label={label} error={error}>{f => <textarea {...f} rows={2} maxLength={4000} value={body} onChange={e => setBody(e.target.value)} />}</Field>
      {others.length > 0 && (
        <fieldset className="mentions">
          <legend>Notify</legend>
          {others.map(m => (
            <label key={m.userId} className="inline">
              <input type="checkbox" checked={mentions.includes(m.userId)}
                onChange={e => setMentions(e.target.checked ? [...mentions, m.userId] : mentions.filter(x => x !== m.userId))} />
              {name(m.userId)}
            </label>
          ))}
        </fieldset>
      )}
      <Button variant="secondary" busy={busy} onClick={() => void submit()}>{button}</Button>
    </div>
  );
}
