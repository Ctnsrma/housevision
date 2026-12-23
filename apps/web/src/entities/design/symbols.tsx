import { footprint, itemType, type Item, type Note } from '@housevision/design-engine';

/** Short marks for service points, drawn inside a circle like on a drawing sheet. */
const MARK: Record<string, string> = {
  switchboard: 'SB', socket: 'S', 'power-socket': 'P', light: 'L', fan: 'F', 'ac-point': 'AC', 'db-box': 'DB',
  tap: 'T', 'floor-drain': 'D', 'water-heater': 'G',
};

export type Highlight = 'added' | 'removed' | 'changed';

/** An item as drawn on the plan: its footprint, or a marked circle for a point. y is already flipped by Y. */
export function ItemShape({ item, Y, highlight }: { item: Item; Y: (y: number) => number; highlight?: Highlight }) {
  const t = itemType(item.kind);
  const f = footprint(item.kind, item.rotation);
  const mark = MARK[item.kind];
  const cls = `item ${t?.layer ?? 'furniture'}${highlight ? ` diff-${highlight}` : ''}`;
  if (mark) {
    const r = Math.max(0.45, Math.min(f.w, f.d) / 2 + 0.15);
    return (
      <g className={cls}>
        <circle cx={item.x} cy={Y(item.y)} r={r} />
        <text x={item.x} y={Y(item.y)} textAnchor="middle" dominantBaseline="central" fontSize={mark.length > 1 ? r * 0.8 : r * 1.1}>{mark}</text>
      </g>
    );
  }
  return (
    <g className={cls}>
      <rect x={item.x - f.w / 2} y={Y(item.y + f.d / 2)} width={f.w} height={f.d} fill={t?.color ?? '#ccc'} rx={0.15} />
      {/* A short line on the item's back edge shows which way it faces once turned. */}
      <FacingMark item={item} w={f.w} d={f.d} Y={Y} />
    </g>
  );
}

function FacingMark({ item, w, d, Y }: { item: Item; w: number; d: number; Y: (y: number) => number }) {
  const [x0, x1, y0, y1] = [item.x - w / 2, item.x + w / 2, item.y - d / 2, item.y + d / 2];
  const inset = 0.25;
  const line = item.rotation === 0 ? [x0 + inset, y1 - inset, x1 - inset, y1 - inset]
    : item.rotation === 180 ? [x0 + inset, y0 + inset, x1 - inset, y0 + inset]
      : item.rotation === 90 ? [x0 + inset, y0 + inset, x0 + inset, y1 - inset]
        : [x1 - inset, y0 + inset, x1 - inset, y1 - inset];
  return <line x1={line[0]} y1={Y(line[1])} x2={line[2]} y2={Y(line[3])} className="facing" />;
}

/** A note: a pin and its text in a small label. */
export function NoteShape({ note, Y, highlight, fontSize = 1 }: { note: Note; Y: (y: number) => number; highlight?: Highlight; fontSize?: number }) {
  const text = note.text.length > 40 ? `${note.text.slice(0, 39)}…` : note.text;
  const w = text.length * fontSize * 0.55 + 0.8;
  return (
    <g className={`note${highlight ? ` diff-${highlight}` : ''}`}>
      <circle cx={note.x} cy={Y(note.y)} r={0.35} className="pin" />
      <rect x={note.x + 0.5} y={Y(note.y) - fontSize * 1.4} width={w} height={fontSize * 1.4} rx={0.2} className="label" />
      <text x={note.x + 0.9} y={Y(note.y) - fontSize * 0.45} fontSize={fontSize}>{text}</text>
    </g>
  );
}
