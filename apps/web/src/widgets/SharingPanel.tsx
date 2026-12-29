import { useState } from 'react';
import { FORMAT_LABEL, shareUrl, useCreateShareLink, useExports, useRevokeShareLink, useShareLinks, type ShareLink } from '../entities/export';
import { describeError } from '../shared/api';
import { Alert, Button, Card, Spinner, TextField } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const kb = (n: number | null) => (n === null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** The caller's exports in this project, newest first (FR-EXP-20..22). */
function MyExports({ projectId }: { projectId: string }) {
  const exports = useExports(projectId);
  return (
    <Card>
      <h2>Your exports</h2>
      {exports.isPending && <Spinner label="Loading exports" />}
      {exports.isError && <Alert>{describeError(exports.error)}</Alert>}
      {exports.data?.items.length === 0 && <p className="hint">None yet. Open a design and use Export.</p>}
      {!!exports.data?.items.length && (
        <ul className="exports">
          {exports.data.items.map(e => (
            <li key={e.id}>
              <div><strong>{FORMAT_LABEL[e.format]}</strong>, version {e.versionNumber} <span className="hint">· {dateTime(e.createdAt)}</span></div>
              {e.status === 'queued' && <span role="status">Being made…</span>}
              {e.status === 'failed' && <span className="error-text">{e.error ?? 'Could not be made'}</span>}
              {e.status === 'deleted' && <span className="hint">Deleted after 7 days. Export it again if you need it.</span>}
              {e.status === 'ready' && e.downloadUrl && (
                <span><a href={e.downloadUrl} download={e.fileName ?? undefined}>Download</a> <span className="hint">{kb(e.sizeBytes)}{e.watermarked ? ', watermarked' : ''}{e.deleteAt ? `, until ${dateTime(e.deleteAt)}` : ''}</span></span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const showsText = (l: ShareLink) => [l.shows.model3d && '3D model', l.shows.plans2d && 'plans'].filter(Boolean).join(' and ') || 'project name only';

/** FR-EXP-01..10, Owner only. The link is shown once, when it is made; only its hash is kept (FR-EXP-02). */
function ShareLinks({ projectId }: { projectId: string }) {
  const links = useShareLinks(projectId);
  const create = useCreateShareLink(projectId);
  const revoke = useRevokeShareLink(projectId);
  const [model3d, setModel3d] = useState(true);
  const [plans2d, setPlans2d] = useState(true);
  const [expires, setExpires] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const submit = () => {
    setMade(null); setCopied(false);
    create.mutate(
      { versionMode: 'latest_approved', shows: { model3d, plans2d, estimate: false, siteAnalysis: false }, expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null },
      { onSuccess: l => setMade(l.token ? shareUrl(l.token) : null) },
    );
  };
  const copy = async () => { if (made) { await navigator.clipboard?.writeText(made).catch(() => undefined); setCopied(true); } };
  return (
    <Card>
      <h2>Share links</h2>
      <p className="hint">
        Anyone with a link can see the latest approved version, read-only, without an account. They never see members, comments or the
        exact location, and search engines do not index it. Revoke a link to stop it at once.
      </p>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <fieldset>
          <legend>The link shows</legend>
          <label className="check"><input type="checkbox" checked={model3d} onChange={e => setModel3d(e.target.checked)} /> 3D model</label>
          <label className="check"><input type="checkbox" checked={plans2d} onChange={e => setPlans2d(e.target.checked)} /> 2D plans</label>
          <p className="hint">The cost estimate and site analysis cannot be shared yet.</p>
        </fieldset>
        <TextField label="Stops working after (optional)" type="date" value={expires} onChange={e => setExpires(e.target.value)}
          min={new Date().toISOString().slice(0, 10)} />
        <Button type="submit" busy={create.isPending}>Create link</Button>
      </form>
      {create.isError && <Alert>{describeError(create.error)}</Alert>}
      {made && (
        <Alert tone="success" title="Link created">
          <input className="share-url" readOnly value={made} aria-label="Share link" onFocus={e => e.currentTarget.select()} />
          <Button variant="secondary" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
          <p className="hint">Copy it now: for safety it cannot be shown again.</p>
        </Alert>
      )}
      {links.isPending && <Spinner label="Loading links" />}
      {links.isError && <Alert>{describeError(links.error)}</Alert>}
      {!!links.data?.items.length && (
        <ul className="share-links">
          {links.data.items.map(l => (
            <li key={l.id}>
              <div>Shows {showsText(l)} <span className="hint">· made {dateTime(l.createdAt)}{l.expiresAt ? ` · until ${dateTime(l.expiresAt)}` : ''} · {l.viewCount} view{l.viewCount === 1 ? '' : 's'}</span></div>
              <Button variant="danger" busy={revoke.isPending && revoke.variables === l.id} onClick={() => revoke.mutate(l.id)}>Revoke</Button>
            </li>
          ))}
        </ul>
      )}
      {revoke.isError && <Alert>{describeError(revoke.error)}</Alert>}
    </Card>
  );
}

export function SharingPanel({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  return (
    <div className="two-col">
      <MyExports projectId={projectId} />
      {isOwner ? <ShareLinks projectId={projectId} /> : <Card><h2>Share links</h2><p className="hint">Only the Owner can share this project with people outside it.</p></Card>}
    </div>
  );
}
