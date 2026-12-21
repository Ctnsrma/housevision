import { useParams, useSearchParams } from 'react-router-dom';
import { STATUS_LABEL, can, useProject } from '../entities/project';
import { useLatestRequirement } from '../entities/requirement';
import { describeError } from '../shared/api';
import { Alert, Spinner } from '../shared/ui';
import { humanize } from '../shared/lib/format';
import { RequirementForm } from '../widgets/RequirementForm';
import { SiteForm } from '../widgets/SiteForm';
import { OptionsGallery } from '../widgets/OptionsGallery';

const TABS = [{ id: 'requirements', label: 'Requirements' }, { id: 'designs', label: 'Designs' }] as const;

export function ProjectPage() {
  const { projectId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'designs' ? 'designs' : 'requirements';
  const project = useProject(projectId);
  const requirement = useLatestRequirement(projectId);

  if (project.isPending) return <main id="main" className="page"><Spinner label="Loading project" /></main>;
  if (project.isError) return <main id="main" className="page"><Alert>{describeError(project.error)}</Alert></main>;
  const p = project.data;
  const writable = p.state === 'active' && p.status !== 'approved';
  return (
    <main id="main" className="page">
      <div className="page-head">
        <div>
          <h1>{p.name}</h1>
          <p className="hint">{STATUS_LABEL[p.status]} · You are {humanize(p.myRole).toLowerCase()} · {p.region}</p>
        </div>
      </div>
      {!writable && <Alert tone="info">This project is {p.state !== 'active' ? p.state : 'approved'} and read-only.</Alert>}
      <div role="tablist" aria-label="Project sections" className="tabs">
        {TABS.map(t => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`}
            className={tab === t.id ? 'active' : ''} onClick={() => setParams({ tab: t.id })}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'requirements' ? (
          <div className="two-col">
            <RequirementForm projectId={p.id} editable={writable && can.editRequirements(p.myRole)} />
            <SiteForm projectId={p.id} editable={writable && can.editSite(p.myRole)} />
          </div>
        ) : (
          <OptionsGallery projectId={p.id} canGenerate={writable && can.generate(p.myRole)} canSelect={writable && can.select(p.myRole)}
            requirementsComplete={!!requirement.data?.complete} />
        )}
      </div>
    </main>
  );
}
