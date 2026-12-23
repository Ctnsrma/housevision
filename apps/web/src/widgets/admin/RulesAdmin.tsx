import { useMemo, useState } from 'react';
import {
  publishRuleSet, useAdminRefresh, useRuleSet, useRuleSets, type RuleSet, type RuleSetInput, type RuleSetSummary, type SoilType,
} from '../../entities/admin';
import { diff } from '../../shared/lib/diff';
import { dateTime, humanize } from '../../shared/lib/format';
import { Alert, Button, Card, SelectField, Spinner, TextField } from '../../shared/ui';
import { ChangeTable, fieldError, money, NumberField, ProblemAlert, Revision } from './common';

type Draft = { input: RuleSetInput; base?: RuleSet; title: string };

const byRegion = (items: RuleSetSummary[]) => {
  const m = new Map<string, RuleSetSummary[]>();
  for (const i of items) m.set(i.region, [...(m.get(i.region) ?? []), i]);
  return [...m.entries()];
};
const toInput = (r: RuleSet, extra: Partial<RuleSetInput> = {}): RuleSetInput => {
  const { version: _v, ...rest } = r;
  return { ...structuredClone(rest), ...extra };
};

/** Regional rules (FR-ADM-04, 09, 10, 12): every revision kept; a change or a restore publishes the next one. */
export function RulesAdmin() {
  const list = useRuleSets();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [published, setPublished] = useState<string>();
  const current = useRuleSet(selected);
  const newest = useMemo(() => new Map(byRegion(list.data ?? []).map(([r, revs]) => [r, revs[0]])), [list.data]);
  const newestOfSelected = current.data ? newest.get(current.data.region) : undefined;
  const newestRules = useRuleSet(newestOfSelected?.version ?? '');

  if (list.isPending) return <Spinner label="Loading rules" />;
  if (!list.data) return <Alert>Rules are not available right now.</Alert>;
  if (draft) return (
    <RuleSetEditor key={draft.title} draft={draft} onCancel={() => setDraft(null)}
      onPublished={r => { setDraft(null); setSelected(r.version); setPublished(r.version); }} />
  );

  const isNewest = current.data && newestOfSelected?.version === current.data.version;
  return (
    <div className="admin-split">
      <Card>
        <h2>Regions</h2>
        <p className="hint">A project uses the newest revision of the most specific region that has rules (IN-PB-LDH, then IN-PB, then IN).</p>
        {byRegion(list.data).map(([region, revs]) => (
          <div key={region} className="revisions">
            <h3>{region}</h3>
            <ul>{revs.map(r => (
              <li key={r.version}>
                <Button variant="link" aria-current={selected === r.version} onClick={() => { setSelected(r.version); setPublished(undefined); }}>
                  <Revision placeholder={r.placeholder}>{r.version}</Revision>
                </Button>
                <span className="hint"> {dateTime(r.createdAt)}</span>
              </li>))}</ul>
          </div>
        ))}
        <Button variant="secondary" disabled={!current.data}
          onClick={() => current.data && setDraft({ title: 'New region', input: toInput(current.data, { region: '', source: '', placeholder: true }) })}>
          Add a region
        </Button>
        {!current.data && <p className="hint">Choose a revision to start a new region from its values.</p>}
      </Card>
      <div>
        {published && <Alert tone="success">Published {published}. New requirement versions use it; existing ones keep the rules they were checked with.</Alert>}
        {!selected && <p className="empty">Choose a revision to see its values.</p>}
        {selected && current.isPending && <Spinner />}
        {current.data && (
          <Card>
            <div className="page-head">
              <div>
                <h2><Revision placeholder={current.data.placeholder}>{current.data.version}</Revision></h2>
                <p className="hint">{current.data.source}</p>
              </div>
              {isNewest
                ? <Button onClick={() => setDraft({ title: `Change ${current.data!.region}`, base: current.data, input: toInput(current.data!, { source: current.data!.source }) })}>Change these rules</Button>
                : <Button variant="secondary" disabled={!newestRules.data}
                    onClick={() => newestRules.data && setDraft({ title: `Restore ${current.data!.version}`, base: newestRules.data, input: toInput(current.data!, { source: `Restored from ${current.data!.version}`, reason: `Restore ${current.data!.version}` }) })}>
                    Restore this revision
                  </Button>}
            </div>
            <RuleSummary r={current.data} />
          </Card>
        )}
      </div>
    </div>
  );
}

function RuleSummary({ r }: { r: RuleSet }) {
  return (
    <dl className="facts">
      <dt>Setbacks</dt><dd>front {r.setbacks.front}, rear {r.setbacks.rear}, left {r.setbacks.left}, right {r.setbacks.right} ft</dd>
      <dt>Floor area ratio</dt><dd>up to {r.maxFar}</dd>
      <dt>Seismic zone</dt><dd>{r.seismicZone}</dd>
      <dt>Minimum room areas</dt><dd>{Object.entries(r.minRoomArea).map(([k, v]) => `${humanize(k)} ${v}`).join(', ')} sq ft</dd>
      <dt>Minimum cost</dt><dd>{Object.entries(r.minCostPerSqftPaise).map(([k, v]) => `${humanize(k)} ₹${v / 100}`).join(', ')} a sq ft</dd>
      <dt>Soil defaults</dt><dd>{humanize(r.soilDefaults.soilType)}, groundwater at {r.soilDefaults.groundwaterDepthM} m</dd>
    </dl>
  );
}

function RuleSetEditor({ draft, onCancel, onPublished }: { draft: Draft; onCancel: () => void; onPublished: (r: RuleSet) => void }) {
  const [v, setV] = useState<RuleSetInput>(draft.input);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const refresh = useAdminRefresh();
  const err = fieldError(error);
  const set = (f: (d: RuleSetInput) => void) => setV(prev => { const d = structuredClone(prev); f(d); return d; });
  const isNew = !draft.base;
  const changes = draft.base ? diff(toInput(draft.base), v, ['reason', 'region']) : [];

  const publish = async () => {
    setBusy(true); setError(undefined);
    try {
      const r = await publishRuleSet({ ...v, reason: v.reason?.trim() || undefined });
      await refresh();
      onPublished(r);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Card className="admin-editor">
      <h2>{draft.title}</h2>
      <p className="hint">Publishing creates the next revision. Existing designs and requirement versions keep the rules they were checked with (FR-ADM-09).</p>
      <ProblemAlert error={error} title="Not published" />
      <div className="grid">
        {isNew
          ? <TextField label="Region" hint="e.g. IN-KA or IN-KA-BLR" value={v.region} onChange={e => set(d => { d.region = e.target.value; })} error={err('/region')} />
          : <TextField label="Region" value={v.region} readOnly />}
        <TextField label="Source" hint="The bye-law or document the values come from" value={v.source} onChange={e => set(d => { d.source = e.target.value; })} error={err('/source')} />
      </div>
      <label className="check"><input type="checkbox" checked={v.placeholder} onChange={e => set(d => { d.placeholder = e.target.checked; })} /> These are placeholder values, not sourced data</label>

      <fieldset><legend>Setbacks (ft)</legend><div className="grid">
        {(['front', 'rear', 'left', 'right'] as const).map(s => (
          <NumberField key={s} label={humanize(s)} value={v.setbacks[s]} onChange={x => set(d => { d.setbacks[s] = x; })} error={err(`/setbacks/${s}`)} />))}
      </div></fieldset>

      <fieldset><legend>Limits</legend><div className="grid">
        <NumberField label="Floor area ratio, at most" value={v.maxFar} onChange={x => set(d => { d.maxFar = x; })} error={err('/maxFar')} />
        <SelectField label="Seismic zone" value={v.seismicZone} onChange={e => set(d => { d.seismicZone = e.target.value as RuleSetInput['seismicZone']; })}
          options={['II', 'III', 'IV', 'V'].map(z => ({ value: z, label: z }))} />
        <NumberField label="Circulation factor" hint="Multiplier on room minimums for walls and passages" value={v.circulationFactor} onChange={x => set(d => { d.circulationFactor = x; })} error={err('/circulationFactor')} />
        <NumberField label="Parking slot (sq ft)" value={v.parkingSlotArea} onChange={x => set(d => { d.parkingSlotArea = x; })} error={err('/parkingSlotArea')} />
        <NumberField label="Interiors factor" hint="Minimum cost multiplier when the budget includes interiors" value={v.interiorsFactor} onChange={x => set(d => { d.interiorsFactor = x; })} error={err('/interiorsFactor')} />
      </div></fieldset>

      <fieldset><legend>Minimum room areas (sq ft)</legend><div className="grid">
        {Object.keys(v.minRoomArea).map(k => (
          <NumberField key={k} label={humanize(k)} value={v.minRoomArea[k]} onChange={x => set(d => { d.minRoomArea[k] = x; })} error={err(`/minRoomArea/${k}`)} />))}
      </div></fieldset>

      <fieldset><legend>Minimum construction cost (₹ a sq ft)</legend><div className="grid">
        {Object.keys(v.minCostPerSqftPaise).map(k => (
          <NumberField key={k} label={humanize(k)} scale={100} value={v.minCostPerSqftPaise[k]} onChange={x => set(d => { d.minCostPerSqftPaise[k] = Math.round(x); })} error={err(`/minCostPerSqftPaise/${k}`)} />))}
      </div></fieldset>

      <fieldset><legend>Soil defaults, used until a site has its own values</legend><div className="grid">
        <SelectField label="Soil type" value={v.soilDefaults.soilType} onChange={e => set(d => { d.soilDefaults.soilType = e.target.value as SoilType; })}
          options={Object.keys(v.soilDefaults.sbcKnPerM2ByType).map(s => ({ value: s, label: humanize(s) }))} />
        <NumberField label="Groundwater depth (m)" value={v.soilDefaults.groundwaterDepthM} onChange={x => set(d => { d.soilDefaults.groundwaterDepthM = x; })} error={err('/soilDefaults/groundwaterDepthM')} />
        {(Object.keys(v.soilDefaults.sbcKnPerM2ByType) as SoilType[]).map(s => (
          <NumberField key={s} label={`Bearing capacity, ${s} (kN/m²)`} value={v.soilDefaults.sbcKnPerM2ByType[s]} onChange={x => set(d => { d.soilDefaults.sbcKnPerM2ByType[s] = x; })} error={err(`/soilDefaults/sbcKnPerM2ByType/${s}`)} />))}
      </div></fieldset>

      {draft.base ? <ChangeTable caption={`Changes from ${draft.base.version}`} changes={changes} format={money} /> : <p className="hint">The first rules for this region.</p>}
      <TextField label="Reason for the change" hint="Kept in the audit log" value={v.reason ?? ''} onChange={e => set(d => { d.reason = e.target.value; })} error={err('/reason')} />
      <div className="actions">
        <Button busy={busy} disabled={!isNew && changes.length === 0} onClick={() => void publish()}>Publish revision</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  );
}
