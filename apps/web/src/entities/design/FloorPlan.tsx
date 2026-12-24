import type { ReactNode } from 'react';
import { itemType, type Layout, type Opening, type Room } from '@housevision/design-engine';
import { ItemShape, NoteShape, type Highlight } from './symbols';

/** Fill per room type; the plan also labels every room, so colour is never the only cue (WCAG 1.4.1). */
export const FILL: Record<string, string> = {
  bedroom: '#dbe9f6', bathroom: '#d7efe9', kitchen: '#fbe7c9', living: '#f6e3e3', living_dining: '#f6e3e3', dining: '#f3e9d8',
  stair: '#e4e0f1', corridor: '#f1f1ee', parking: '#e6e6e6', puja: '#fff1c1', study: '#e3efd9', store: '#ececec',
  balcony: '#e8f4fb', utility: '#ececec', guest: '#dbe9f6', lounge: '#f1f1ee',
};
const LABEL: Record<string, string> = { living_dining: 'Living + dining', bathroom: 'Bath', parking: 'Parking' };

export const roomLabel = (r: Room) => r.name ?? LABEL[r.type] ?? r.type.charAt(0).toUpperCase() + r.type.slice(1);

/** Largest size (ft) up to 2.2 at which the label fits between the walls; a glyph is about 0.6 em wide on average. */
export const labelSize = (r: Room, label = roomLabel(r)) => Math.min(2.2, (r.w - 1) / (0.6 * label.length), r.d / 2);

/** Names people can find on the plan, for rooms ("Kitchen", or "Bedroom 2" when there are several) and openings; ids stay internal. */
export function itemNames(layout: Layout): Map<string, string> {
  const rooms = layout.floors.flatMap(f => f.rooms);
  const out = new Map<string, string>(), total = new Map<string, number>(), seen = new Map<string, number>();
  for (const r of rooms) total.set(roomLabel(r), (total.get(roomLabel(r)) ?? 0) + 1);
  for (const r of rooms) {
    const l = roomLabel(r), n = (seen.get(l) ?? 0) + 1;
    seen.set(l, n);
    out.set(r.id, total.get(l)! > 1 ? `${l} ${n}` : l);
  }
  // Doors and windows by their room, numbered when a room has several of one kind ("Door 2 of Kitchen").
  for (const f of layout.floors) {
    const count = new Map<string, number>(), seenOf = new Map<string, number>();
    for (const o of f.openings) count.set(`${o.kind} ${o.room}`, (count.get(`${o.kind} ${o.room}`) ?? 0) + 1);
    for (const o of f.openings) {
      const key = `${o.kind} ${o.room}`, n = (seenOf.get(key) ?? 0) + 1;
      seenOf.set(key, n);
      out.set(o.id, `${o.kind === 'door' ? 'Door' : 'Window'}${count.get(key)! > 1 ? ` ${n}` : ''} of ${out.get(o.room) ?? 'a removed room'}`);
    }
  }
  // Items by their library name, numbered when there are several ("Socket 3"); notes in order ("Note 2").
  const items = layout.floors.flatMap(f => f.items ?? []);
  const kinds = new Map<string, number>(), seenKind = new Map<string, number>();
  for (const i of items) kinds.set(i.kind, (kinds.get(i.kind) ?? 0) + 1);
  for (const i of items) {
    const n = (seenKind.get(i.kind) ?? 0) + 1, name = itemType(i.kind)?.name ?? i.kind;
    seenKind.set(i.kind, n);
    out.set(i.id, kinds.get(i.kind)! > 1 ? `${name} ${n}` : name);
  }
  layout.floors.flatMap(f => f.notes ?? []).forEach((n, k) => out.set(n.id, `Note ${k + 1}`));
  return out;
}

/** The wall piece an opening sits on, in plan coordinates (y grows to the rear). */
export function openingLine(o: Opening, r: Room): [number, number, number, number] {
  switch (o.side) {
    case 'front': return [r.x + o.offset, r.y, r.x + o.offset + o.width, r.y];
    case 'rear': return [r.x + o.offset, r.y + r.d, r.x + o.offset + o.width, r.y + r.d];
    case 'left': return [r.x, r.y + o.offset, r.x, r.y + o.offset + o.width];
    case 'right': return [r.x + r.w, r.y + o.offset, r.x + r.w, r.y + o.offset + o.width];
  }
}

/**
 * One floor of a layout as SVG, road side at the bottom like a site plan. A pure render of the layout document
 * (HLD 5). PlanEditor draws the same shapes with handles.
 */
export function FloorPlan({ layout, level = 0, compact = false, title, names, highlight, children }: {
  layout: Layout; level?: number; compact?: boolean; title?: string; names?: ReadonlyMap<string, string>;
  /** Elements to mark, for comparing versions (FR-EDT-45). Marked by outline and pattern, never by colour alone. */
  highlight?: ReadonlyMap<string, Highlight>;
  /** Extra drawing on top, in plan coordinates with y already flipped. */
  children?: (Y: (y: number) => number) => ReactNode;
}) {
  const floor = layout.floors.find(f => f.level === level) ?? layout.floors[0];
  const { width, depth } = layout.plot;
  const pad = 2;
  const rooms = new Map(floor.rooms.map(r => [r.id, r]));
  const nameOf = (r: Room) => names?.get(r.id) ?? roomLabel(r);
  // Flip y so the front (road) is at the bottom of the drawing.
  const Y = (y: number) => depth - y;
  const label = title ?? `Floor plan, ${level === 0 ? 'ground floor' : `floor ${level}`}: ${floor.rooms.map(nameOf).join(', ')}`;
  return (
    <svg className="floor-plan" viewBox={`${-pad} ${-pad} ${width + 2 * pad} ${depth + 2 * pad}`} role="img" aria-label={label}>
      <rect x={0} y={0} width={width} height={depth} className="plot" />
      {floor.rooms.map(r => (
        <g key={r.id} data-room={r.id} className={highlight?.has(r.id) ? `diff-${highlight.get(r.id)}` : undefined}>
          <rect x={r.x} y={Y(r.y + r.d)} width={r.w} height={r.d} fill={FILL[r.type] ?? '#f4f4f4'} className="room" />
          {!compact && r.w >= 5 && r.d >= 4 && (
            <text x={r.x + r.w / 2} y={Y(r.y + r.d / 2)} className="room-label" textAnchor="middle" dominantBaseline="middle"
              fontSize={labelSize(r, nameOf(r))}>
              {nameOf(r)}
            </text>
          )}
        </g>
      ))}
      {floor.openings.map(o => {
        const r = rooms.get(o.room);
        if (!r) return null;
        const [x1, y1, x2, y2] = openingLine(o, r);
        const mark = highlight?.get(o.id);
        return <line key={o.id} data-opening={o.id} x1={x1} y1={Y(y1)} x2={x2} y2={Y(y2)} className={`${o.kind === 'door' ? 'door' : 'window'}${mark ? ` diff-${mark}` : ''}`} />;
      })}
      {(floor.items ?? []).map(i => <g key={i.id} data-item={i.id}><ItemShape item={i} Y={Y} highlight={highlight?.get(i.id)} /></g>)}
      {!compact && (floor.notes ?? []).map(n => <g key={n.id} data-note={n.id}><NoteShape note={n} Y={Y} highlight={highlight?.get(n.id)} /></g>)}
      {children?.(Y)}
      {!compact && <text x={width / 2} y={depth + pad - 0.4} className="road-label" textAnchor="middle" fontSize={1.6}>Front</text>}
    </svg>
  );
}
