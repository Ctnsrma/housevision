import { useId, useState } from 'react';
import { FIELD_LABEL, isAiUnavailable, useAiStatus, useParseRequirements, type ParseResult, type ParsedField } from '../entities/ai';
import { describeError } from '../shared/api';
import { humanize, rupees } from '../shared/lib/format';
import { Alert, Button } from '../shared/ui';
import { AiFeedback } from './AiFeedback';

function show(f: ParsedField): string {
  if (f.path === '/budgetPaise') return rupees(Number(f.value));
  if (typeof f.value === 'boolean') return f.value ? 'Yes' : 'No';
  if (Array.isArray(f.value)) return f.value.map(v => humanize(String(v))).join(', ');
  return typeof f.value === 'string' ? humanize(f.value) : String(f.value);
}

/**
 * Describe the house in your own words, English or Hindi (FR-AI-01..05). The AI's values are listed for review; only
 * the ones the user keeps go into the form, and nothing is saved until the user saves the form.
 */
export function RequirementAssist({ projectId, onApply }: { projectId: string; onApply: (fields: ParsedField[]) => void }) {
  const id = useId();
  const status = useAiStatus();
  const parse = useParseRequirements(projectId);
  const [text, setText] = useState('');
  const [result, setResult] = useState<ParseResult | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [applied, setApplied] = useState(false);

  if (status.data && !status.data.available) return null;
  const run = async () => {
    setApplied(false);
    try {
      const r = await parse.mutateAsync(text.trim());
      setResult(r); setKeep(new Set(r.fields.map(f => f.path)));
    } catch { setResult(null); }
  };
  const toggle = (path: string, on: boolean) => setKeep(k => { const n = new Set(k); if (on) n.add(path); else n.delete(path); return n; });

  return (
    <details className="requirement-assist">
      <summary>Describe your house in your own words <span className="ai-label">AI</span></summary>
      <label htmlFor={id}>Description (English, Hindi or both)</label>
      <textarea id={id} rows={3} maxLength={4000} value={text} onChange={e => setText(e.target.value)}
        placeholder="e.g. G+1 house on a 30x40 plot, 3 bedrooms, 2 bathrooms, pooja room, budget 50 lakh, Vastu" />
      <div className="actions">
        <Button type="button" variant="secondary" busy={parse.isPending} disabled={!text.trim()} onClick={() => void run()}>Suggest values</Button>
      </div>
      {parse.isError && <Alert tone={isAiUnavailable(parse.error) ? 'info' : 'error'}>
        {isAiUnavailable(parse.error) ? 'AI suggestions are unavailable right now. You can fill the form yourself.' : describeError(parse.error)}
      </Alert>}
      {result && (
        <div aria-live="polite">
          {result.fields.length === 0
            ? <p className="hint">No values found in the description.</p>
            : (
              <fieldset className="ai-review">
                <legend><span className="ai-label">AI-generated</span> Check each value before using it</legend>
                {result.fields.map(f => (
                  <label key={f.path} className="inline">
                    <input type="checkbox" checked={keep.has(f.path)} onChange={e => toggle(f.path, e.target.checked)} />
                    {' '}{FIELD_LABEL[f.path] ?? f.path}: <strong>{show(f)}</strong>{f.quote ? <span className="hint"> (“{f.quote}”)</span> : null}
                  </label>
                ))}
              </fieldset>
            )}
          {result.missing.length > 0 && <p className="hint">Not in the description: {result.missing.map(p => FIELD_LABEL[p] ?? p).join(', ')}. Fill these in the form.</p>}
          {result.unrecognized.length > 0 && <p className="hint">No form field for: {result.unrecognized.join(', ')}. Add them to the notes if they matter.</p>}
          <div className="actions">
            <Button type="button" disabled={keep.size === 0}
              onClick={() => { onApply(result.fields.filter(f => keep.has(f.path))); setApplied(true); }}>Use the checked values</Button>
          </div>
          {applied && <p role="status" className="hint">Added to the form below. Review it and save when ready.</p>}
          <AiFeedback responseId={result.responseId} />
        </div>
      )}
    </details>
  );
}
