import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { STAGES } from '@housevision/estimation';
import { createEstimate, STAGE_LABEL, useEstimate, useEstimateContext, useProjectEstimates, useSetPrice, type Estimate } from '../entities/estimate';
import { useProject } from '../entities/project';
import { editRights } from '../features/edit-design/permissions';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, SelectField, Spinner, TextField } from '../shared/ui';
import { dateTime, humanize, lakh } from '../shared/lib/format';
import { BudgetLine, StageBars } from '../widgets/CostPanel';

const UNIT: Record<string, string> = { m2: 'm²', m3: 'm³', sqft: 'sq ft', nos: 'nos', kg: 'kg', bag: 'bags' };
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** One saved estimate: totals, breakdowns and every line with its arithmetic (FR-EST-05, 12..18). */
export function EstimatePage() {
  const { estimateId = '' } = useParams();
  const e = useEstimate(estimateId);
  if (e.isPending) return <main id="main" className="page"><Spinner label="Loading estimate" /></main>;
  if (!e.data) return <main id="main" className="page"><Alert>{describeError(e.error)}</Alert></main>;
  return <EstimateView e={e.data} />;
}

function EstimateView({ e }: { e: Estimate }) {
  const project = useProject(e.projectId);
  const rights = editRights(project.data);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const r = e.result;
  const again = async () => {
    setBusy(true); setError(undefined);
    try {
      const next = await createEstimate(e.projectId, { designId: e.designId, versionId: e.versionId, contingencyPct: e.contingencyPct }, newIdempotencyKey());
      void navigate(`/estimates/${next.id}`);
    } catch (x) { setError(describeError(x)); }
    setBusy(false);
  };
  const day = new Date(`${e.priceDate}T00:00:00Z`).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
  return (
    <main id="main" className="page">
      <p><Link to={`/designs/${e.designId}`}>← Back to the design</Link></p>
      <div className="page-head">
        <div>
          <h1>Cost estimate</h1>
          <p className="hint">Saved {dateTime(e.createdAt)} for one saved version of the design · prices of {day} ({e.catalogVersion})</p>
        </div>
        {rights.estimate && <Button variant="secondary" busy={busy} onClick={() => void again()}>Estimate again with current prices</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
      <Alert tone="info">{r.disclaimer}</Alert>
      {e.stale && <Alert tone="warning">These prices are more than 90 days old. Estimate again to use current prices.</Alert>}
      <div className="two-col">
        <div>
          <Card>
            <p className="cost-total">{lakh(r.total.likely)}</p>
            <p className="hint">Likely cost; between {lakh(r.total.low)} and {lakh(r.total.high)}. {lakh(r.perSqft.likely)} a sq ft for {r.builtUpAreaSqft.toLocaleString('en-IN')} sq ft.</p>
            <BudgetLine budget={r.budget} />
            <dl className="totals">
              <dt>Materials and labour</dt><dd>{lakh(r.subtotal.likely)}</dd>
              <dt>GST</dt><dd>{lakh(r.tax.likely)}</dd>
              <dt>Contingency ({r.contingencyPct}%)</dt><dd>{lakh(r.contingency.likely)}</dd>
            </dl>
            {r.notes.length > 0 && <ul>{r.notes.map(n => <li key={n}>{n}</li>)}</ul>}
          </Card>
          <Lines e={e} canPrice={rights.prices} />
        </div>
        <div>
          <Card><h2>By stage</h2><StageBars result={r} /></Card>
          <Card>
            <h2>By material</h2>
            <ul className="by-item">{r.byItem.slice(0, 12).map(i => <li key={i.item}><span>{i.name}{r.userPricedItems.includes(i.item) ? ' (your price)' : ''}</span><span>{lakh(i.amount.likely)}</span></li>)}</ul>
          </Card>
          <CompareWith e={e} />
          <Card>
            <h2>Based on</h2>
            <dl className="totals">
              <dt>Construction</dt><dd>{humanize(e.inputs.constructionType)}</dd>
              <dt>Foundation (advisory)</dt><dd>{humanize(e.inputs.foundation)}</dd>
              <dt>Seismic zone</dt><dd>{e.inputs.seismicZone}</dd>
              <dt>Soil</dt><dd>{e.inputs.soilAssumed ? 'Not tested; regional defaults used' : 'From your site details'}</dd>
            </dl>
          </Card>
        </div>
      </div>
    </main>
  );
}

/** FR-EST-26: pick another saved estimate of the project to compare with this one. */
function CompareWith({ e }: { e: Estimate }) {
  const list = useProjectEstimates(e.projectId);
  const others = (list.data?.items ?? []).filter(o => o.id !== e.id);
  const [other, setOther] = useState('');
  const navigate = useNavigate();
  const chosen = other || others[0]?.id || '';
  return (
    <Card>
      <h2>Compare</h2>
      {list.isPending ? <Spinner label="Loading estimates" />
        : others.length === 0 ? <p className="hint">Save another estimate, for example after changing the design or when prices change, to see what made the difference.</p>
          : (
            <>
              <SelectField label="Compare with" value={chosen} onChange={x => setOther(x.target.value)}
                options={others.map(o => ({ value: o.id, label: `${dateTime(o.createdAt)} · ${lakh(o.total.likely)}${o.designId === e.designId ? '' : ' · another design'}` }))} />
              <Button variant="secondary" onClick={() => void navigate(`/estimates/compare?from=${chosen}&to=${e.id}`)}>Compare</Button>
            </>
          )}
    </Card>
  );
}

/** Every line, grouped by stage; the Owner and a Technician can enter their own price for an item (FR-EST-10). */
function Lines({ e, canPrice }: { e: Estimate; canPrice: boolean }) {
  const ctx = useEstimateContext(canPrice ? e.projectId : '', e.designId);
  const [editing, setEditing] = useState<string | null>(null);
  const r = e.result;
  return (
    <Card>
      <h2>Quantities and prices</h2>
      <p className="hint">Each quantity shows how it was worked out. Amounts are likely values before GST.</p>
      <div className="table-wrap">
        <table className="lines">
          <thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Rate</th><th scope="col">Amount</th></tr></thead>
          <tbody>
            {STAGES.map(stage => {
              const ls = r.lines.filter(l => l.stage === stage);
              if (!ls.length) return null;
              return (
                <Fragment key={stage}>
                  <tr className="group"><th colSpan={4} scope="rowgroup">{STAGE_LABEL[stage]}</th></tr>
                  {ls.map((l, i) => (
                    <tr key={`${l.item}-${i}`}>
                      <th scope="row">
                        {l.name}{l.priceSource === 'user' && <span className="badge">your price</span>}
                        <details><summary>How</summary><p className="hint">{l.basis}{l.wastagePct ? `; plus ${l.wastagePct}% wastage` : ''}.</p></details>
                      </th>
                      <td>{num(l.quantity)} {UNIT[l.unit] ?? l.unit}</td>
                      <td>
                        <span className="rate">{lakh(l.unitPrice.likely)}</span>
                        {canPrice && l.item !== 'labour' && (editing === `${stage}-${i}`
                          ? <OwnPrice projectId={e.projectId} itemId={l.item} current={ctx.data?.userPrices[l.item]} onDone={() => setEditing(null)} />
                          : <Button variant="link" onClick={() => setEditing(`${stage}-${i}`)} aria-label={`Use my price for ${l.name}`}>Use my price</Button>)}
                      </td>
                      <td>{lakh(l.amount.likely)}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function OwnPrice({ projectId, itemId, current, onDone }: { projectId: string; itemId: string; current?: number; onDone: () => void }) {
  const set = useSetPrice(projectId);
  const [value, setValue] = useState(current ? String(current / 100) : '');
  const rupees = Number(value);
  return (
    <div className="own-price">
      <TextField label="Your price per unit (₹)" type="number" min={1} step="any" value={value} onChange={e => setValue(e.target.value)}
        error={set.error ? describeError(set.error) : undefined} hint="Used in the next estimate, marked as your price." />
      <div className="button-row">
        <Button variant="secondary" disabled={!(rupees > 0)} busy={set.isPending}
          onClick={() => set.mutate({ itemId, pricePaise: Math.round(rupees * 100) }, { onSuccess: onDone })}>Save</Button>
        {current !== undefined && <Button variant="link" onClick={() => set.mutate({ itemId, pricePaise: null }, { onSuccess: onDone })}>Use the catalog price</Button>}
        <Button variant="link" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
