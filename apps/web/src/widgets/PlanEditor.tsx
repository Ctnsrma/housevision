import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { apply, envelope, sideLine, SIDES, type Command, type EvaluationContext, type Floor, type Room, type Side } from '@housevision/design-engine';
import { FILL, itemNames, labelSize, openingLine } from '../entities/design';
import { feetInches, moveWall, sharedWall, slideOpening, snapMove, snapWall, type SnapSettings } from '../features/edit-design/geometry';
import type { EditRights } from '../features/edit-design/permissions';
import type { EditSession, SessionState } from '../features/edit-design/session';
import { Alert, Button, Card, SelectField } from '../shared/ui';
import { PlanProperties } from './PlanProperties';

const GRID = [{ value: '0.5', label: '6 in' }, { value: '1', label: '1 ft' }, { value: '2', label: '2 ft' }];
const LAYERS = [{ key: 'structure', label: 'Rooms' }, { key: 'openings', label: 'Doors and windows' }] as const;
type LayerKey = (typeof LAYERS)[number]['key'];
/** Less than this (ft) is a click, not a drag. */
const DRAG_THRESHOLD = 0.3;

interface Drag { kind: 'move' | 'wall' | 'opening'; id: string; side?: Side; startX: number; startY: number; command: Command | null; guideX?: number; guideY?: number }
export interface PlanEditorProps {
  session: EditSession; state: SessionState; context: EvaluationContext; rights: EditRights;
  level: number; selected: string | null; onSelect: (id: string | null) => void;
}

const alongX = (s: Side) => s === 'front' || s === 'rear';

/**
 * The 2D editor (FR-EDT-10..17, 21..24, 27, 29, 30, 34). A gesture becomes one engine command: while dragging, its
 * result is only previewed; letting go applies it. Everything also works from the keyboard and the side panel.
 */
export function PlanEditor({ session, state, context, rights, level, selected, onSelect }: PlanEditorProps) {
  const { layout } = state;
  const floor = layout.floors.find(f => f.level === level) ?? layout.floors[0];
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [grid, setGrid] = useState('0.5');
  const [showGrid, setShowGrid] = useState(true);
  const [snapGrid, setSnapGrid] = useState(true);
  const [snapWalls, setSnapWalls] = useState(true);
  const [together, setTogether] = useState(true);
  const [dimensions, setDimensions] = useState(true);
  const [hidden, setHidden] = useState<ReadonlySet<LayerKey>>(new Set());
  const [locked, setLocked] = useState<ReadonlySet<LayerKey>>(new Set());
  const snap: SnapSettings = { grid: snapGrid ? Number(grid) : null, walls: snapWalls };
  const canRooms = rights.structure && !locked.has('structure') && !hidden.has('structure');
  const canOpenings = rights.openings && !locked.has('openings') && !hidden.has('openings');

  // While dragging, draw what letting go would give.
  const shownFloor = useMemo(() => {
    if (!drag?.command) return floor;
    try { return apply(layout, drag.command).layout.floors.find(f => f.level === floor.level) ?? floor; }
    catch { return floor; } // the item disappeared under the pointer (a reload from the server)
  }, [layout, floor, drag]);
  const names = useMemo(() => itemNames(layout), [layout]);
  const bad = useMemo(() => new Set(state.evaluation.validation.violations.filter(v => v.severity === 'hard').flatMap(v => v.refs)), [state.evaluation]);
  const env = useMemo(() => envelope(layout, context.rules), [layout, context.rules]);
  const { width, depth } = layout.plot;
  const Y = (y: number) => depth - y; // front (road) at the bottom

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('input, select, textarea')) return; // text fields have their own undo
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); session.undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); session.redo(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [session]);

  /** Pointer position in plot feet. */
  const at = (e: PointerEvent) => {
    const m = svg.current?.getScreenCTM?.();
    if (!m) return { x: e.clientX, y: depth - e.clientY }; // no layout engine (tests): one pixel is one foot
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: depth - p.y };
  };
  const begin = (e: PointerEvent, kind: Drag['kind'], id: string, allowed: boolean, side?: Side) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (kind !== 'wall') onSelect(id);
    if (!allowed) return;
    const p = at(e);
    // Capture keeps the drag when the pointer leaves the plan; a pointer that is no longer active throws, and the drag still works without it.
    try { svg.current?.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
    setDrag({ kind, id, side, startX: p.x, startY: p.y, command: null });
  };
  const track = (e: PointerEvent) => {
    if (!drag) return;
    const p = at(e), dx = p.x - drag.startX, dy = p.y - drag.startY;
    if (!drag.command && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (drag.kind === 'opening') {
      const o = floor.openings.find(q => q.id === drag.id), r = floor.rooms.find(q => q.id === o?.room);
      if (o && r) setDrag({ ...drag, command: slideOpening(r, o, o.offset + (alongX(o.side) ? dx : dy), snap) });
      return;
    }
    const room = floor.rooms.find(r => r.id === drag.id);
    if (!room) return;
    if (drag.side) {
      const across = !alongX(drag.side);
      const moving = new Set(together ? sharedWall(floor, room, drag.side).map(m => m.room.id) : [room.id]);
      const t = snapWall(floor, moving, drag.side, sideLine(room, drag.side).at + (across ? dx : dy), snap);
      setDrag({ ...drag, command: moveWall(floor, room, drag.side, t.v, together), guideX: across ? t.guide : undefined, guideY: across ? undefined : t.guide });
    } else {
      const t = snapMove(floor, room, room.x + dx, room.y + dy, snap);
      const command: Command | null = t.x === room.x && t.y === room.y ? null : { type: 'moveRoom', roomId: room.id, x: t.x, y: t.y };
      setDrag({ ...drag, command, guideX: t.guideX, guideY: t.guideY });
    }
  };
  const drop = () => {
    if (drag?.command) session.execute(drag.command);
    setDrag(null);
  };

  const room = floor.rooms.find(r => r.id === selected);
  const opening = floor.openings.find(o => o.id === selected);
  const remove = () => {
    if (room && canRooms && session.execute({ type: 'removeRoom', roomId: room.id })) onSelect(null);
    if (opening && canOpenings && session.execute({ type: 'removeOpening', openingId: opening.id })) onSelect(null);
  };
  const nudge = (dx: number, dy: number) => {
    if (room && canRooms) session.execute({ type: 'moveRoom', roomId: room.id, x: room.x + dx, y: room.y + dy });
    const host = opening && floor.rooms.find(r => r.id === opening.room);
    if (!opening || !host || !canOpenings) return;
    const c = slideOpening(host, opening, opening.offset + (alongX(opening.side) ? dx : dy), { grid: null, walls: false });
    if (c) session.execute(c);
  };
  const onKeyDown = (e: KeyboardEvent, id: string) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { if (drag) setDrag(null); else onSelect(null); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id); return; }
    if (id !== selected) return; // only change what is both focused and selected
    const step = Number(grid);
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); nudge(...d); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
  };
  const item = (id: string, label: string) => ({
    tabIndex: 0, role: 'button', 'aria-pressed': selected === id, 'aria-label': `${label}${bad.has(id) ? ', has a problem' : ''}`,
    onKeyDown: (e: KeyboardEvent) => onKeyDown(e, id),
  });

  const rooms = new Map(shownFloor.rooms.map(r => [r.id, r]));
  const active = selected ? rooms.get(selected) : undefined;
  const toggle = (set: ReadonlySet<LayerKey>, k: LayerKey) => { const n = new Set(set); if (!n.delete(k)) n.add(k); return n; };

  return (
    <div className="editor">
      <Card>
        <div className="editor-toolbar">
          <div className="button-row" role="group" aria-label="History">
            <Button variant="secondary" disabled={!state.canUndo} onClick={() => session.undo()} title="Ctrl+Z">Undo</Button>
            <Button variant="secondary" disabled={!state.canRedo} onClick={() => session.redo()} title="Ctrl+Y">Redo</Button>
          </div>
          <SaveStatus status={state.status} onRetry={() => session.flush()} />
        </div>
        {state.notice && <Alert tone="warning">{state.notice} <Button variant="link" onClick={() => session.dismiss()}>Dismiss</Button></Alert>}
        <svg ref={svg} className={`floor-plan editing${drag ? ' dragging' : ''}`} viewBox={`-5 -5 ${width + 8} ${depth + 8}`} role="group"
          aria-label={`Editable plan, ${floor.level === 0 ? 'ground floor' : `floor ${floor.level}`}`}
          onPointerMove={track} onPointerUp={drop} onPointerCancel={() => setDrag(null)} onPointerDown={() => onSelect(null)}>
          <defs>
            <pattern id="plan-grid" width={Number(grid)} height={Number(grid)} y={depth % Number(grid)} patternUnits="userSpaceOnUse">
              <path d={`M ${grid} 0 H 0 V ${grid}`} className="grid-line" />
            </pattern>
          </defs>
          <rect x={0} y={0} width={width} height={depth} className="plot" />
          {!hidden.has('structure') && shownFloor.rooms.map(r => (
            <g key={r.id} data-room={r.id} className={`${bad.has(r.id) ? 'bad' : ''}${canRooms ? ' movable' : ''}`}
              onPointerDown={e => begin(e, 'move', r.id, canRooms)} {...item(r.id, `${names.get(r.id)}, ${feetInches(r.w)} by ${feetInches(r.d)}`)}>
              <rect x={r.x} y={Y(r.y + r.d)} width={r.w} height={r.d} fill={FILL[r.type] ?? '#f4f4f4'} className="room" />
              <RoomText room={r} label={names.get(r.id) ?? r.type} y={Y(r.y + r.d / 2)} dimensions={dimensions} />
            </g>
          ))}
          {showGrid && <rect x={0} y={0} width={width} height={depth} fill="url(#plan-grid)" className="overlay" />}
          {env.x1 > env.x0 && env.y1 > env.y0 && <rect x={env.x0} y={Y(env.y1)} width={env.x1 - env.x0} height={env.y1 - env.y0} className="setback overlay" />}
          {active && !hidden.has('structure') && <rect x={active.x} y={Y(active.y + active.d)} width={active.w} height={active.d} className="selection overlay" />}
          {active && canRooms && SIDES.map(s => {
            const L = sideLine(active, s);
            const p = L.along === 'x' ? { x1: L.from + 0.5, x2: L.to - 0.5, y1: Y(L.at), y2: Y(L.at) } : { x1: L.at, x2: L.at, y1: Y(L.from + 0.5), y2: Y(L.to - 0.5) };
            // Pressing a handle must not take the keyboard focus away from the room.
            return <line key={s} {...p} data-wall={s} className={`handle ${L.along === 'x' ? 'ns' : 'ew'}`} onMouseDown={e => e.preventDefault()} onPointerDown={e => begin(e, 'wall', active.id, true, s)} />;
          })}
          {!hidden.has('openings') && shownFloor.openings.map(o => {
            const r = rooms.get(o.room);
            if (!r) return null;
            const [x1, y1, x2, y2] = openingLine(o, r);
            const p = { x1, y1: Y(y1), x2, y2: Y(y2) };
            return (
              <g key={o.id} data-opening={o.id} className={`${selected === o.id ? 'selected' : ''}${bad.has(o.id) ? ' bad' : ''}`}
                onPointerDown={e => begin(e, 'opening', o.id, canOpenings)} {...item(o.id, `${names.get(o.id)}, ${feetInches(o.width)} wide`)}>
                <line {...p} className={o.kind} />
                <line {...p} className="hit" />
              </g>
            );
          })}
          {drag?.guideX !== undefined && <line x1={drag.guideX} x2={drag.guideX} y1={0} y2={depth} className="guide" />}
          {drag?.guideY !== undefined && <line x1={0} x2={width} y1={Y(drag.guideY)} y2={Y(drag.guideY)} className="guide" />}
          {dimensions && <OverallDimensions floor={shownFloor} Y={Y} />}
          <text x={width / 2} y={depth + 2.2} className="road-label" textAnchor="middle" fontSize={1.4}>Front</text>
        </svg>
        <p className="hint">
          {rights.structure
            ? 'Drag a room to move it, or select it and drag one of its walls. Arrow keys move the selected item, Delete removes it. The dashed line is the setback boundary.'
            : 'You can choose materials for this design. Select a room to choose its floor.'}
        </p>
        <details className="editor-options">
          <summary>Grid, snapping and layers</summary>
          <div className="grid">
            <div>
              <SelectField label="Grid" value={grid} options={GRID} onChange={e => setGrid(e.target.value)} />
              <Check label="Show grid" checked={showGrid} onChange={setShowGrid} />
              <Check label="Show dimensions" checked={dimensions} onChange={setDimensions} />
            </div>
            <div role="group" aria-label="Snapping">
              <Check label="Snap to grid" checked={snapGrid} onChange={setSnapGrid} />
              <Check label="Snap to other walls" checked={snapWalls} onChange={setSnapWalls} />
              <Check label="Move shared walls together" checked={together} onChange={setTogether} />
            </div>
            {LAYERS.map(l => (
              <div key={l.key} role="group" aria-label={`${l.label} layer`}>
                <strong>{l.label}</strong>
                <Check label="Show" checked={!hidden.has(l.key)} onChange={() => setHidden(toggle(hidden, l.key))} />
                <Check label="Lock" checked={locked.has(l.key)} onChange={() => setLocked(toggle(locked, l.key))} />
              </div>
            ))}
          </div>
        </details>
      </Card>
      <Card>
        <PlanProperties session={session} layout={layout} floor={floor} names={names} selected={selected}
          canRooms={canRooms} canOpenings={canOpenings} canMaterials={rights.materials} onSelect={onSelect} onRemove={remove} />
      </Card>
    </div>
  );
}

function SaveStatus({ status, onRetry }: { status: SessionState['status']; onRetry: () => void }) {
  return (
    <p className="save-status" role="status">
      {status === 'saved' ? 'All changes saved' : status === 'saving' ? 'Saving…' : <>Not saved yet, trying again. <Button variant="link" onClick={onRetry}>Retry now</Button></>}
    </p>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="inline"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /> {label}</label>;
}

/** Name, and the size below it where both fit. Turned sideways in a narrow, long room such as a corridor. */
function RoomText({ room: r, label, y, dimensions }: { room: Room; label: string; y: number; dimensions: boolean }) {
  const sideways = r.d > 2 * r.w && labelSize(r, label) < 1;
  const [along, across] = sideways ? [r.d, r.w] : [r.w, r.d];
  const size = labelSize({ ...r, w: along, d: across }, label);
  const text = `${feetInches(r.w)} × ${feetInches(r.d)}`;
  const small = Math.min(1.1, (along - 0.8) / (0.55 * text.length));
  const both = dimensions && across > size + small + 1;
  if (along < 3) return null;
  return (
    <g transform={`translate(${r.x + r.w / 2} ${y})${sideways ? ' rotate(-90)' : ''}`} textAnchor="middle" dominantBaseline="middle">
      <text y={both ? -small * 0.7 : 0} className="room-label" fontSize={size}>{label}</text>
      {both && <text y={size * 0.6 + 0.2} className="room-size" fontSize={small}>{text}</text>}
    </g>
  );
}

/** Width and depth of the whole floor, redrawn as rooms change (FR-EDT-27). */
function OverallDimensions({ floor, Y }: { floor: Floor; Y: (y: number) => number }) {
  if (!floor.rooms.length) return null;
  const x0 = Math.min(...floor.rooms.map(r => r.x)), x1 = Math.max(...floor.rooms.map(r => r.x + r.w));
  const y0 = Math.min(...floor.rooms.map(r => r.y)), y1 = Math.max(...floor.rooms.map(r => r.y + r.d));
  return (
    <g className="dimension overlay" aria-hidden="true">
      <path d={`M ${x0} -1.8 V -1 M ${x0} -1.4 H ${x1} M ${x1} -1.8 V -1 M -1.8 ${Y(y1)} H -1 M -1.4 ${Y(y1)} V ${Y(y0)} M -1.8 ${Y(y0)} H -1`} />
      <text x={(x0 + x1) / 2} y={-2.1} textAnchor="middle" fontSize={1.2}>{feetInches(x1 - x0)}</text>
      <text transform={`translate(-2.1 ${Y((y0 + y1) / 2)}) rotate(-90)`} textAnchor="middle" fontSize={1.2}>{feetInches(y1 - y0)}</text>
    </g>
  );
}
