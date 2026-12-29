import { lazy, Suspense, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { FloorPlan, itemNames } from '../entities/design';
import { useSharedDesign } from '../entities/export';
import { ApiError, describeError } from '../shared/api';
import { Alert, Card, Spinner } from '../shared/ui';
import { dateTime } from '../shared/lib/format';

const Viewer3D = lazy(() => import('../widgets/Viewer3D'));

/** FR-EXP-09: keep shared pages out of search engines, also for crawlers that run scripts. */
function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

/** The guest view of a share link (FR-EXP-01..09): read-only, no account, only what the Owner chose to show. */
export function SharedPage() {
  const { token = '' } = useParams();
  useNoIndex();
  const shared = useSharedDesign(token);
  if (shared.isPending) return <main id="main" className="page"><Spinner label="Loading the shared design" /></main>;
  if (shared.isError) {
    const gone = shared.error instanceof ApiError && shared.error.status === 404;
    return <main id="main" className="page"><Alert title={gone ? 'This link does not work' : undefined}>{gone ? 'It may have expired or been revoked by the project Owner.' : describeError(shared.error)}</Alert></main>;
  }
  const s = shared.data;
  const names = s.layout ? itemNames(s.layout) : undefined;
  const caption = `${s.projectName}${s.version ? `: design version ${s.version.number}` : ''} (shared view)`;
  return (
    <main id="main" className="page shared-page">
      <div className="page-head">
        <div>
          <h1>{s.projectName}</h1>
          <p className="hint">
            Shared read-only · {s.region}
            {s.version && <> · Design version {s.version.number}{s.version.label ? `, ${s.version.label}` : ''}{s.version.approvedAt ? `, approved ${dateTime(s.version.approvedAt)}` : ''}</>}
          </p>
        </div>
      </div>
      <Alert tone="info">Preliminary design for discussion only, not for construction. Dimensions are indicative.</Alert>
      {!s.version && <Card><p>No version has been approved yet. The Owner's link will show the design once one is.</p></Card>}
      {s.version && !s.layout && <Card><p>The Owner has not chosen to show the design on this link.</p></Card>}
      {s.layout && s.shows.model3d && (
        <Card>
          <h2>3D model</h2>
          <Suspense fallback={<Spinner label="Loading 3D viewer" />}><Viewer3D layout={s.layout} caption={caption} /></Suspense>
        </Card>
      )}
      {s.layout && s.shows.plans2d && [...s.layout.floors].sort((a, b) => a.level - b.level).map(f => (
        <Card key={f.level}>
          <h2>{f.level === 0 ? 'Ground floor' : `Floor ${f.level}`}</h2>
          <FloorPlan layout={s.layout!} level={f.level} names={names} />
        </Card>
      ))}
    </main>
  );
}
