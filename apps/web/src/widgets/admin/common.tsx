import type { ReactNode } from 'react';
import { ApiError, describeError } from '../../shared/api';
import { Alert, TextField } from '../../shared/ui';
import type { Change } from '../../shared/lib/diff';
import { humanize, rupees } from '../../shared/lib/format';

/** A number input that keeps an empty box empty (NaN) instead of turning it into 0; the server rejects it with a message. */
export function NumberField({ label, value, onChange, error, hint, step = 'any', scale = 1 }: {
  label: string; value: number; onChange: (v: number) => void; error?: string; hint?: string; step?: string;
  /** Shown divided by scale, stored multiplied: paise shown as rupees with scale 100. */
  scale?: number;
}) {
  return (
    <TextField label={label} hint={hint} error={error} type="number" step={step} inputMode="decimal"
      value={Number.isNaN(value) ? '' : String(value / scale)}
      onChange={e => onChange(e.target.value === '' ? NaN : Math.round(Number(e.target.value) * scale * 1e6) / 1e6)} />
  );
}

const LABEL: Record<string, string> = {
  priceDate: 'Price date', gstPct: 'GST %', wastagePct: 'Wastage %', labourGstPct: 'GST on labour %', maxFar: 'Floor area ratio',
  minRoomArea: 'Minimum room area', minCostPerSqftPaise: 'Minimum cost a sq ft', sbcKnPerM2ByType: 'Bearing capacity (kN/m²)',
  groundwaterDepthM: 'Groundwater depth (m)', parkingSlotArea: 'Parking slot', active: 'Active',
};
const word = (k: string) => LABEL[k] ?? humanize(k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
/** "setbacks.front" → "Setbacks › Front"; "soilDefaults.soilType" → "Soil defaults › Soil type". */
export const pathLabel = (p: string) => p.split('.').map(word).join(' › ');
const show = (v: unknown) => (v === undefined ? '—' : v === null ? 'none' : typeof v === 'number' && Number.isNaN(v) ? 'empty' : String(v));

/** Money in price lists and rules is paise; people read rupees. */
export const money = (path: string, v: unknown) =>
  typeof v === 'number' && /(\.(low|likely|high)|minCostPerSqftPaise\.[a-z_]+)$/.test(path) ? rupees(v) : show(v);

export function ChangeTable({ changes, caption, format }: { changes: Change[]; caption: string; format?: (path: string, v: unknown) => string }) {
  if (!changes.length) return <p className="hint">{caption}: nothing changed.</p>;
  const f = format ?? ((_p: string, v: unknown) => show(v));
  return (
    <div className="table-wrap">
      <table className="changes">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">What</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>{changes.map(c => <tr key={c.path}><th scope="row">{pathLabel(c.path)}</th><td>{f(c.path, c.before)}</td><td>{f(c.path, c.after)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

/** A server refusal with every field problem listed (FR-ADM-12). */
export function ProblemAlert({ error, title }: { error: unknown; title: string }) {
  if (!error) return null;
  const list = error instanceof ApiError ? error.problem.errors ?? [] : [];
  return (
    <Alert title={title}>
      {describeError(error)}
      {list.length > 0 && <ul className="issues">{list.map((e, i) => <li key={i}>{e.path ? <><code>{pathLabel(e.path.replace(/^\//, '').replaceAll('/', '.'))}</code>: </> : null}{e.message}</li>)}</ul>}
    </Alert>
  );
}

export const fieldError = (error: unknown) => (path: string) => (error instanceof ApiError ? error.fieldErrors[path] : undefined);

export function Revision({ placeholder, children }: { placeholder: boolean; children: ReactNode }) {
  return <>{children} {placeholder && <span className="badge badge-warn">placeholder</span>}</>;
}
