import type { Layout, Opening, Room } from '@housevision/design-engine';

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
  for (const f of layout.floors) for (const o of f.openings) out.set(o.id, `${o.kind === 'door' ? 'Door' : 'Window'} of ${out.get(o.room) ?? 'a removed room'}`);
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
export function FloorPlan({ layout, level = 0, compact = false, title, names }: { layout: Layout; level?: number; compact?: boolean; title?: string; names?: ReadonlyMap<string, string> }) {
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
        <g key={r.id} data-room={r.id}>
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
        return <line key={o.id} x1={x1} y1={Y(y1)} x2={x2} y2={Y(y2)} className={o.kind === 'door' ? 'door' : 'window'} />;
      })}
      {!compact && <text x={width / 2} y={depth + pad - 0.4} className="road-label" textAnchor="middle" fontSize={1.6}>Front</text>}
    </svg>
  );
}
