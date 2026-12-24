import { Link, useSearchParams } from 'react-router-dom';
import { compareEstimates, type LineChange } from '@housevision/estimation';
import { STAGE_LABEL, useEstimate, type Estimate } from '../entities/estimate';
import { describeError } from '../shared/api';
import { Alert, Card, Spinner } from '../shared/ui';
import { dateTime, lakh } from '../shared/lib/format';

const UNIT: Record<string, string> = { m2: 'm²', m3: 'm³', sqft: 'sq ft', nos: 'nos', kg: 'kg', bag: 'bags' };
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
/** A signed amount: +₹1.2 lakh, −₹40,000, or "none". Less than a rupee is rounding left from splitting a line. */
export const signed = (paise: number) => (Math.abs(paise) < 100 ? 'none' : `${paise > 0 ? '+' : '−'}${lakh(Math.abs(paise))}`);

/**
 * FR-EST-26: two saved estimates side by side, with each difference put down to the design or to prices. The earlier
 * one is always "before". The arithmetic is @housevision/estimation's compareEstimates, so it needs no server call.
 */
export function EstimateComparePage() {
  const [params] = useSearchParams();
  const a = useEstimate(params.get('from') ?? ''), b = useEstimate(params.get('to') ?? '');
  if (!params.get('from') || !params.get('to')) return <main id="main" className="page"><Alert>Choose two estimates to compare.</Alert></main>;
  if (a.isPending || b.isPending) return <main id="main" className="page"><Spinner label="Loading estimates" /></main>;
  if (!a.data || !b.data) return <main id="main" className="page"><Alert>{describeError(a.error ?? b.error)}</Alert></main>;
  const [before, after] = a.data.createdAt <= b.data.createdAt ? [a.data, b.data] : [b.data, a.data];
  return <Comparison before={before} after={after} />;
}

function Comparison({ before, after }: { before: Estimate; after: Estimate }) {
  const c = compareEstimates({ result: before.result, inputs: before.inputs }, { result: after.result, inputs: after.inputs });
  const parts = [
    { key: 'design', label: 'Design and site changes', value: c.design, hint: 'Quantities: rooms, walls, openings, finishes chosen, and the construction and foundation inputs.' },
    { key: 'price', label: 'Price changes', value: c.price, hint: 'Rates: a newer price catalog, or your own prices.' },
    { key: 'contingency', label: 'Contingency setting', value: c.contingency, hint: 'Only the change in its percentage; the rest follows the other two.' },
  ];
  const biggest = Math.max(1, ...parts.map(p => Math.abs(p.value)));
  return (
    <main id="main" className="page">
      <p><Link to={`/estimates/${after.id}`}>← Back to the later estimate</Link></p>
      <h1>Compare estimates</h1>
      {before.designId !== after.designId && <Alert tone="info">These are estimates of two different designs, so most of the difference is the design.</Alert>}
      <div className="compare-heads">
        <Card>
          <h2>Before</h2>
          <p className="cost-total">{lakh(c.from)}</p>
          <p className="hint">Saved {dateTime(before.createdAt)} · <Link to={`/estimates/${before.id}`}>open</Link></p>
        </Card>
        <Card>
          <h2>After</h2>
          <p className="cost-total">{lakh(c.to)}</p>
          <p className="hint">Saved {dateTime(after.createdAt)} · <Link to={`/estimates/${after.id}`}>open</Link></p>
        </Card>
      </div>
      <Card>
        <h2>Why it changed</h2>
        <p className="cost-change"><strong>{Math.abs(c.change) < 100 ? 'No change in the likely cost' : `${signed(c.change)} likely cost`}</strong></p>
        <p className="hint">With GST, and each with its share of the contingency, so the three add up to the change.</p>
        <dl className="why">
          {parts.map(p => (
            <div key={p.key} className={`why-${p.key}`}>
              <dt>{p.label}</dt>
              <dd>
                <span className="amount">{signed(p.value)}</span>
                <span className="bar" aria-hidden="true"><span className={p.value < 0 ? 'down' : 'up'} style={{ width: `${(100 * Math.abs(p.value)) / biggest}%` }} /></span>
                <span className="hint">{p.hint}</span>
              </dd>
            </div>
          ))}
        </dl>
        <ul>{c.notes.map(n => <li key={n}>{n}</li>)}</ul>
      </Card>
      {c.lines.length > 0 && <Changes c={c} />}
    </main>
  );
}

function Changes({ c }: { c: ReturnType<typeof compareEstimates> }) {
  return (
    <Card>
      <h2>What changed, line by line</h2>
      <p className="hint">Likely amounts with GST, before contingency. Largest change first.</p>
      {c.byStage.length > 0 && (
        <div className="table-wrap">
          <table className="lines">
            <caption>By stage</caption>
            <thead><tr><th scope="col">Stage</th><th scope="col">Design</th><th scope="col">Prices</th></tr></thead>
            <tbody>{c.byStage.map(s => <tr key={s.stage}><th scope="row">{STAGE_LABEL[s.stage]}</th><td className="num">{signed(s.design)}</td><td className="num">{signed(s.price)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="table-wrap">
        <table className="lines">
          <caption>By item</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Cost a unit</th><th scope="col">Design</th><th scope="col">Prices</th><th scope="col">Change</th></tr></thead>
          <tbody>{c.lines.map(l => <Row key={`${l.stage}-${l.item}`} l={l} />)}</tbody>
        </table>
      </div>
    </Card>
  );
}

function Row({ l }: { l: LineChange }) {
  const unit = UNIT[l.unit] ?? l.unit;
  const span = (from: string, to: string) => (from === to ? from : `${from} → ${to}`);
  return (
    <tr>
      <th scope="row">{l.name}<br /><span className="hint">{STAGE_LABEL[l.stage]}</span></th>
      <td>{span(`${num(l.quantity.from)} ${unit}`, `${num(l.quantity.to)} ${unit}`)}</td>
      <td>{span(l.quantity.from ? lakh(l.unitCost.from) : '–', l.quantity.to ? lakh(l.unitCost.to) : '–')}</td>
      <td className="num">{signed(l.design)}</td>
      <td className="num">{signed(l.price)}</td>
      <td className="num"><strong>{signed(l.to - l.from)}</strong></td>
    </tr>
  );
}
