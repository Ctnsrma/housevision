import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CONSTRUCTION, EXTRAS, POINTER_TO_FIELD, STYLES, emptyForm, fromDocument, movePriority, toDocument,
  useLatestRequirement, useSaveRequirement, type FormErrors, type FormState, type RequirementVersion,
} from '../entities/requirement';
import { ApiError, describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, SelectField, Spinner, TextField } from '../shared/ui';
import { humanize, rupees, sqft } from '../shared/lib/format';
import { applyFields } from '../entities/ai';
import { RequirementAssist } from './RequirementAssist';

const opts = (xs: readonly string[]) => xs.map(x => ({ value: x, label: humanize(x) }));

/** FR-REQ-01..20, 28: the requirement form. Saving creates a new version; the engine's check comes back with it. */
export function RequirementForm({ projectId, editable }: { projectId: string; editable: boolean }) {
  const latest = useLatestRequirement(projectId);
  const save = useSaveRequirement(projectId);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState<string>();
  const key = useRef(newIdempotencyKey()); // one key per intended save, so a retried click is not a second version
  const loaded = useRef(false);

  useEffect(() => {
    if (latest.data && !loaded.current) { setForm(fromDocument(latest.data.document)); loaded.current = true; }
  }, [latest.data]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setForm(f => ({ ...f, [k]: v })); key.current = newIdempotencyKey(); };
  const unit = form.unit === 'm' ? 'm' : 'ft';

  async function submit(complete: boolean) {
    const { document, errors: local } = toDocument(form, latest.data?.document);
    setErrors(local); setServerError(undefined);
    if (!document) return;
    try {
      await save.mutateAsync({ document, complete, key: key.current });
      key.current = newIdempotencyKey();
    } catch (e) {
      // A definite refusal frees the key; after a network or server error the save may have happened, so a retry keeps it.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) key.current = newIdempotencyKey();
      if (e instanceof ApiError && e.problem.errors?.length) {
        const mapped: FormErrors = {};
        for (const x of e.problem.errors) { const f = POINTER_TO_FIELD[x.path]; if (f) mapped[f] = x.message; }
        setErrors(mapped);
      }
      setServerError(describeError(e));
    }
  }

  if (latest.isPending) return <Spinner label="Loading requirements" />;
  if (latest.isError) return <Alert>{describeError(latest.error)}</Alert>;
  const disabled = !editable || save.isPending;

  return (
    <form className="requirement-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(false); }} noValidate aria-describedby="req-status">
      <div id="req-status">
        {latest.data && <VersionStatus v={latest.data} />}
        {!editable && <Alert tone="info">Only the Owner and Architect can change requirements.</Alert>}
        {serverError && <Alert>{serverError}</Alert>}
      </div>
      {editable && <RequirementAssist projectId={projectId} onApply={fields => { setForm(f => applyFields(f, fields)); key.current = newIdempotencyKey(); }} />}
      <fieldset disabled={disabled}>
        <legend>Plot and size</legend>
        <div className="grid">
          <SelectField label="Units" value={form.unit} options={[{ value: 'ft', label: 'Feet' }, { value: 'm', label: 'Metres' }]} onChange={e => set('unit', e.target.value as 'ft' | 'm')} />
          <TextField label={`Plot width (${unit})`} inputMode="decimal" value={form.plotWidth} error={errors.plotWidth} onChange={e => set('plotWidth', e.target.value)} />
          <TextField label={`Plot depth (${unit})`} inputMode="decimal" value={form.plotDepth} error={errors.plotDepth} onChange={e => set('plotDepth', e.target.value)} />
          <TextField label={`Built-up area (sq ${unit}, all floors)`} inputMode="decimal" value={form.builtUpArea} error={errors.builtUpArea} onChange={e => set('builtUpArea', e.target.value)} />
          <SelectField label="Floors" value={form.floors} error={errors.floors} options={['1', '2', '3', '4'].map(v => ({ value: v, label: v === '1' ? 'Ground only' : `G + ${Number(v) - 1}` }))} onChange={e => set('floors', e.target.value)} />
          <SelectField label="Construction" value={form.constructionType} options={opts(CONSTRUCTION)} onChange={e => set('constructionType', e.target.value as FormState['constructionType'])} />
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>Rooms</legend>
        <div className="grid">
          <TextField label="Bedrooms" type="number" min={0} max={12} value={form.bedrooms} error={errors.bedrooms} onChange={e => set('bedrooms', e.target.value)} />
          <TextField label="Bathrooms" type="number" min={0} max={12} value={form.bathrooms} error={errors.bathrooms} onChange={e => set('bathrooms', e.target.value)} />
          <TextField label="Attached bathrooms" type="number" min={0} max={12} value={form.attachedBathrooms} error={errors.attachedBathrooms} onChange={e => set('attachedBathrooms', e.target.value)} />
          <TextField label="Kitchens" type="number" min={0} max={4} value={form.kitchens} error={errors.kitchens} onChange={e => set('kitchens', e.target.value)} />
          <TextField label="Parking slots" type="number" min={0} max={6} value={form.parkingSlots} error={errors.parkingSlots} onChange={e => set('parkingSlots', e.target.value)} />
          <SelectField label="Living and dining" value={form.livingDining} options={[{ value: 'combined', label: 'Combined' }, { value: 'separate', label: 'Separate rooms' }]} onChange={e => set('livingDining', e.target.value as FormState['livingDining'])} />
        </div>
        <div className="checks" role="group" aria-label="Extra rooms">
          {EXTRAS.map(x => (
            <label key={x}><input type="checkbox" checked={form.extras.includes(x)}
              onChange={e => set('extras', e.target.checked ? [...form.extras, x] : form.extras.filter(y => y !== x))} /> {humanize(x)}</label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>Budget and style</legend>
        <div className="grid">
          <TextField label="Budget (₹)" inputMode="numeric" value={form.budgetRupees} error={errors.budgetRupees}
            hint={Number(form.budgetRupees) > 0 ? rupees(Number(form.budgetRupees) * 100) : undefined} onChange={e => set('budgetRupees', e.target.value)} />
          <SelectField label="Style" value={form.style} options={opts(STYLES)} onChange={e => set('style', e.target.value as FormState['style'])} />
        </div>
        <label className="inline"><input type="checkbox" checked={form.budgetIncludesInteriors} onChange={e => set('budgetIncludesInteriors', e.target.checked)} /> Budget includes interiors and finishes</label>
        <label className="inline"><input type="checkbox" checked={form.vastu} onChange={e => set('vastu', e.target.checked)} /> Follow Vastu guidelines</label>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>What matters most</legend>
        <p className="hint" id="prio-hint">Rank the four goals. Designs are scored with these weights.</p>
        <ol className="priorities" aria-describedby="prio-hint">
          {form.priorities.map((p, i) => (
            <li key={p}>
              <span>{i + 1}. {humanize(p)}{p === 'vastu' && !form.vastu ? ' (off)' : ''}</span>
              <span>
                <Button type="button" variant="secondary" aria-label={`Move ${p} up`} disabled={disabled || i === 0} onClick={() => set('priorities', movePriority(form.priorities, p, -1))}>↑</Button>
                <Button type="button" variant="secondary" aria-label={`Move ${p} down`} disabled={disabled || i === form.priorities.length - 1} onClick={() => set('priorities', movePriority(form.priorities, p, 1))}>↓</Button>
              </span>
            </li>
          ))}
        </ol>
        <TextField label="Notes (optional)" value={form.notes} error={errors.notes} onChange={e => set('notes', e.target.value)} />
      </fieldset>
      {editable && (
        <div className="actions">
          <Button type="submit" variant="secondary" busy={save.isPending}>Save draft version</Button>
          <Button type="button" busy={save.isPending} onClick={() => void submit(true)}>Save and mark complete</Button>
        </div>
      )}
    </form>
  );
}

/** The engine's verdict on the saved version (FR-REQ-21..26). */
function VersionStatus({ v }: { v: RequirementVersion }) {
  const hard = v.check.issues.filter(i => i.severity === 'hard');
  const soft = v.check.issues.filter(i => i.severity === 'soft');
  const f = v.check.figures;
  const u = f.unit === 'm' ? 'm²' : 'sq ft';
  const summary = useMemo(() => `Buildable ${Math.round(f.buildableArea)} ${u} per floor, FAR ${f.far.toFixed(2)} of ${f.maxFar}`, [f, u]);
  return (
    <Card className="version-status">
      <p><strong>Version {v.version}</strong> · {v.complete ? 'Complete' : 'Draft'} · {summary}{f.unit === 'ft' ? '' : ''}</p>
      {hard.length > 0 && (
        <Alert tone="error" title="These must be fixed before the requirements can be complete">
          <ul>{hard.map(i => <li key={i.code + i.fields.join()}>{i.message}{i.suggestions[0] ? `. ${i.suggestions[0]}` : ''}</li>)}</ul>
        </Alert>
      )}
      {soft.length > 0 && <Alert tone="warning" title="Worth a look"><ul>{soft.map(i => <li key={i.code}>{i.message}</li>)}</ul></Alert>}
      {v.check.rulesArePlaceholder && <p className="hint">Checked against rule set {v.check.ruleSetVersion}, which holds placeholder values, not local bye-laws.</p>}
      {f.unit === 'ft' && <p className="hint">Indicative minimum cost {rupees(f.minCostPaise)}; plot {sqft(f.plotArea)}.</p>}
    </Card>
  );
}
