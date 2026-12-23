import { useMemo, useState } from 'react';
import type { PriceCatalog } from '@housevision/estimation';
import { publishCatalog, useAdminRefresh, useCatalog, useCatalogs, type CatalogInput, type CatalogSummary } from '../../entities/admin';
import { applyPriceCsv } from '../../features/admin/csv';
import { diff } from '../../shared/lib/diff';
import { dateTime, humanize, rupees } from '../../shared/lib/format';
import { Alert, Button, Card, Spinner, TextField } from '../../shared/ui';
import { ChangeTable, fieldError, money, NumberField, ProblemAlert, Revision } from './common';

type Draft = { input: CatalogInput; base?: PriceCatalog; title: string };
const today = () => new Date().toISOString().slice(0, 10);
const byRegion = (items: CatalogSummary[]) => {
  const m = new Map<string, CatalogSummary[]>();
  for (const i of items) m.set(i.region, [...(m.get(i.region) ?? []), i]);
  return [...m.entries()];
};
const toInput = (c: PriceCatalog, extra: Partial<CatalogInput> = {}): CatalogInput => {
  const { version: _v, ...rest } = c;
  return { ...structuredClone(rest), ...extra };
};

/** Material prices, labour and estimation factors per region (FR-ADM-05, 06, 07, 09, 10, 12). */
export function PricesAdmin() {
  const list = useCatalogs();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [published, setPublished] = useState<string>();
  const current = useCatalog(selected);
  const newest = useMemo(() => new Map(byRegion(list.data ?? []).map(([r, revs]) => [r, revs[0]])), [list.data]);
  const newestOfSelected = current.data ? newest.get(current.data.region) : undefined;
  const newestCatalog = useCatalog(newestOfSelected?.version ?? '');

  if (list.isPending) return <Spinner label="Loading prices" />;
  if (!list.data) return <Alert>Prices are not available right now.</Alert>;
  if (draft) return (
    <CatalogEditor key={draft.title} draft={draft} onCancel={() => setDraft(null)}
      onPublished={c => { setDraft(null); setSelected(c.version); setPublished(c.version); }} />
  );
  const c = current.data;
  const isNewest = c && newestOfSelected?.version === c.version;
  return (
    <div className="admin-split">
      <Card>
        <h2>Price lists</h2>
        <p className="hint">Estimates use the newest list of the most specific region. Saved estimates keep the list they were priced with.</p>
        {byRegion(list.data).map(([region, revs]) => (
          <div key={region} className="revisions">
            <h3>{region}</h3>
            <ul>{revs.map(r => (
              <li key={r.version}>
                <Button variant="link" aria-current={selected === r.version} onClick={() => { setSelected(r.version); setPublished(undefined); }}>
                  <Revision placeholder={r.placeholder}>{r.version}</Revision>
                </Button>
                <span className="hint"> prices of {r.priceDate}</span>
              </li>))}</ul>
          </div>
        ))}
        <Button variant="secondary" disabled={!c}
          onClick={() => c && setDraft({ title: 'New region', input: toInput(c, { region: '', source: '', placeholder: false, priceDate: today() }) })}>
          Add a region
        </Button>
      </Card>
      <div>
        {published && <Alert tone="success">Published {published}. New estimates use it; saved estimates keep their prices.</Alert>}
        {!selected && <p className="empty">Choose a price list to see it.</p>}
        {selected && current.isPending && <Spinner />}
        {c && (
          <Card>
            <div className="page-head">
              <div>
                <h2><Revision placeholder={c.placeholder}>{c.version}</Revision></h2>
                <p className="hint">Prices of {c.priceDate} · {c.source}</p>
              </div>
              {isNewest
                ? <Button onClick={() => setDraft({ title: `Change ${c.region} prices`, base: c, input: toInput(c, { priceDate: today() }) })}>Change these prices</Button>
                : <Button variant="secondary" disabled={!newestCatalog.data}
                    onClick={() => newestCatalog.data && setDraft({ title: `Restore ${c.version}`, base: newestCatalog.data, input: toInput(c, { source: `Restored from ${c.version}`, reason: `Restore ${c.version}` }) })}>
                    Restore this list
                  </Button>}
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th scope="col">Item</th><th scope="col">Unit</th><th scope="col">Likely</th><th scope="col">Range</th><th scope="col">GST</th></tr></thead>
                <tbody>{c.items.map(i => (
                  <tr key={i.id}><th scope="row">{i.name}</th><td>{i.unit}</td><td>{rupees(i.price.likely)}</td><td>{rupees(i.price.low)} to {rupees(i.price.high)}</td><td>{i.gstPct}%</td></tr>))}</tbody>
              </table>
            </div>
            <p className="hint">Published {dateTime(list.data.find(x => x.version === c.version)?.createdAt ?? new Date().toISOString())}</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function CatalogEditor({ draft, onCancel, onPublished }: { draft: Draft; onCancel: () => void; onPublished: (c: PriceCatalog) => void }) {
  const [v, setV] = useState<CatalogInput>(draft.input);
  const [factorsText, setFactorsText] = useState(() => JSON.stringify(draft.input.factors, null, 2));
  const [csv, setCsv] = useState<{ errors: string[]; changed?: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const refresh = useAdminRefresh();
  const err = fieldError(error);
  const set = (f: (d: CatalogInput) => void) => setV(prev => { const d = structuredClone(prev); f(d); return d; });
  const isNew = !draft.base;

  const factors = useMemo(() => { try { return { ok: true as const, value: JSON.parse(factorsText) as CatalogInput['factors'] }; } catch (e) { return { ok: false as const, message: (e as Error).message }; } }, [factorsText]);
  const next = factors.ok ? { ...v, factors: factors.value } : v;
  const changes = draft.base ? diff(toInput(draft.base), next, ['reason', 'region']) : [];

  const importCsv = async (file: File) => {
    const r = applyPriceCsv(await file.text(), v.items);
    setCsv({ errors: r.errors, changed: r.changed });
    if (r.items) set(d => { d.items = r.items!; });
  };
  const publish = async () => {
    if (!factors.ok) return;
    setBusy(true); setError(undefined);
    try {
      const c = await publishCatalog({ ...next, reason: v.reason?.trim() || undefined });
      await refresh();
      onPublished(c);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Card className="admin-editor">
      <h2>{draft.title}</h2>
      <p className="hint">Publishing creates the next revision. Saved estimates keep the prices they were made with (FR-ADM-09). Prices are in rupees.</p>
      <ProblemAlert error={error} title="Not published" />
      <div className="grid">
        {isNew
          ? <TextField label="Region" hint="e.g. IN-KA" value={v.region} onChange={e => set(d => { d.region = e.target.value; })} error={err('/region')} />
          : <TextField label="Region" value={v.region} readOnly />}
        <TextField label="Prices as of" type="date" value={v.priceDate} onChange={e => set(d => { d.priceDate = e.target.value; })} error={err('/priceDate')} />
        <TextField label="Source" hint="Where the prices come from" value={v.source} onChange={e => set(d => { d.source = e.target.value; })} error={err('/source')} />
      </div>
      <label className="check"><input type="checkbox" checked={v.placeholder} onChange={e => set(d => { d.placeholder = e.target.checked; })} /> These are placeholder prices, not market rates</label>

      <fieldset>
        <legend>Import from a spreadsheet</legend>
        <p className="hint">Save the sheet as CSV with the columns id, low, likely, high (rupees) and optionally gstPct, wastagePct. If any row is wrong, nothing changes and every problem is listed.</p>
        <input type="file" accept=".csv,text/csv" aria-label="Price file (CSV)" onChange={e => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ''; }} />
        {csv && (csv.errors.length
          ? <Alert title="The file was not used">{<ul className="issues">{csv.errors.map((m, i) => <li key={i}>{m}</li>)}</ul>}</Alert>
          : <Alert tone="success">Updated {csv.changed} {csv.changed === 1 ? 'item' : 'items'} from the file. Check the changes below, then publish.</Alert>)}
      </fieldset>

      <div className="table-wrap">
        <table className="price-table">
          <caption>Materials</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">Low ₹</th><th scope="col">Likely ₹</th><th scope="col">High ₹</th><th scope="col">GST %</th><th scope="col">Wastage %</th></tr></thead>
          <tbody>{v.items.map((it, n) => (
            <tr key={it.id}>
              <th scope="row">{it.name}<br /><span className="hint">{it.id} · per {it.unit}</span></th>
              {(['low', 'likely', 'high'] as const).map(k => (
                <td key={k}><NumberField label={`${it.name}, ${k}`} scale={100} value={it.price[k]} onChange={x => set(d => { d.items[n].price[k] = Math.round(x); })} error={err(`/items/${n}/price/${k}`)} /></td>))}
              <td><NumberField label={`${it.name}, GST`} value={it.gstPct} onChange={x => set(d => { d.items[n].gstPct = x; })} /></td>
              <td><NumberField label={`${it.name}, wastage`} value={it.wastagePct} onChange={x => set(d => { d.items[n].wastagePct = x; })} /></td>
            </tr>))}</tbody>
        </table>
      </div>

      <fieldset><legend>Labour (₹ a sq ft of built-up area)</legend>
        <div className="table-wrap"><table className="price-table">
          <thead><tr><th scope="col">Construction</th><th scope="col">Low</th><th scope="col">Likely</th><th scope="col">High</th></tr></thead>
          <tbody>{Object.keys(v.labour).map(t => (
            <tr key={t}><th scope="row">{humanize(t)}</th>
              {(['low', 'likely', 'high'] as const).map(k => (
                <td key={k}><NumberField label={`Labour ${humanize(t)}, ${k}`} scale={100} value={v.labour[t as keyof typeof v.labour][k]} onChange={x => set(d => { d.labour[t as keyof typeof d.labour][k] = Math.round(x); })} /></td>))}
            </tr>))}</tbody>
        </table></div>
        <NumberField label="GST on labour (%)" value={v.labourGstPct} onChange={x => set(d => { d.labourGstPct = x; })} error={err('/labourGstPct')} />
      </fieldset>

      <details className="factors">
        <summary>Estimation factors (advanced)</summary>
        <p className="hint">Mix ratios, wall thicknesses, steel per cubic metre, foundation sizes, labour shares and uncertainty, as JSON. The service checks every value before publishing.</p>
        <textarea aria-label="Estimation factors (JSON)" rows={14} value={factorsText} onChange={e => setFactorsText(e.target.value)} spellCheck={false} />
        {!factors.ok && <p className="error">Not valid JSON: {factors.message}</p>}
      </details>

      {draft.base ? <ChangeTable caption={`Changes from ${draft.base.version}`} changes={changes} format={money} /> : <p className="hint">The first price list for this region.</p>}
      <TextField label="Reason for the change" hint="Kept in the audit log" value={v.reason ?? ''} onChange={e => set(d => { d.reason = e.target.value; })} />
      <div className="actions">
        <Button busy={busy} disabled={!factors.ok || (!isNew && changes.length === 0)} onClick={() => void publish()}>Publish price list</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  );
}
