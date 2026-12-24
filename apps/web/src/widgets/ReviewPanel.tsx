import { useRef, useState } from 'react';
import { useReviewActions, useReviews, type Review } from '../entities/collab';
import { saveVersion, useVersions } from '../entities/design';
import type { Member, Project } from '../entities/project';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Field, SelectField, Spinner } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const DECISION = { pending: 'Not yet decided', approve: 'Approved', request_changes: 'Asked for changes' } as const;

/**
 * Submit a saved version for review, decide on it, and see the outcome (FR-COL-28..32, ADR-027). An approval is
 * for one version; the services refuse it if the version breaks a hard rule or the design was edited after it.
 */
export function ReviewPanel({ project, designId, revision, settled, members, me }: {
  project: Project; designId: string; revision: number; members: Member[]; me: string | undefined;
  /** Resolves once the last edit is saved, so a version taken now includes it. */
  settled: () => Promise<unknown>;
}) {
  const reviews = useReviews(project.id, designId);
  const versions = useVersions(designId);
  const name = (id: string) => (id === me ? 'You' : members.find(m => m.userId === id)?.displayName ?? 'A former member');
  const number = (versionId: string) => versions.data?.items.find(v => v.id === versionId)?.number;
  const isOwner = project.myRole === 'owner';
  const current = reviews.data?.items[0];
  const open = current?.status === 'open' ? current : undefined;

  if (reviews.isPending) return <Card><h2>Review</h2><Spinner label="Loading the review" /></Card>;
  if (reviews.isError) return <Card><h2>Review</h2><Alert>{describeError(reviews.error)}</Alert></Card>;
  return (
    <Card>
      <h2>Review</h2>
      {current && <Outcome review={current} version={number(current.versionId)} name={name} />}
      {open && <OpenReview review={open} projectId={project.id} designId={designId} me={me} isOwner={isOwner} name={name} active={project.state === 'active'} />}
      {!open && isOwner && project.state === 'active' && project.status !== 'approved' && (
        <Submit projectId={project.id} designId={designId} revision={revision} settled={settled} members={members} me={me} />
      )}
      {!current && !isOwner && <p className="hint">The Owner has not asked for a review of this design yet.</p>}
      {project.status === 'approved' && isOwner && <p className="hint">The approved version cannot change. To make changes, reopen the project from its page.</p>}
    </Card>
  );
}

function Outcome({ review: r, version, name }: { review: Review; version: number | undefined; name: (id: string) => string }) {
  const v = version ? `version ${version}` : 'a saved version';
  const asked = [...r.decisions].reverse().find(d => d.decision === 'request_changes');
  switch (r.status) {
    case 'open': return <p>{name(r.submittedBy)} asked for a review of {v} on {dateTime(r.submittedAt)}.</p>;
    case 'approved': return <Alert tone="success" title="Approved">Everyone approved {v} on {dateTime(r.closedAt ?? r.submittedAt)}.</Alert>;
    case 'changes_requested': return (
      <Alert tone="warning" title="Changes asked for">
        {asked ? <>{name(asked.reviewerId)}: “{asked.comment}”</> : `Changes were asked for on ${v}.`}
      </Alert>
    );
    case 'superseded': return <Alert tone="info">The review of {v} was withdrawn{r.closedReason ? `: ${r.closedReason}` : ''}.</Alert>;
    case 'cancelled': return <p className="hint">The review of {v} was cancelled.</p>;
  }
}

function OpenReview({ review: r, projectId, designId, me, isOwner, name, active }: {
  review: Review; projectId: string; designId: string; me: string | undefined; isOwner: boolean; name: (id: string) => string; active: boolean;
}) {
  const { decide, cancel } = useReviewActions(projectId, designId);
  const [comment, setComment] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const mine = r.reviewers.find(x => x.userId === me);
  const run = (p: Promise<unknown>) => { setError(undefined); p.catch(e => setError(describeError(e))); };
  return (
    <>
      <ul className="reviewers" aria-label="Reviewers">
        {r.reviewers.map(x => <li key={x.userId} className={`decision-${x.decision}`}>{name(x.userId)}: {DECISION[x.decision]}</li>)}
      </ul>
      {active && mine?.decision === 'pending' && !asking && (
        <div className="button-row">
          <Button busy={decide.isPending} onClick={() => run(decide.mutateAsync({ reviewId: r.id, decision: 'approve' }))}>Approve this version</Button>
          <Button variant="secondary" onClick={() => setAsking(true)}>Ask for changes</Button>
        </div>
      )}
      {active && mine?.decision === 'pending' && asking && (
        <div className="compose">
          <Field label="What should change?">{f => <textarea {...f} rows={3} maxLength={4000} value={comment} onChange={e => setComment(e.target.value)} />}</Field>
          <div className="button-row">
            <Button busy={decide.isPending} disabled={!comment.trim()}
              onClick={() => run(decide.mutateAsync({ reviewId: r.id, decision: 'request_changes', comment: comment.trim() }))}>Send</Button>
            <Button variant="secondary" onClick={() => setAsking(false)}>Back</Button>
          </div>
        </div>
      )}
      {active && isOwner && <Button variant="link" busy={cancel.isPending} onClick={() => run(cancel.mutateAsync(r.id))}>Cancel the review</Button>}
      {error && <Alert>{error}</Alert>}
    </>
  );
}

const NOW = 'now';

function Submit({ projectId, designId, revision, settled, members, me }: {
  projectId: string; designId: string; revision: number; settled: () => Promise<unknown>; members: Member[]; me: string | undefined;
}) {
  const versions = useVersions(designId);
  const { submit } = useReviewActions(projectId, designId);
  const valid = (versions.data?.items ?? []).filter(v => v.valid);
  const [versionId, setVersionId] = useState<string>();
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const attempt = useRef({ of: '', key: '', version: '' });
  const newest = versions.data?.items[0];
  // Only the plan as it is now can be approved (the version must be of the current revision), so that is the default.
  const changed = !newest || newest.revision !== revision;
  const choice = versionId ?? (changed ? NOW : valid[0]?.id ?? NOW);
  const chosen = valid.find(v => v.id === choice);
  const others = members.filter(m => m.userId !== me);
  const send = async () => {
    setError(undefined);
    const of = JSON.stringify([choice, revision, reviewers]);
    if (attempt.current.of !== of) attempt.current = { of, key: newIdempotencyKey(), version: newIdempotencyKey() };
    try {
      let id = choice;
      if (choice === NOW) { await settled(); id = (await saveVersion(designId, 'For review', attempt.current.version)).id; }
      await submit.mutateAsync({ versionId: id, reviewers, key: attempt.current.key });
      attempt.current = { of: '', key: '', version: '' };
      setVersionId(undefined);
    } catch (e) { setError(describeError(e)); }
  };
  if (versions.isPending) return <Spinner label="Loading versions" />;
  return (
    <section aria-label="Ask for a review">
      <h3>Ask for a review</h3>
      <SelectField label="Version" value={choice} onChange={e => setVersionId(e.target.value)}
        options={[...(changed ? [{ value: NOW, label: 'The plan as it is now (saved as a new version)' }] : []),
          ...valid.map(v => ({ value: v.id, label: `Version ${v.number}${v.label ? `, “${v.label}”` : ''}` }))]} />
      {chosen && chosen.revision !== revision && <p className="hint">The plan has changed since this version, so it can no longer be approved. Choose the plan as it is now.</p>}
      {others.length > 0 ? (
        <fieldset className="mentions">
          <legend>Reviewers (you approve too)</legend>
          {others.map(m => (
            <label key={m.userId} className="inline">
              <input type="checkbox" checked={reviewers.includes(m.userId)}
                onChange={e => setReviewers(e.target.checked ? [...reviewers, m.userId] : reviewers.filter(x => x !== m.userId))} />
              {m.displayName ?? 'A member'} ({m.role})
            </label>
          ))}
        </fieldset>
      ) : <p className="hint">You are the only member, so your approval is the only one needed.</p>}
      <Button busy={submit.isPending} onClick={() => void send()}>Submit for review</Button>
      {error && <Alert>{error}</Alert>}
    </section>
  );
}
