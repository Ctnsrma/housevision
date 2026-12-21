import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FOCUS_LABEL, FloorPlan, useDesign } from '../entities/design';
import { describeError } from '../shared/api';
import { Alert, Card, Meter, Spinner } from '../shared/ui';
import { sqft } from '../shared/lib/format';

/** One design: plan per floor, scores and the engine's checks (FR-GEN-24, 26 in 2D; 3D is the viewer item). */
export function DesignPage() {
  const { designId = '' } = useParams();
  const design = useDesign(designId);
  const [level, setLevel] = useState(0);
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
      <div className="two-col">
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
