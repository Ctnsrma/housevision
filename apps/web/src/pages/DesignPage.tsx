import { lazy, Suspense, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FOCUS_LABEL, FloorPlan, useDesign } from '../entities/design';
import { describeError } from '../shared/api';
import { Alert, Card, Meter, Spinner } from '../shared/ui';
import { sqft } from '../shared/lib/format';

// three.js is large: load the viewer only when the 3D tab opens.
const Viewer3D = lazy(() => import('../widgets/Viewer3D'));

/** One design: plan per floor, scores and the engine's checks in 2D and 3D (FR-GEN-24, 26). */
export function DesignPage() {
  const { designId = '' } = useParams();
  const design = useDesign(designId);
  const [level, setLevel] = useState(0);
  const [view, setView] = useState<'plan' | '3d'>('plan');
  if (design.isPending) return <main id="main" className="page"><Spinner label="Loading design" /></main>;
  if (design.isError) return <main id="main" className="page"><Alert>{describeError(design.error)}</Alert></main>;
  const d = design.data;
  const layout = d.head.layout;
  const issues = d.head.validation.violations;
  return (
    <main id="main" className="page">
      <p><Link to={`/projects/${d.projectId}?tab=designs`}>← Back to options</Link></p>
      <h1>{(d.focus && FOCUS_LABEL[d.focus]) ?? 'Design'}</h1>
      <p className="hint">{sqft(d.totalArea)} · revision {d.head.revision}</p>
      <div role="tablist" aria-label="View" className="tabs">
        <button role="tab" aria-selected={view === 'plan'} className={view === 'plan' ? 'active' : ''} onClick={() => setView('plan')}>Plan</button>
        <button role="tab" aria-selected={view === '3d'} className={view === '3d' ? 'active' : ''} onClick={() => setView('3d')}>3D</button>
      </div>
      {view === '3d' && (
        <Card>
          <Suspense fallback={<Spinner label="Loading 3D viewer" />}>
            <Viewer3D layout={layout} />
          </Suspense>
        </Card>
      )}
      <div className="two-col" hidden={view !== 'plan'}>
        <Card>
          {layout.floors.length > 1 && (
            <div role="tablist" aria-label="Floors" className="tabs">
              {layout.floors.map(f => (
                <button key={f.level} role="tab" aria-selected={level === f.level} className={level === f.level ? 'active' : ''} onClick={() => setLevel(f.level)}>
                  {f.level === 0 ? 'Ground' : `Floor ${f.level}`}
                </button>
              ))}
            </div>
          )}
          <FloorPlan layout={layout} level={level} />
        </Card>
        <div>
          {d.scores && (
            <Card>
              <h2>Scores</h2>
              <Meter label="Overall" value={d.scores.composite} />
              <Meter label="Budget" value={d.scores.budget} />
              <Meter label="Space" value={d.scores.space} />
              <Meter label="Light" value={d.scores.light} />
              {d.scores.vastu !== undefined && <Meter label="Vastu" value={d.scores.vastu} />}
            </Card>
          )}
          <Card>
            <h2>Checks</h2>
            {d.head.validation.valid ? <p>Passes every hard rule.</p> : <Alert>Breaks at least one hard rule.</Alert>}
            {issues.length > 0 && <ul>{issues.map((v, i) => <li key={i}>{v.severity === 'hard' ? 'Must fix: ' : 'Note: '}{v.message}</li>)}</ul>}
            <p className="hint">Daylight: summer {Math.round(d.metrics.daylight.summer * 100)}, winter {Math.round(d.metrics.daylight.winter * 100)} (indicative).</p>
          </Card>
        </div>
      </div>
    </main>
  );
}
