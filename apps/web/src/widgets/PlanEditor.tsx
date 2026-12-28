import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import {
  apply, envelope, itemType, sideLine, SIDES, type Command, type EditLayer, type EvaluationContext, type Floor, type Room, type Side,
} from '@housevision/design-engine';
import { FILL, ItemShape, itemNames, labelSize, NoteShape, openingLine } from '../entities/design';
import { feetInches, moveWall, sharedWall, slideOpening, snapMove, snapWall, type SnapSettings } from '../features/edit-design/geometry';
import type { EditRights } from '../features/edit-design/permissions';
import type { EditSession, SessionState } from '../features/edit-design/session';
import {
  boxOf, forbiddenLayers, inBox, measure, moveGroup, newNote, nextRotation, ortho, removeGroup, snapPoint, type Point,
} from '../features/edit-design/tools';
import { Alert, Button, Card, SelectField, TextField } from '../shared/ui';
import { CommandLine } from './CommandLine';
import { DesignAssistant } from './DesignAssistant';
import { ComponentLibrary } from './ComponentLibrary';
import { PlanProperties } from './PlanProperties';

const GRID = [{ value: '0.5', label: '6 in' }, { value: '1', label: '1 ft' }, { value: '2', label: '2 ft' }];
/** Drawing layers (FR-EDT-29); Materials is a permission, not something drawn. */
const LAYERS = [
  { key: 'structure', label: 'Rooms' }, { key: 'openings', label: 'Doors and windows' }, { key: 'furniture', label: 'Furniture' },
  { key: 'electrical', label: 'Electrical' }, { key: 'plumbing', label: 'Plumbing' }, { key: 'annotations', label: 'Notes' },
] as const satisfies readonly { key: EditLayer; label: string }[];
type LayerKey = (typeof LAYERS)[number]['key'];
const LAYER_LABEL: Record<string, string> = { ...Object.fromEntries(LAYERS.map(l => [l.key, l.label.toLowerCase()])), materials: 'materials' };
/** Less than this (ft) is a click, not a drag. */
const DRAG_THRESHOLD = 0.3;
type Tool = 'select' | 'measure' | 'note';
const TOOLS: { id: Tool; label: string; key: string }[] = [{ id: 'select', label: 'Select', key: 'V' }, { id: 'measure', label: 'Measure', key: 'M' }, { id: 'note', label: 'Add note', key: 'N' }];

type DragKind = 'move' | 'wall' | 'opening' | 'item' | 'note' | 'group' | 'box' | 'measure';
interface Drag { kind: DragKind; id: string; side?: Side; startX: number; startY: number; command: Command | null; guideX?: number; guideY?: number; end?: Point }
export interface PlanEditorProps {
  session: EditSession; state: SessionState; context: EvaluationContext; rights: EditRights;
  level: number; selected: string | null; onSelect: (id: string | null) => void;
  /** Drawn on top, not interactive: other people's selections (FR-COL-16). */
  overlay?: (Y: (y: number) => number) => ReactNode;
  /** Shows the AI design assistant (ai-svc) when given. */
  designId?: string;
}

const alongX = (s: Side) => s === 'front' || s === 'rear';

/**
 * The 2D editor (FR-EDT-10..31, 34, 36). A gesture becomes one engine command: while dragging, its result is only
 * previewed; letting go applies it. Everything also works from the keyboard, the side panel and the command line.
 */
export function PlanEditor({ session, state, context, rights, level, selected, onSelect, overlay, designId }: PlanEditorProps) {
  const { layout } = state;
  const floor = layout.floors.find(f => f.level === level) ?? layout.floors[0];
  const svg = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [group, setGroup] = useState<ReadonlySet<string>>(new Set());
  const [ruler, setRuler] = useState<{ a: Point; b: Point } | null>(null);
  const [pendingNote, setPendingNote] = useState<Point | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [grid, setGrid] = useState('0.5');
  const [showGrid, setShowGrid] = useState(true);
  const [snapGrid, setSnapGrid] = useState(true);
  const [snapWalls, setSnapWalls] = useState(true);
  const [orthoOn, setOrthoOn] = useState(false);
  const [together, setTogether] = useState(true);
  const [dimensions, setDimensions] = useState(true);
  const [hidden, setHidden] = useState<ReadonlySet<LayerKey>>(new Set());
  const [locked, setLocked] = useState<ReadonlySet<LayerKey>>(new Set());
  const snap: SnapSettings = { grid: snapGrid ? Number(grid) : null, walls: snapWalls };
  /** What may be changed right now: the role's layers, minus locked and hidden ones (FR-EDT-30). */
  const can = useMemo(() => {
    const out: Record<EditLayer, boolean> = { ...rights };
    for (const l of LAYERS) out[l.key] = rights[l.key] && !locked.has(l.key) && !hidden.has(l.key);
    return out;
  }, [rights, locked, hidden]);
  const canRooms = can.structure, canOpenings = can.openings, canNotes = can.annotations;
  const shows = (l: LayerKey) => !hidden.has(l);
  const itemLayer = (kind: string) => itemType(kind)?.layer ?? 'furniture';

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

  /** Every change from this editor: refused here, with the reason, when it would touch a layer that may not change. */
  const exec = (cmd: Command | null): boolean => {
    if (!cmd) return false;
    const no = forbiddenLayers(layout, cmd, can);
    if (no.length) {
      setNotice(`That would change the ${no.map(l => LAYER_LABEL[l] ?? l).join(' and ')} layer, which ${no.every(l => rights[l]) ? 'is locked or hidden' : 'your role cannot edit'}.`);
      return false;
    }
    setNotice(null);
    return session.execute(cmd);
  };

  const pick = (id: string | null) => { setGroup(new Set()); onSelect(id); };
  const chooseTool = (t: Tool) => { setTool(t); setRuler(null); setPendingNote(null); setDrag(null); };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, select, textarea')) return; // text fields have their own keys
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); session.undo(); }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); session.redo(); }
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = TOOLS.find(x => x.key === e.key.toUpperCase());
      if (t && (t.id !== 'note' || rights.annotations)) chooseTool(t.id);
      else if (e.key === 'Escape' && tool !== 'select') chooseTool('select');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  /** Pointer position in plot feet. */
  const at = (e: PointerEvent) => {
    const m = svg.current?.getScreenCTM?.();
    if (!m) return { x: e.clientX, y: depth - e.clientY }; // no layout engine (tests): one pixel is one foot
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: depth - p.y };
  };
  const capture = (e: PointerEvent) => {
    // Capture keeps the drag when the pointer leaves the plan; a pointer that is no longer active throws, and the drag still works without it.
    try { svg.current?.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
  };
  const begin = (e: PointerEvent, kind: DragKind, id: string, allowed: boolean, side?: Side) => {
    if (e.button !== 0 || tool !== 'select') return; // other tools work anywhere on the plan
    e.stopPropagation();
    const inGroup = group.has(id) && group.size > 1;
    if (kind !== 'wall' && !inGroup) pick(id);
    if (!allowed) return;
    const p = at(e);
    capture(e);
    setDrag({ kind: inGroup ? 'group' : kind, id, side, startX: p.x, startY: p.y, command: null });
  };
  /** The background: a selection box, a measurement or a note, by tool. */
  const beginBackground = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const p = at(e);
    if (tool === 'note') { if (canNotes) setPendingNote(snapPoint(floor, p, snap)); return; }
    capture(e);
    if (tool === 'measure') {
      const a = snapPoint(floor, p, snap);
      setRuler({ a, b: a });
      setDrag({ kind: 'measure', id: '', startX: a.x, startY: a.y, command: null });
      return;
    }
    setDrag({ kind: 'box', id: '', startX: p.x, startY: p.y, command: null, end: p });
  };
  const straight = (e: PointerEvent) => orthoOn || e.shiftKey;
  const step = (v: number) => (snap.grid ? Math.round(v / snap.grid) * snap.grid : Math.round(v * 1000) / 1000);
  const track = (e: PointerEvent) => {
    if (!drag) return;
    const p = at(e);
    if (drag.kind === 'measure') {
      let b: Point = snapPoint(floor, p, snap);
      if (straight(e)) { const o = ortho(b.x - drag.startX, b.y - drag.startY); b = { x: drag.startX + o.x, y: drag.startY + o.y }; }
      setRuler({ a: { x: drag.startX, y: drag.startY }, b });
      return;
    }
    if (drag.kind === 'box') { setDrag({ ...drag, end: p }); return; }
    if (!drag.command && Math.hypot(p.x - drag.startX, p.y - drag.startY) < DRAG_THRESHOLD) return;
    const raw = { x: p.x - drag.startX, y: p.y - drag.startY };
    const { x: dx, y: dy } = straight(e) ? ortho(raw.x, raw.y) : raw;
    if (drag.kind === 'group') { setDrag({ ...drag, command: moveGroup(floor, editableOf(group), step(dx), step(dy)) }); return; }
    if (drag.kind === 'item') {
      const i = floor.items?.find(q => q.id === drag.id);
      if (i) setDrag({ ...drag, command: { type: 'updateItem', itemId: i.id, x: i.x + step(dx), y: i.y + step(dy) } });
      return;
    }
    if (drag.kind === 'note') {
      const n = floor.notes?.find(q => q.id === drag.id);
      if (n) setDrag({ ...drag, command: { type: 'updateNote', noteId: n.id, x: n.x + step(dx), y: n.y + step(dy) } });
      return;
    }
    if (drag.kind === 'opening') {
      const o = floor.openings.find(q => q.id === drag.id), r = floor.rooms.find(q => q.id === o?.room);
      if (o && r) setDrag({ ...drag, command: slideOpening(r, o, o.offset + (alongX(o.side) ? raw.x : raw.y), snap) });
      return;
    }
    const room = floor.rooms.find(r => r.id === drag.id);
    if (!room) return;
    if (drag.side) {
      const across = !alongX(drag.side);
      const moving = new Set(together ? sharedWall(floor, room, drag.side).map(m => m.room.id) : [room.id]);
      const t = snapWall(floor, moving, drag.side, sideLine(room, drag.side).at + (across ? raw.x : raw.y), snap);
      setDrag({ ...drag, command: moveWall(floor, room, drag.side, t.v, together), guideX: across ? t.guide : undefined, guideY: across ? undefined : t.guide });
    } else {
      const t = snapMove(floor, room, room.x + dx, room.y + dy, snap);
      // In ortho mode the other axis stays exactly where it was, whatever snapping would find.
      const keepX = straight(e) && dx === 0, keepY = straight(e) && dy === 0;
      const x = keepX ? room.x : t.x, y = keepY ? room.y : t.y;
      const command: Command | null = x === room.x && y === room.y ? null : { type: 'moveRoom', roomId: room.id, x, y };
      setDrag({ ...drag, command, guideX: keepX ? undefined : t.guideX, guideY: keepY ? undefined : t.guideY });
    }
  };
  const drop = () => {
    if (drag?.kind === 'box') {
      const end = drag.end ?? { x: drag.startX, y: drag.startY };
      if (Math.hypot(end.x - drag.startX, end.y - drag.startY) < DRAG_THRESHOLD) pick(null);
      else {
        const layers = new Set<'rooms' | 'openings' | 'items' | 'notes'>();
        if (shows('structure')) layers.add('rooms');
        if (shows('openings')) layers.add('openings');
        if (shows('furniture') || shows('electrical') || shows('plumbing')) layers.add('items');
        if (shows('annotations')) layers.add('notes');
        const ids = inBox(floor, boxOf({ x: drag.startX, y: drag.startY }, end), layers)
          .filter(id => { const i = floor.items?.find(q => q.id === id); return !i || shows(itemLayer(i.kind)); });
        if (ids.length === 1) pick(ids[0]);
        else { onSelect(null); setGroup(new Set(ids)); }
      }
    } else if (drag?.command) exec(drag.command);
    setDrag(null);
  };

  const room = floor.rooms.find(r => r.id === selected);
  const opening = floor.openings.find(o => o.id === selected);
  const item = floor.items?.find(i => i.id === selected);
  const note = floor.notes?.find(n => n.id === selected);
  /** The members of a selection box that this user may change. */
  function editableOf(ids: ReadonlySet<string>) {
    return new Set([...ids].filter(id => {
      if (floor.rooms.some(r => r.id === id)) return canRooms;
      if (floor.openings.some(o => o.id === id)) return canOpenings;
      if (floor.notes?.some(n => n.id === id)) return canNotes;
      const i = floor.items?.find(q => q.id === id);
      return !!i && can[itemLayer(i.kind)];
    }));
  }
  const remove = () => {
    if (group.size > 1) { if (exec(removeGroup(floor, editableOf(group)))) setGroup(new Set()); return; }
    const cmd: Command | null = room && canRooms ? { type: 'removeRoom', roomId: room.id }
      : opening && canOpenings ? { type: 'removeOpening', openingId: opening.id }
        : item && can[itemLayer(item.kind)] ? { type: 'removeItem', itemId: item.id }
          : note && canNotes ? { type: 'removeNote', noteId: note.id } : null;
    if (exec(cmd)) onSelect(null);
  };
  const nudge = (dx: number, dy: number) => {
    if (group.size > 1) { exec(moveGroup(floor, editableOf(group), dx, dy)); return; }
    if (room && canRooms) exec({ type: 'moveRoom', roomId: room.id, x: room.x + dx, y: room.y + dy });
    if (item && can[itemLayer(item.kind)]) exec({ type: 'updateItem', itemId: item.id, x: item.x + dx, y: item.y + dy });
    if (note && canNotes) exec({ type: 'updateNote', noteId: note.id, x: note.x + dx, y: note.y + dy });
    const host = opening && floor.rooms.find(r => r.id === opening.room);
    if (!opening || !host || !canOpenings) return;
    exec(slideOpening(host, opening, opening.offset + (alongX(opening.side) ? dx : dy), { grid: null, walls: false }));
  };
  const onKeyDown = (e: KeyboardEvent, id: string) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { if (drag) setDrag(null); else pick(null); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); return; }
    if (id !== selected && !group.has(id)) return; // only change what is both focused and selected
    const s = Number(grid);
    const d = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); nudge(...d); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
    else if ((e.key === 'r' || e.key === 'R') && item && can[itemLayer(item.kind)]) { e.preventDefault(); exec({ type: 'updateItem', itemId: item.id, rotation: nextRotation(item.rotation) }); }
  };
  const element = (id: string, label: string) => ({
    tabIndex: 0, role: 'button', 'aria-pressed': selected === id || group.has(id), 'aria-label': `${label}${bad.has(id) ? ', has a problem' : ''}`,
    onKeyDown: (e: KeyboardEvent) => onKeyDown(e, id),
  });

  const rooms = new Map(shownFloor.rooms.map(r => [r.id, r]));
  const active = selected ? rooms.get(selected) : undefined;
  const toggle = (set: ReadonlySet<LayerKey>, k: LayerKey) => { const n = new Set(set); if (!n.delete(k)) n.add(k); return n; };
  const box = drag?.kind === 'box' && drag.end ? boxOf({ x: drag.startX, y: drag.startY }, drag.end) : null;
  const m = ruler ? measure(ruler.a, ruler.b) : null;
  const itemsShown = (shownFloor.items ?? []).filter(i => shows(itemLayer(i.kind)));

  return (
    <div className="editor">
      <Card>
        <div className="editor-toolbar">
          <div className="button-row" role="group" aria-label="History">
            <Button variant="secondary" disabled={!state.canUndo} onClick={() => session.undo()} title="Ctrl+Z">Undo</Button>
            <Button variant="secondary" disabled={!state.canRedo} onClick={() => session.redo()} title="Ctrl+Y">Redo</Button>
          </div>
          <div className="button-row" role="group" aria-label="Tool">
            {TOOLS.map(t => (
              <Button key={t.id} variant="secondary" aria-pressed={tool === t.id} disabled={t.id === 'note' && !rights.annotations}
                title={`Key ${t.key}`} onClick={() => chooseTool(t.id)}>{t.label}</Button>
            ))}
          </div>
          <SaveStatus status={state.status} onRetry={() => session.flush()} />
        </div>
        {state.notice && <Alert tone="warning">{state.notice} <Button variant="link" onClick={() => session.dismiss()}>Dismiss</Button></Alert>}
        {notice && <Alert tone="warning">{notice} <Button variant="link" onClick={() => setNotice(null)}>Dismiss</Button></Alert>}
        <svg ref={svg} className={`floor-plan editing tool-${tool}${drag ? ' dragging' : ''}`} viewBox={`-5 -5 ${width + 8} ${depth + 8}`} role="group"
          aria-label={`Editable plan, ${floor.level === 0 ? 'ground floor' : `floor ${floor.level}`}`}
          onPointerMove={track} onPointerUp={drop} onPointerCancel={() => setDrag(null)} onPointerDown={beginBackground}>
          <defs>
            <pattern id="plan-grid" width={Number(grid)} height={Number(grid)} y={depth % Number(grid)} patternUnits="userSpaceOnUse">
              <path d={`M ${grid} 0 H 0 V ${grid}`} className="grid-line" />
            </pattern>
          </defs>
          <rect x={0} y={0} width={width} height={depth} className="plot" />
          {shows('structure') && shownFloor.rooms.map(r => (
            <g key={r.id} data-room={r.id} className={`${bad.has(r.id) ? 'bad' : ''}${canRooms ? ' movable' : ''}${group.has(r.id) ? ' grouped' : ''}`}
              onPointerDown={e => begin(e, 'move', r.id, canRooms)} {...element(r.id, `${names.get(r.id)}, ${feetInches(r.w)} by ${feetInches(r.d)}`)}>
              <rect x={r.x} y={Y(r.y + r.d)} width={r.w} height={r.d} fill={FILL[r.type] ?? '#f4f4f4'} className="room" />
              <RoomText room={r} label={names.get(r.id) ?? r.type} y={Y(r.y + r.d / 2)} dimensions={dimensions} />
            </g>
          ))}
          {showGrid && <rect x={0} y={0} width={width} height={depth} fill="url(#plan-grid)" className="overlay" />}
          {env.x1 > env.x0 && env.y1 > env.y0 && <rect x={env.x0} y={Y(env.y1)} width={env.x1 - env.x0} height={env.y1 - env.y0} className="setback overlay" />}
          {itemsShown.map(i => (
            <g key={i.id} data-item={i.id} className={`${selected === i.id || group.has(i.id) ? 'selected' : ''}${can[itemLayer(i.kind)] ? ' movable' : ''}`}
              onPointerDown={e => begin(e, 'item', i.id, can[itemLayer(i.kind)])} {...element(i.id, `${names.get(i.id)}, ${LAYER_LABEL[itemLayer(i.kind)]}`)}>
              <ItemShape item={i} Y={Y} />
            </g>
          ))}
          {active && shows('structure') && <rect x={active.x} y={Y(active.y + active.d)} width={active.w} height={active.d} className="selection overlay" />}
          {active && canRooms && tool === 'select' && SIDES.map(s => {
            const L = sideLine(active, s);
            const p = L.along === 'x' ? { x1: L.from + 0.5, x2: L.to - 0.5, y1: Y(L.at), y2: Y(L.at) } : { x1: L.at, x2: L.at, y1: Y(L.from + 0.5), y2: Y(L.to - 0.5) };
            // Pressing a handle must not take the keyboard focus away from the room.
            return <line key={s} {...p} data-wall={s} className={`handle ${L.along === 'x' ? 'ns' : 'ew'}`} onMouseDown={e => e.preventDefault()} onPointerDown={e => begin(e, 'wall', active.id, true, s)} />;
          })}
          {shows('openings') && shownFloor.openings.map(o => {
            const r = rooms.get(o.room);
            if (!r) return null;
            const [x1, y1, x2, y2] = openingLine(o, r);
            const p = { x1, y1: Y(y1), x2, y2: Y(y2) };
            return (
              <g key={o.id} data-opening={o.id} className={`${selected === o.id || group.has(o.id) ? 'selected' : ''}${bad.has(o.id) ? ' bad' : ''}`}
                onPointerDown={e => begin(e, 'opening', o.id, canOpenings)} {...element(o.id, `${names.get(o.id)}, ${feetInches(o.width)} wide`)}>
                <line {...p} className={o.kind} />
                <line {...p} className="hit" />
              </g>
            );
          })}
          {shows('annotations') && (shownFloor.notes ?? []).map(n => (
            <g key={n.id} data-note={n.id} className={`${selected === n.id || group.has(n.id) ? 'selected' : ''}${canNotes ? ' movable' : ''}`}
              onPointerDown={e => begin(e, 'note', n.id, canNotes)} {...element(n.id, `${names.get(n.id)}: ${n.text}`)}>
              <NoteShape note={n} Y={Y} />
            </g>
          ))}
          {pendingNote && <circle cx={pendingNote.x} cy={Y(pendingNote.y)} r={0.45} className="pin pending" />}
          {drag?.guideX !== undefined && <line x1={drag.guideX} x2={drag.guideX} y1={0} y2={depth} className="guide" />}
          {drag?.guideY !== undefined && <line x1={0} x2={width} y1={Y(drag.guideY)} y2={Y(drag.guideY)} className="guide" />}
          {box && <rect x={box.x0} y={Y(box.y1)} width={box.x1 - box.x0} height={box.y1 - box.y0} className="select-box overlay" />}
          {ruler && m && (
            <g className="ruler overlay" data-testid="ruler">
              <line x1={ruler.a.x} y1={Y(ruler.a.y)} x2={ruler.b.x} y2={Y(ruler.b.y)} />
              <circle cx={ruler.a.x} cy={Y(ruler.a.y)} r={0.25} /><circle cx={ruler.b.x} cy={Y(ruler.b.y)} r={0.25} />
              <text x={(ruler.a.x + ruler.b.x) / 2} y={Y((ruler.a.y + ruler.b.y) / 2) - 0.6} textAnchor="middle" fontSize={1.3}>{feetInches(m.distance)}</text>
            </g>
          )}
          {dimensions && shows('structure') && <OverallDimensions floor={shownFloor} Y={Y} />}
          {overlay?.(Y)}
          <text x={width / 2} y={depth + 2.2} className="road-label" textAnchor="middle" fontSize={1.4}>Front</text>
        </svg>
        <p className="hint" role="status">
          {tool === 'measure'
            ? (m && m.distance > 0 ? `Distance ${feetInches(m.distance)}: ${feetInches(m.dx)} across, ${feetInches(m.dy)} deep.` : 'Drag from one point to another to measure. Points snap to corners and wall middles. Esc to stop.')
            : tool === 'note' ? 'Click where the note should go. Esc to stop.'
              : group.size > 1 ? `${group.size} items selected. Drag one to move them all, use the arrow keys, or press Delete.`
                : rights.structure
                  ? 'Drag a room to move it, or select it and drag one of its walls. Drag across empty space to select several. Arrow keys move, Delete removes, R turns an item. The dashed line is the setback boundary.'
                  : 'Select something to change it. Drag across empty space to select several.'}
        </p>
        {pendingNote && <NewNote at={pendingNote} onCancel={() => setPendingNote(null)}
          onAdd={text => { const n = newNote(pendingNote, text); if (exec({ type: 'addNote', floor: floor.level, note: n })) { setPendingNote(null); pick(n.id); } }} />}
        <CommandLine layout={layout} floor={floor} names={names} exec={exec} session={session} onSelect={pick} />
        {designId && <DesignAssistant designId={designId} layout={layout} revision={state.revision} exec={exec} />}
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
              <Check label="Ortho: straight moves only (or hold Shift)" checked={orthoOn} onChange={setOrthoOn} />
              <Check label="Move shared walls together" checked={together} onChange={setTogether} />
            </div>
          </div>
          <div className="layers">
            {LAYERS.map(l => (
              <div key={l.key} role="group" aria-label={`${l.label} layer`}>
                <strong>{l.label}</strong>{!rights[l.key] && <span className="hint"> (view only)</span>}
                <Check label="Show" checked={!hidden.has(l.key)} onChange={() => setHidden(toggle(hidden, l.key))} />
                <Check label="Lock" checked={locked.has(l.key)} onChange={() => setLocked(toggle(locked, l.key))} />
              </div>
            ))}
          </div>
        </details>
      </Card>
      <div>
        <Card>
          <PlanProperties session={session} exec={exec} layout={layout} floor={floor} names={names} selected={selected} group={group}
            can={can} onSelect={pick} onRemove={remove} />
        </Card>
        {(rights.furniture || rights.electrical || rights.plumbing) && (
          <Card>
            <ComponentLibrary floor={floor} layout={layout} selected={selected} can={can} exec={exec} onSelect={pick} />
          </Card>
        )}
      </div>
    </div>
  );
}

function NewNote({ at, onAdd, onCancel }: { at: Point; onAdd: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  return (
    <form className="add-item" onSubmit={e => { e.preventDefault(); if (text.trim()) onAdd(text); }}>
      <TextField label={`Note at ${feetInches(at.x)} from the left, ${feetInches(at.y)} from the front`} value={text} maxLength={200} autoFocus
        onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') onCancel(); }} />
      <Button type="submit" variant="secondary" disabled={!text.trim()}>Pin note</Button>
      <Button type="button" variant="link" onClick={onCancel}>Cancel</Button>
    </form>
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
