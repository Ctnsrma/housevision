import { Link, useParams, useSearchParams } from 'react-router-dom';
import { STATUS_LABEL, can, useProject } from '../entities/project';
import { useLatestRequirement } from '../entities/requirement';
import { describeError } from '../shared/api';
import { Alert, Spinner } from '../shared/ui';
import { humanize } from '../shared/lib/format';
import { RequirementForm } from '../widgets/RequirementForm';
import { RulesAssistant } from '../widgets/RulesAssistant';
import { SiteForm } from '../widgets/SiteForm';
import { OptionsGallery } from '../widgets/OptionsGallery';
import { SharingPanel } from '../widgets/SharingPanel';

const TABS = [{ id: 'requirements', label: 'Requirements' }, { id: 'designs', label: 'Designs' }, { id: 'sharing', label: 'Sharing and exports' }] as const;
type Tab = (typeof TABS)[number]['id'];

export function ProjectPage() {
  const { projectId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find(t => t.id === params.get('tab'))?.id ?? 'requirements';
  const project = useProject(projectId);
  const requirement = useLatestRequirement(projectId);

  if (project.isPending) return <main id="main" className="page"><Spinner label="Loading project" /></main>;
  if (project.isError) return <main id="main" className="page"><Alert>{describeError(project.error)}</Alert></main>;
  const p = project.data;
  const writable = p.state === 'active' && p.status !== 'approved';
  const editable = writable && !p.limited;
  return (
    <main id="main" className="page">
      <div className="page-head">
        <div>
          <h1>{p.name}</h1>
          <p className="hint">{STATUS_LABEL[p.status]} · You are {humanize(p.myRole).toLowerCase()} · {p.region}</p>
        </div>
      </div>
      {!writable && <Alert tone="info">This project is {p.state !== 'active' ? p.state : 'approved'} and read-only.</Alert>}
      {writable && p.limited && (
        <Alert tone="warning" title="Read-only on the current plan">
          The Owner's plan allows fewer active projects than they have, so this one can be viewed but not changed. Nothing is deleted.
          {p.myRole === 'owner' && <> <Link to="/billing">Upgrade</Link>, or archive another project.</>}
        </Alert>
      )}
      <div role="tablist" aria-label="Project sections" className="tabs">
        {TABS.map(t => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`}
            className={tab === t.id ? 'active' : ''} onClick={() => setParams({ tab: t.id })}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'requirements' ? (
          <div className="two-col">
            <RequirementForm projectId={p.id} editable={editable && can.editRequirements(p.myRole)} />
            <div>
              <SiteForm projectId={p.id} editable={editable && can.editSite(p.myRole)} />
              <RulesAssistant />
            </div>
          </div>
        ) : tab === 'designs' ? (
          <OptionsGallery projectId={p.id} canGenerate={editable && can.generate(p.myRole)} canSelect={editable && can.select(p.myRole)}
            requirementsComplete={!!requirement.data?.complete} />
        ) : (
          <SharingPanel projectId={p.id} isOwner={p.myRole === 'owner'} />
        )}
      </div>
    </main>
  );
}
