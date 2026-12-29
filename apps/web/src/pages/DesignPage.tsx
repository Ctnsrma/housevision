import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FOCUS_LABEL, FloorPlan, getDesign, itemNames, saveVersion, sendCommand, useDesign, type Design } from '../entities/design';
import { useMembers, useProject, type Project } from '../entities/project';
import { anchorPoint, useThreads, type Thread } from '../entities/collab';
import { useMe } from '../entities/user';
import { useLive } from '../features/live/useLive';
import { LivePresence, RemoteSelections } from '../widgets/LivePresence';
import { explain } from '../features/edit-design/explain';
import { editRights, type EditRights } from '../features/edit-design/permissions';
import { EditSession } from '../features/edit-design/session';
import { describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Meter, Spinner, TextField } from '../shared/ui';
import { sqft } from '../shared/lib/format';
import { useEstimateContext } from '../entities/estimate';
import { CommentsPanel } from '../widgets/CommentsPanel';
import { CostPanel } from '../widgets/CostPanel';
import { MaterialSuggestions } from '../widgets/MaterialSuggestions';
import { PlanEditor } from '../widgets/PlanEditor';
import { ReviewPanel } from '../widgets/ReviewPanel';
import { VersionHistory } from '../widgets/VersionHistory';
import { ExportPanel } from '../widgets/ExportPanel';

// three.js is large: load the viewer only when the 3D tab opens.
const Viewer3D = lazy(() => import('../widgets/Viewer3D'));

/** One design: plan, 3D, scores and the engine's checks (FR-GEN-24, 26), editable by role (FR-EDT-46). */
export function DesignPage() {
  const { designId = '' } = useParams();
  const design = useDesign(designId);
  const project = useProject(design.data?.projectId ?? '');
  if (design.isPending) return <main id="main" className="page"><Spinner label="Loading design" /></main>;
  // A failed background refresh must not take the editor and its unsaved work off the screen.
  if (!design.data) return <main id="main" className="page"><Alert>{describeError(design.error)}</Alert></main>;
  return <Workspace key={designId} design={design.data} project={project.data} rights={editRights(project.data)} />;
}

/** The session holds the layout on screen, so the plan, the 3D view and the checks always show the same edit (FR-EDT-09). */
function useEditSession(design: Design, onReviewReset: (version: number) => void) {
  const qc = useQueryClient();
  const reset = useRef(onReviewReset);
  reset.current = onReviewReset;
  const [session] = useState(() => {
    const key = ['design', design.id];
    return new EditSession(design.head, design.context, {
      send: async (base, command, clientId) => {
        const r = await sendCommand(design.id, base, command, clientId);
        // The first edit while the design is in review saves a version, which withdraws the review (FR-COL-31, ADR-027).
        if (r.versionSaved) {
          reset.current(r.versionSaved.number);
          void qc.invalidateQueries({ queryKey: ['versions', design.id] });
          setTimeout(() => {
            void qc.invalidateQueries({ queryKey: ['reviews', design.projectId] });
            void qc.invalidateQueries({ queryKey: ['project', design.projectId] });
          }, 1500); // collab-svc and project-svc hear of it by event
        }
        return r;
      },
      reload: async () => (await qc.fetchQuery({ queryKey: key, queryFn: () => getDesign(design.id), staleTime: 0 })).head,
      onSaved: (head, { validation, scores, metrics }) => {
        qc.setQueryData<Design>(key, d => d && { ...d, scores, metrics, valid: validation.valid, totalArea: metrics.totalArea, head: { ...d.head, ...head, validation } });
        void qc.invalidateQueries({ queryKey: ['designs', design.projectId] });
        void qc.invalidateQueries({ queryKey: ['runs', design.projectId] });
      },
    });
  });
  useEffect(() => { session.adopt(design.head); }, [session, design.head]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (session.pending) { session.flush(); e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    // Leaving the page inside the app does not lose work: the session finishes saving on its own.
    return () => { window.removeEventListener('beforeunload', warn); session.flush(); };
  }, [session]);
  return { session, state: useSyncExternalStore(session.subscribe, session.getState) };
}

function Workspace({ design: d, project, rights }: { design: Design; project: Project | undefined; rights: EditRights }) {
  const [reviewReset, setReviewReset] = useState<number>();
  const { session, state } = useEditSession(d, setReviewReset);
  const { layout, evaluation: { validation, scores, metrics } } = state;
  const [level, setLevel] = useState(0);
  const [view, setView] = useState<'plan' | '3d'>('plan');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const names = useMemo(() => itemNames(layout), [layout]);
  const active = editing && rights.any;
  const mustFix = validation.violations.filter(v => v.severity === 'hard').length;
  const cost = useEstimateContext(d.projectId, d.id);
  const me = useMe().data?.id;
  const members = useMembers(d.projectId).data ?? [];
  // The panel's default view, so both read one cached list; open comments are pinned on the plan, numbered in list order.
  const openData = useThreads(d.projectId, d.id, { status: 'open' }).data;
  const open = useMemo(() => openData?.items ?? [], [openData]);
  const pins = useMemo(() => new Map(open.map((t, k) => [t.id, k + 1])), [open]);
  const [focus, setFocus] = useState<string | null>(null);
  const plan = useRef<HTMLDivElement>(null);
  // Live collaboration (ADR-028): others' saved changes, who is here and what they selected.
  const qc = useQueryClient();
  const [removed, setRemoved] = useState<string>();
  const live = useLive(d.id, {
    onChange: c => session.remote(c),
    onEvent: name => {
      const refresh = (...keys: unknown[][]) => { for (const queryKey of keys) void qc.invalidateQueries({ queryKey }); };
      if (name.startsWith('design.version_')) refresh(['versions', d.id], ['reviews', d.projectId], ['project', d.projectId]);
      else if (name.startsWith('review.')) refresh(['reviews', d.projectId], ['project', d.projectId]);
      else if (name === 'comment.added') refresh(['threads', d.projectId]);
      else if (name.startsWith('member.')) refresh(['members', d.projectId], ['project', d.projectId]);
      else if (name.startsWith('project.')) refresh(['project', d.projectId]);
    },
    onError: message => { setRemoved(message); void qc.invalidateQueries({ queryKey: ['project', d.projectId] }); },
  });
  const { select } = live;
  // Someone who joined the project after the member list was loaded: fetch it again to show their name.
  const membersLoaded = members.length > 0;
  const unknown = membersLoaded && live.viewers.some(v => !members.some(m => m.userId === v.userId));
  useEffect(() => { if (unknown) void qc.invalidateQueries({ queryKey: ['members', d.projectId] }); }, [unknown, qc, d.projectId]);
  useEffect(() => { select(selected, level); }, [select, selected, level]);
  const others = (Y: (y: number) => number) => <RemoteSelections layout={layout} level={level} viewers={live.viewers} me={me} members={members} Y={Y} />;

  const showThread = (t: Thread) => {
    setView('plan'); setLevel(t.anchor.floor); setFocus(t.id);
    plan.current?.scrollIntoView?.({ block: 'nearest' });
  };

  // A notification link names a thread (FR-NOT-02): show it once the open comments are loaded.
  const [params] = useSearchParams();
  const linked = params.get('thread');
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const t = linked && linked !== shown.current ? open.find(x => x.id === linked) : undefined;
    if (t) { shown.current = linked; showThread(t); }
  });

  /** Open the floor of a room or opening and select it. */
  const show = (id: string) => {
    const f = layout.floors.find(x => [x.rooms, x.openings, x.items ?? [], x.notes ?? []].some(list => list.some(e => e.id === id)));
    if (f) { setLevel(f.level); setSelected(id); }
  };

  return (
    <main id="main" className={`page${active ? ' page-wide' : ''}`}>
      <p><Link to={`/projects/${d.projectId}?tab=designs`}>← Back to options</Link></p>
      <div className="page-head">
        <div>
          <h1>{(d.focus && FOCUS_LABEL[d.focus]) ?? 'Design'}</h1>
          <p className="hint">{sqft(Math.round(metrics.totalArea))} · {mustFix ? `${mustFix} ${mustFix === 1 ? 'problem' : 'problems'} to fix` : 'passes every hard rule'}</p>
        </div>
        {rights.any && (
          <Button variant={active ? 'secondary' : 'primary'} onClick={() => { setEditing(!active); setSelected(null); setView('plan'); }}>
            {active ? 'Finish editing' : 'Edit design'}
          </Button>
        )}
      </div>
      <LivePresence status={live.status} reason={live.reason} viewers={live.viewers} members={members} me={me} />
      {removed && <Alert>{removed}</Alert>}
      {state.notice && !active && <Alert tone="warning">{state.notice}</Alert>}
      {reviewReset !== undefined && (
        <Alert tone="info" title="The review was withdrawn">
          This design was in review, so your edit was saved as version {reviewReset} (“Edited during review”) and reviewers no longer see the old version. The Owner can ask for a review again.
        </Alert>
      )}
      <div role="tablist" aria-label="View" className="tabs">
        <button role="tab" aria-selected={view === 'plan'} className={view === 'plan' ? 'active' : ''} onClick={() => setView('plan')}>Plan</button>
        <button role="tab" aria-selected={view === '3d'} className={view === '3d' ? 'active' : ''} onClick={() => setView('3d')}>3D</button>
      </div>
      {view === '3d' && (
        <Card>
          <Suspense fallback={<Spinner label="Loading 3D viewer" />}>
            <Viewer3D layout={layout} caption={`${project?.name ?? 'Design'}: the plan as it is now (not a saved version)`} />
          </Suspense>
        </Card>
      )}
      <div hidden={view !== 'plan'}>
        {layout.floors.length > 1 && (
          <div role="tablist" aria-label="Floors" className="tabs">
            {layout.floors.map(f => (
              <button key={f.level} role="tab" aria-selected={level === f.level} className={level === f.level ? 'active' : ''} onClick={() => { setLevel(f.level); setSelected(null); }}>
                {f.level === 0 ? 'Ground' : `Floor ${f.level}`}
              </button>
            ))}
          </div>
        )}
        <div className={active ? 'editor-layout' : 'two-col'}>
          {active
            ? <PlanEditor session={session} state={state} context={d.context} rights={rights} level={level} selected={selected} onSelect={setSelected} overlay={others} designId={d.id} />
            : (
              <div ref={plan}><Card>
                <FloorPlan layout={layout} level={level} names={names}>
                  {Y => <>{others(Y)}{open.filter(t => t.anchor.floor === level).map(t => {
                    const at = anchorPoint(layout, t.anchor);
                    // A room's label sits at its centre: put the pin just above it so both stay readable.
                    const room = !at.removed && layout.floors.find(f => f.level === level)?.rooms.find(r => r.id === t.anchor.elementId);
                    if (room) at.y = Math.min(at.y + 2.6, room.y + room.d - 1.2);
                    return (
                      <g key={t.id} className={`comment-pin${at.removed ? ' removed' : ''}${focus === t.id ? ' focused' : ''}`} data-thread={t.id}>
                        <circle cx={at.x} cy={Y(at.y)} r={1.1} />
                        <text x={at.x} y={Y(at.y)} textAnchor="middle" dominantBaseline="central" fontSize={1.2}>{pins.get(t.id)}</text>
                      </g>
                    );
                  })}</>}
                </FloorPlan>
                {open.some(t => t.anchor.floor === level) && <p className="hint">Numbered circles are open comments; a dashed one is about an item that was removed.</p>}
              </Card></div>
            )}
          <div>
            <Card>
              <h2>Checks</h2>
              {!mustFix && <p>Passes every hard rule.</p>}
              {validation.violations.length > 0 && (
                <ul className="issues">
                  {validation.violations.map((v, i) => {
                    const text = explain(v, layout, names), ref = v.refs.find(r => names.has(r));
                    return (
                      <li key={i} className={v.severity}>
                        {v.severity === 'hard' ? 'Must fix: ' : 'Note: '}{text}
                        {active && ref && <> <Button variant="link" aria-label={`Show on plan: ${text}`} onClick={() => show(ref)}>Show</Button></>}
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="hint">Daylight: summer {Math.round(metrics.daylight.summer * 100)}, winter {Math.round(metrics.daylight.winter * 100)} (indicative).</p>
            </Card>
            <Card>
              <h2>Scores</h2>
              <Meter label="Overall" value={scores.composite} />
              <Meter label="Budget" value={scores.budget} />
              <Meter label="Space" value={scores.space} />
              <Meter label="Light" value={scores.light} />
              {scores.vastu !== undefined && <Meter label="Vastu" value={scores.vastu} />}
            </Card>
            <CostPanel projectId={d.projectId} designId={d.id} layout={layout} revision={state.revision} settled={() => session.settled()}
              canEstimate={rights.estimate} canSaveVersion={rights.saveVersion} />
            {active && rights.saveVersion && <SaveVersion designId={d.id} session={session} />}
            {project && (
              <ReviewPanel project={project} designId={d.id} revision={state.revision} settled={() => session.settled()} members={members} me={me} />
            )}
            <VersionHistory designId={d.id} session={session} layout={layout} rights={rights} level={level} />
            {project && <ExportPanel projectId={d.projectId} designId={d.id} role={project.myRole} />}
            {project && (
              <CommentsPanel projectId={d.projectId} designId={d.id} layout={layout} level={level} selected={selected} names={names}
                members={members} me={me} isOwner={project.myRole === 'owner'} canComment={project.state === 'active'} pins={pins} onShow={showThread} />
            )}
          </div>
        </div>
        {active && cost.data && (
          <MaterialSuggestions suggestions={cost.data.suggestions} layout={layout} wetRooms={cost.data.catalog.factors.wetRooms} session={session} canApply={rights.materials} />
        )}
      </div>
    </main>
  );
}

/** FR-EDT-43. Edits save themselves; a version is a copy that never changes. Drafts with problems may be saved (FR-EDT-40). */
function SaveVersion({ designId, session }: { designId: string; session: EditSession }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'success' | 'error'; text: string }>();
  // A retry of the same save reuses its key; a different name or a newer layout is a different save.
  const attempt = useRef({ of: '', key: '' });
  const save = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      await session.settled(); // the version must include the last edit
      const name = label.trim(), of = `${session.getState().revision} ${name}`;
      if (attempt.current.of !== of) attempt.current = { of, key: newIdempotencyKey() };
      const v = await saveVersion(designId, name, attempt.current.key);
      attempt.current = { of: '', key: '' };
      void qc.invalidateQueries({ queryKey: ['versions', designId] });
      setLabel('');
      setResult({ tone: 'success', text: `Saved as version ${v.number}${v.label ? `, “${v.label}”` : ''}.` });
    } catch (e) { setResult({ tone: 'error', text: describeError(e) }); }
    setBusy(false);
  };
  return (
    <Card>
      <h2>Save a version</h2>
      <p className="hint">Your edits are saved as you go. A version is a copy you can name and keep.</p>
      <TextField label="Version name (optional)" value={label} maxLength={120} onChange={e => setLabel(e.target.value)} />
      <Button variant="secondary" busy={busy} onClick={() => void save()}>Save version</Button>
      {result && <Alert tone={result.tone}>{result.text}</Alert>}
    </Card>
  );
}
