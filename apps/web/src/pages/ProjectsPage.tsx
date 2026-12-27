import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { STATUS_LABEL, useCreateProject, useProjects } from '../entities/project';
import { isPlanLimit } from '../entities/billing';
import { useMe } from '../entities/user';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Spinner, TextField } from '../shared/ui';
import { dateTime, humanize } from '../shared/lib/format';

/** FR-PRJ-01..10: my projects, search, and a new project. */
export function ProjectsPage() {
  const [q, setQ] = useState('');
  const projects = useProjects(q.trim());
  const me = useMe();
  const [creating, setCreating] = useState(false);
  return (
    <main id="main" className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <Button onClick={() => setCreating(true)} disabled={creating}>New project</Button>
      </div>
      {me.data && !me.data.emailVerified && <Alert tone="warning">Verify your email to create projects. Check your inbox for the link.</Alert>}
      {creating && <NewProject onClose={() => setCreating(false)} />}
      <div className="search">
        <TextField label="Search projects" type="search" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {projects.isPending && <Spinner label="Loading projects" />}
      {projects.isError && <Alert>{describeError(projects.error)}</Alert>}
      {projects.data && (projects.data.items.length === 0
        ? <p className="empty">{q ? 'No project matches that search.' : 'No projects yet. Create one to describe the house you want.'}</p>
        : (
          <ul className="project-list">
            {projects.data.items.map(p => (
              <li key={p.id}>
                <Card>
                  <h2><Link to={`/projects/${p.id}`}>{p.name}</Link></h2>
                  <p>{STATUS_LABEL[p.status]} · {humanize(p.myRole)} · {p.region}</p>
                  <p className="hint">Updated {dateTime(p.updatedAt)}</p>
                </Card>
              </li>
            ))}
          </ul>
        ))}
    </main>
  );
}

const REGIONS = [{ value: 'IN-PB-LDH', label: 'Ludhiana, Punjab' }, { value: 'IN-PB', label: 'Punjab (other)' }, { value: 'IN', label: 'India (other)' }];

function NewProject({ onClose }: { onClose: () => void }) {
  const create = useCreateProject();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [region, setRegion] = useState(REGIONS[0].value);
  const [error, setError] = useState<string>();
  const [planFull, setPlanFull] = useState(false);
  const key = useRef(newIdempotencyKey());
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('Give the project a name'); return; }
    try {
      const p = await create.mutateAsync({ input: { name: name.trim(), region }, key: key.current });
      void navigate(`/projects/${p.id}`);
    } catch (err) { setError(describeError(err)); setPlanFull(isPlanLimit(err)); } // FR-PRJ-25: offer the upgrade
  }
  return (
    <Card>
      <form onSubmit={submit} noValidate aria-label="New project">
        <h2>New project</h2>
        {error && <Alert>{error}{planFull && <> <Link to="/billing">See plans</Link></>}</Alert>}
        <TextField label="Project name" value={name} onChange={e => setName(e.target.value)} autoFocus />
        <div className="field">
          <label htmlFor="region">Region</label>
          <select id="region" value={region} onChange={e => setRegion(e.target.value)} aria-describedby="region-hint">
            {REGIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <p id="region-hint" className="hint">Selects the building rules and prices.</p>
        </div>
        <div className="actions">
          <Button type="submit" busy={create.isPending}>Create</Button>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
