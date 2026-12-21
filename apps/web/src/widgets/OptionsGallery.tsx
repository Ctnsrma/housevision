import { useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  FOCUS_LABEL, FloorPlan, useCancelRun, useDesign, useGenerate, useLatestRun, useProjectDesigns, useSelectDesign,
  type DesignRequest, type DesignSummary,
} from '../entities/design';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Meter, Spinner } from '../shared/ui';
import { sqft } from '../shared/lib/format';

/** FR-GEN-01..05, 20..29: start a run, follow it, and compare the options side by side. */
export function OptionsGallery({ projectId, canGenerate, canSelect, requirementsComplete }: {
  projectId: string; canGenerate: boolean; canSelect: boolean; requirementsComplete: boolean;
}) {
  const run = useLatestRun(projectId);
  const designs = useProjectDesigns(projectId);
  const generate = useGenerate(projectId);
  const cancel = useCancelRun(projectId);
  const select = useSelectDesign(projectId);
  const key = useRef(newIdempotencyKey());

  if (run.isPending) return <Spinner label="Loading designs" />;
  const r = run.data;
  const queued = r?.status === 'queued';
  const selectedId = designs.data?.selectedDesignId ?? null;
  const shown = r?.status === 'completed' ? r.designs : [];

  return (
    <div className="gallery">
      <div className="gallery-toolbar">
        {canGenerate && (
          <Button busy={generate.isPending} disabled={queued || !requirementsComplete}
            onClick={() => generate.mutate(key.current, { onSuccess: () => { key.current = newIdempotencyKey(); } })}>
            {r ? 'Generate new options' : 'Generate designs'}
          </Button>
        )}
        {!requirementsComplete && <p className="hint">Mark the requirements complete to generate designs.</p>}
        {generate.isError && <Alert>{describeError(generate.error)}</Alert>}
      </div>

      {r && <RunStatus run={r} onCancel={canGenerate && queued ? () => cancel.mutate(r.id) : undefined} />}

      {shown.length > 0 && (
        <ul className="options" aria-label="Design options">
          {shown.map(d => (
            <li key={d.id}>
              <OptionCard d={d} selected={d.id === selectedId} canSelect={canSelect}
                onSelect={() => select.mutate(d.id)} selecting={select.isPending && select.variables === d.id} />
            </li>
          ))}
        </ul>
      )}
      {select.isError && <Alert>{describeError(select.error)}</Alert>}
    </div>
  );
}

function RunStatus({ run, onCancel }: { run: DesignRequest; onCancel?: () => void }) {
  return (
    <div className="run-status" aria-live="polite">
      {run.status === 'queued' && (
        <Card>
          <p><strong>Generating designs…</strong> {run.progress ? `${run.progress.percent}%` : 'waiting for a worker'}</p>
          <progress max={100} value={run.progress?.percent ?? undefined} aria-label="Generation progress" />
          {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        </Card>
      )}
      {run.status === 'failed' && (
        <Alert title={`No designs: ${run.failureReason ?? 'generation failed'}`}>
          {run.explanation && <Reasons e={run.explanation} />}
        </Alert>
      )}
      {run.status === 'cancelled' && <Alert tone="info">The last run was cancelled.</Alert>}
      {run.status === 'completed' && run.explanation && (
        <Alert tone="warning" title={run.explanation.message}><Reasons e={run.explanation} /></Alert>
      )}
      {run.assumptions.map(a => <p key={a} className="hint">{a}</p>)}
    </div>
  );
}

function Reasons({ e }: { e: NonNullable<DesignRequest['explanation']> }) {
  return e.reasons.length ? <ul>{e.reasons.map(x => <li key={x.code}>{x.explanation}</li>)}</ul> : null;
}

/** One option: plan, label, scores and area (FR-GEN-22..25). */
export function OptionCard({ d, selected, canSelect, onSelect, selecting }: { d: DesignSummary; selected: boolean; canSelect: boolean; onSelect: () => void; selecting: boolean }) {
  const design = useDesign(d.id);
  const label = (d.focus && FOCUS_LABEL[d.focus]) ?? 'Option';
  return (
    <Card className={`option ${selected ? 'selected' : ''}`}>
      <h3>
        {label}
        {d.bestMatch && <span className="badge">Best match</span>}
        {selected && <span className="badge badge-ok">Selected</span>}
        {d.outdated && <span className="badge badge-warn">Outdated</span>}
      </h3>
      <div className="plan-thumb">
        {design.data ? <FloorPlan layout={design.data.head.layout} compact title={`${label} ground floor plan`} /> : <Spinner label="Loading plan" />}
      </div>
      <p>{sqft(d.totalArea)} total · {design.data ? `${design.data.head.layout.floors.length} floor(s)` : ''}</p>
      {d.scores && (
        <div className="scores">
          <Meter label="Overall" value={d.scores.composite} />
          <Meter label="Budget" value={d.scores.budget} />
          <Meter label="Space" value={d.scores.space} />
          <Meter label="Light" value={d.scores.light} />
          {d.scores.vastu !== undefined && <Meter label="Vastu" value={d.scores.vastu} />}
        </div>
      )}
      {!d.valid && <Alert tone="warning">This design has been edited and now breaks a rule.</Alert>}
      <div className="actions">
        <Link to={`/designs/${d.id}`} className="btn btn-secondary">View</Link>
        {canSelect && !selected && <Button busy={selecting} onClick={onSelect}>Select this design</Button>}
      </div>
    </Card>
  );
}
