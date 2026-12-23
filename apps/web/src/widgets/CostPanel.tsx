import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { Layout } from '@housevision/design-engine';
import { estimate, type EstimateResult } from '@housevision/estimation';
import { latestVersion, saveVersion } from '../entities/design';
import { createEstimate, STAGE_LABEL, useEstimateContext, useEstimates } from '../entities/estimate';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Spinner, TextField } from '../shared/ui';
import { dateTime, lakh } from '../shared/lib/format';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

/** Share of the total per stage, as bars with the amount written next to each, so the chart is readable as text (FR-EST-17). */
export function StageBars({ result }: { result: Pick<EstimateResult, 'byStage'> }) {
  const max = Math.max(1, ...result.byStage.map(s => s.amount.likely));
  const total = result.byStage.reduce((s, x) => s + x.amount.likely, 0) || 1;
  return (
    <ul className="stage-bars" aria-label="Cost by stage">
      {result.byStage.filter(s => s.amount.likely > 0).map(s => (
        <li key={s.stage}>
          <span className="stage-name">{STAGE_LABEL[s.stage] ?? s.stage}</span>
          <svg className="stage-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width={(s.amount.likely / max) * 100} height="4" rx="1" /></svg>
          <span className="stage-value">{lakh(s.amount.likely)} · {Math.round((s.amount.likely / total) * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}

export function BudgetLine({ budget }: { budget: EstimateResult['budget'] }) {
  if (!budget) return null;
  const label = { within: 'Within budget', tight: 'Tight', over: 'Over budget' }[budget.status];
  return <p className={`budget budget-${budget.status}`}><span className="badge">{label}</span> {budget.message}</p>;
}

export interface CostPanelProps {
  projectId: string; designId: string; layout: Layout; revision: number;
  /** Resolves once every edit is saved, so a snapshot holds what is on screen. */
  settled: () => Promise<void>;
  canEstimate: boolean; canSaveVersion: boolean;
}

/**
 * The cost of the plan on screen, recalculated in the browser on every edit with the same package and inputs as the
 * service (FR-EST-27), and saved estimates, each bound to a version (FR-EST-24).
 */
export function CostPanel({ projectId, designId, layout, revision, settled, canEstimate, canSaveVersion }: CostPanelProps) {
  const ctx = useEstimateContext(projectId, designId);
  const saved = useEstimates(projectId, designId);
  const qc = useQueryClient();
  const [contingency, setContingency] = useState('10');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const key = useRef({ of: '', key: '' });
  const pct = Math.max(0, Math.min(30, Number(contingency) || 0));

  const live = useMemo(() => {
    if (!ctx.data) return undefined;
    const c = ctx.data;
    return estimate(layout, c.inputs, c.catalog, { contingencyPct: pct, userPrices: c.userPrices, budget: c.budget, asOf: c.asOf });
  }, [ctx.data, layout, pct]);

  const save = async () => {
    setBusy(true); setError(undefined);
    try {
      await settled();
      // Reuse the newest version when it is the layout on screen; otherwise save one, as an estimate needs a fixed version.
      let v = await latestVersion(designId);
      if (v?.revision !== revision) {
        if (!canSaveVersion) throw new Error('Save a version of this design first.');
        v = await saveVersion(designId, 'For cost estimate', newIdempotencyKey());
      }
      const of = `${v.id} ${pct}`;
      if (key.current.of !== of) key.current = { of, key: newIdempotencyKey() };
      await createEstimate(projectId, { designId, versionId: v.id, contingencyPct: pct }, key.current.key);
      key.current = { of: '', key: '' };
      await qc.invalidateQueries({ queryKey: ['estimates', projectId] });
    } catch (e) { setError(e instanceof Error && !('status' in e) ? e.message : describeError(e)); }
    setBusy(false);
  };

  return (
    <Card className="cost-panel">
      <h2>Cost</h2>
      {ctx.isPending && <Spinner label="Working out the cost" />}
      {ctx.isError && <p className="hint">The cost cannot be worked out yet: {describeError(ctx.error)}</p>}
      {live && ctx.data && (
        <>
          <p className="cost-total" aria-live="polite">{lakh(live.total.likely)}</p>
          <p className="hint">
            Likely cost; between {lakh(live.total.low)} and {lakh(live.total.high)}. {lakh(live.perSqft.likely)} a sq ft for {live.builtUpAreaSqft.toLocaleString('en-IN')} sq ft.
            {' '}Updates as you edit. Prices of {day(live.priceDate)}.
          </p>
          <BudgetLine budget={live.budget} />
          {live.stale && <Alert tone="warning">These prices are more than 90 days old.</Alert>}
          {live.placeholderPrices && <p className="hint">Placeholder prices for development, not market rates.</p>}
          <StageBars result={live} />
          {canEstimate && (
            <div className="add-item">
              <TextField label="Contingency (%)" type="number" min={0} max={30} step={1} value={contingency} onChange={e => setContingency(e.target.value)} />
              <Button variant="secondary" busy={busy} onClick={() => void save()}>Save estimate</Button>
            </div>
          )}
          {error && <Alert>{error}</Alert>}
          <p className="hint disclaimer">{live.disclaimer}</p>
        </>
      )}
      {!!saved.data?.items.length && (
        <>
          <h3>Saved estimates</h3>
          <ul className="saved-estimates">
            {saved.data.items.map(e => (
              <li key={e.id}>
                <Link to={`/estimates/${e.id}`}>{lakh(e.total.likely)}</Link> <span className="hint">{dateTime(e.createdAt)}</span>
                {e.stale && <span className="badge badge-warn">old prices</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
