import { useMemo, useState } from 'react';
import { commandsBetween, type Layout } from '@housevision/design-engine';
import { FloorPlan, itemNames, useVersion, useVersions, type VersionSummary } from '../entities/design';
import { describeDifferences, highlights } from '../features/edit-design/compare';
import type { EditRights } from '../features/edit-design/permissions';
import type { EditSession } from '../features/edit-design/session';
import { forbiddenLayers } from '../features/edit-design/tools';
import { describeError } from '../shared/api';
import { Alert, Button, Card, SelectField, Spinner } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const CURRENT = 'current';
const title = (v: VersionSummary) => `Version ${v.number}${v.label ? `, “${v.label}”` : v.source === 'generated' ? ' (as generated)' : ''}`;

/**
 * Saved versions of a design (FR-EDT-44, 45): compare any two, or one with the plan as it is now, and restore one.
 * Restoring is an ordinary edit made of engine commands, so it is checked, saved and undone like any other.
 */
export function VersionHistory({ designId, session, layout, rights, level }: {
  designId: string; session: EditSession; layout: Layout; rights: EditRights; level: number;
}) {
  const versions = useVersions(designId);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string>(CURRENT);
  const [restoring, setRestoring] = useState<VersionSummary | null>(null);
  const [result, setResult] = useState<{ tone: 'success' | 'error' | 'info'; text: string }>();
  const items = versions.data?.items ?? [];
  const options = [{ value: CURRENT, label: 'The plan now' }, ...items.map(v => ({ value: v.id, label: title(v) }))];

  if (versions.isPending) return <Card><h2>Versions</h2><Spinner label="Loading versions" /></Card>;
  if (versions.isError) return <Card><h2>Versions</h2><Alert>{describeError(versions.error)}</Alert></Card>;
  return (
    <Card>
      <h2>Versions</h2>
      {items.length === 0 && <p className="hint">No versions yet. Save one to keep a copy you can come back to.</p>}
      {items.length > 0 && (
        <ol className="versions">
          {items.map(v => (
            <li key={v.id}>
              <div>
                <strong>{title(v)}</strong>{v.approvedAt && <> <span className="badge badge-ok">Approved</span></>}
                <span className="hint"> · {dateTime(v.createdAt)} · {v.valid ? 'passes every hard rule' : `${v.hardViolations} ${v.hardViolations === 1 ? 'problem' : 'problems'}`}</span>
              </div>
              <div className="button-row">
                <Button variant="secondary" onClick={() => { setFrom(v.id); setTo(CURRENT); setRestoring(null); }}>Compare with now</Button>
                {rights.any && <Button variant="secondary" onClick={() => { setRestoring(v); setResult(undefined); }}>Restore</Button>}
              </div>
              {restoring?.id === v.id && (
                <Restore designId={designId} version={v} session={session} layout={layout} rights={rights}
                  onDone={r => { setRestoring(null); setResult(r); }} />
              )}
            </li>
          ))}
        </ol>
      )}
      {result && <Alert tone={result.tone}>{result.text}</Alert>}
      {from && (
        <section className="compare" aria-label="Compare versions">
          <h3>Compare</h3>
          <div className="grid tight">
            <SelectField label="Earlier" value={from} options={options} onChange={e => setFrom(e.target.value)} />
            <SelectField label="Later" value={to} options={options} onChange={e => setTo(e.target.value)} />
          </div>
          <Comparison designId={designId} from={from} to={to} current={layout} level={level} />
          <Button variant="link" onClick={() => setFrom(null)}>Close comparison</Button>
        </section>
      )}
    </Card>
  );
}

function useLayout(designId: string, id: string, current: Layout) {
  const v = useVersion(designId, id === CURRENT ? null : id);
  return id === CURRENT ? { layout: current, pending: false, error: null } : { layout: v.data?.layout, pending: v.isPending, error: v.error };
}

function Comparison({ designId, from, to, current, level }: { designId: string; from: string; to: string; current: Layout; level: number }) {
  const a = useLayout(designId, from, current), b = useLayout(designId, to, current);
  const diff = useMemo(() => (a.layout && b.layout ? describeDifferences(a.layout, b.layout) : []), [a.layout, b.layout]);
  if (a.error || b.error) return <Alert>{describeError(a.error ?? b.error)}</Alert>;
  if (!a.layout || !b.layout) return <Spinner label="Loading the versions" />;
  if (!diff.length) return <p>These two are the same.</p>;
  const marks = highlights(diff);
  const show = (l: Layout) => (l.floors.some(f => f.level === level) ? level : l.floors[0]?.level ?? 0);
  return (
    <>
      <p className="hint">{diff.length} {diff.length === 1 ? 'difference' : 'differences'}. Marked on the plans: added has a solid outline, removed a dashed one, changed a dotted one.</p>
      <ul className="differences">
        {diff.map((d, k) => <li key={k} className={`diff-${d.change}`}>{d.text}{d.level !== null && d.level !== level ? ` (${d.level === 0 ? 'ground floor' : `floor ${d.level}`})` : ''}</li>)}
      </ul>
      <div className="compare-plans">
        <figure><figcaption>Earlier</figcaption><FloorPlan layout={a.layout} level={show(a.layout)} names={itemNames(a.layout)} highlight={marks.from} title={`Earlier plan with ${marks.from.size} marked`} /></figure>
        <figure><figcaption>Later</figcaption><FloorPlan layout={b.layout} level={show(b.layout)} names={itemNames(b.layout)} highlight={marks.to} title={`Later plan with ${marks.to.size} marked`} /></figure>
      </div>
    </>
  );
}

function Restore({ designId, version, session, layout, rights, onDone }: {
  designId: string; version: VersionSummary; session: EditSession; layout: Layout; rights: EditRights;
  onDone: (r?: { tone: 'success' | 'error' | 'info'; text: string }) => void;
}) {
  const v = useVersion(designId, version.id);
  if (v.isPending) return <Spinner label="Loading the version" />;
  if (!v.data) return <Alert>{describeError(v.error)}</Alert>;
  const target = v.data.layout;
  const restore = () => {
    let commands;
    try { commands = commandsBetween(layout, target); }
    catch (e) { onDone({ tone: 'error', text: `This version cannot be restored: ${(e as Error).message}.` }); return; }
    if (!commands.length) { onDone({ tone: 'info', text: `The plan is already the same as ${title(version).toLowerCase()}.` }); return; }
    if (commands.length > 500) { onDone({ tone: 'error', text: 'This version is too different to restore in one step.' }); return; }
    const cmd = { type: 'batch' as const, label: `Restore version ${version.number}`, commands };
    const no = forbiddenLayers(layout, cmd, rights);
    if (no.length) { onDone({ tone: 'error', text: `Restoring would change the ${no.join(' and ')} layer, which your role cannot edit. Ask the project Owner.` }); return; }
    if (session.execute(cmd)) onDone({ tone: 'success', text: `Restored ${title(version).toLowerCase()}. Undo puts the plan back as it was.` });
    else onDone({ tone: 'error', text: session.getState().notice ?? 'This version could not be restored.' });
  };
  return (
    <div className="confirm" role="group" aria-label={`Restore ${title(version)}`}>
      <p>The plan becomes a copy of {title(version).toLowerCase()}: {describeDifferences(layout, target).length} changes. Saved versions stay as they are, and you can undo this.</p>
      <div className="button-row">
        <Button onClick={restore}>Restore this version</Button>
        <Button variant="secondary" onClick={() => onDone()}>Cancel</Button>
      </div>
    </div>
  );
}
