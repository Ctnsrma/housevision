import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useVersions } from '../entities/design';
import { FORMAT_LABEL, formatsFor, useExport, useRequestExport, type ExportFormat } from '../entities/export';
import type { Role } from '../entities/project';
import { describeError } from '../shared/api';
import { Alert, Button, Card, SelectField } from '../shared/ui';

/**
 * Export a saved version (FR-EXP-13..19): the file is made in the background and offered here when ready
 * (FR-EXP-20). Formats follow the role (ROLES.md 4.3); the Owner's plan is checked by the server (FR-EXP-23).
 */
export function ExportPanel({ projectId, designId, role }: { projectId: string; designId: string; role: Role }) {
  const versions = useVersions(designId);
  const formats = formatsFor(role);
  const [versionId, setVersionId] = useState('');
  const [format, setFormat] = useState<ExportFormat>('pdf_plan');
  const [paper, setPaper] = useState<'A3' | 'A4'>('A3');
  const [scale, setScale] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const request = useRequestExport();
  const job = useExport(jobId);
  const items = versions.data?.items ?? [];
  const chosen = versionId || items[0]?.id || '';

  if (formats.length === 0) return null;
  const plan = format === 'pdf_plan' || format === 'svg_plan';
  const submit = () => {
    setJobId(null);
    request.mutate(
      { designId, versionId: chosen, format, ...(plan ? { paper, ...(scale ? { scale: Number(scale) } : {}) } : {}) },
      { onSuccess: j => setJobId(j.id) },
    );
  };
  const j = job.data;
  return (
    <Card>
      <h2>Export</h2>
      {items.length === 0 ? (
        <p className="hint">Save a version first: exports are made from a saved version, so the file always matches one.</p>
      ) : (
        <form onSubmit={e => { e.preventDefault(); submit(); }}>
          <SelectField label="Version" value={chosen} onChange={e => setVersionId(e.target.value)}
            options={items.map(v => ({ value: v.id, label: `Version ${v.number}${v.label ? `, ${v.label}` : ''}${v.approvedAt ? ' (approved)' : ''}` }))} />
          <SelectField label="File" value={format} onChange={e => setFormat(e.target.value as ExportFormat)}
            options={formats.map(f => ({ value: f, label: FORMAT_LABEL[f] }))} />
          {plan && (
            <div className="field-row">
              <SelectField label="Paper" value={paper} onChange={e => setPaper(e.target.value as 'A3' | 'A4')}
                options={[{ value: 'A3', label: 'A3 landscape' }, { value: 'A4', label: 'A4 landscape' }]} />
              <SelectField label="Scale" value={scale} onChange={e => setScale(e.target.value)}
                options={[{ value: '', label: 'Largest that fits' }, { value: '50', label: '1:50' }, { value: '100', label: '1:100' }, { value: '200', label: '1:200' }]} />
            </div>
          )}
          <Button type="submit" busy={request.isPending || j?.status === 'queued'}>Export</Button>
        </form>
      )}
      {request.isError && <Alert>{describeError(request.error)}</Alert>}
      {j?.status === 'queued' && <p className="hint" role="status">Making the file…</p>}
      {j?.status === 'failed' && <Alert>{j.error ?? 'The file could not be made.'}</Alert>}
      {j?.status === 'ready' && j.downloadUrl && (
        <Alert tone="success" title="Ready">
          <a href={j.downloadUrl} download={j.fileName ?? undefined}>Download {j.fileName}</a>
          {j.watermarked && <> (watermarked on the Free plan)</>}. The link works for 24 hours.
        </Alert>
      )}
      <p className="hint">Every file states its version and date, and that the design is preliminary. Files are kept for 7 days: <Link to={`/projects/${projectId}?tab=sharing`}>your exports</Link>.</p>
    </Card>
  );
}
