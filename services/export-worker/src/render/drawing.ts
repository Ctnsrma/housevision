import { DIMENSIONS, footprint, itemType, roomLabel, walls, type Floor, type Layout, type Opening, type Room } from '@housevision/design-engine';

/**
 * A floor as a 2D drawing, in plan feet: x along the plot width, y from the front (road side) to the rear. The SVG, PDF
 * and DXF writers draw the same thing; only their frames differ. Wall thicknesses are the viewer's INDICATIVE values.
 */
export interface Rect { x: number; y: number; w: number; d: number }
export interface Seg { x1: number; y1: number; x2: number; y2: number }
export interface WallPiece extends Rect { kind: 'exterior' | 'interior' }
/** A door: the gap in the wall, the open leaf from the hinge, and the swing arc (centre at the hinge). */
export interface Door { id: string; leaf: Seg; hinge: { x: number; y: number }; radius: number; startDeg: number; endDeg: number }
/** A window: two lines along the wall inside the gap. */
export interface Window { id: string; lines: [Seg, Seg] }
export interface RoomLabel { id: string; name: string; size: string; area: number; cx: number; cy: number; rect: Rect }
export interface ItemMark extends Rect { kind: string; layer: string; label: string }
export interface PlanFloor {
  level: number; title: string;
  rooms: RoomLabel[]; walls: WallPiece[]; doors: Door[]; windows: Window[]; items: ItemMark[];
  notes: { x: number; y: number; text: string }[];
}

const EPS = 1e-6;

export const floorTitle = (level: number) => (level === 0 ? 'Ground floor' : level === 1 ? 'First floor' : level === 2 ? 'Second floor' : `Floor ${level}`);

const feet = (n: number) => {
  const total = Math.round(n * 12);
  return `${Math.floor(total / 12)}'${total % 12}"`;
};

/** Where an opening sits: the wall line, and the span along it. */
function span(o: Opening, r: Room) {
  const alongX = o.side === 'front' || o.side === 'rear';
  const at = o.side === 'front' ? r.y : o.side === 'rear' ? r.y + r.d : o.side === 'left' ? r.x : r.x + r.w;
  const from = (alongX ? r.x : r.y) + o.offset;
  // Into the room the opening belongs to.
  const inward = o.side === 'front' || o.side === 'left' ? 1 : -1;
  return { alongX, at, from, to: from + o.width, inward };
}

export function planFloor(floor: Floor): PlanFloor {
  const rooms = new Map(floor.rooms.map(r => [r.id, r]));
  const spans = floor.openings.flatMap(o => { const r = rooms.get(o.room); return r ? [{ o, ...span(o, r) }] : []; });
  const pieces: WallPiece[] = [];
  for (const w of walls(floor)) {
    const alongX = Math.abs(w.y1 - w.y2) < EPS;
    const at = alongX ? w.y1 : w.x1;
    const [from, to] = alongX ? [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)] : [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)];
    const t = w.kind === 'exterior' ? DIMENSIONS.exteriorWall : DIMENSIONS.interiorWall;
    const holes = spans
      .filter(s => s.alongX === alongX && Math.abs(s.at - at) < EPS && s.to > from + EPS && s.from < to - EPS)
      .map(s => [Math.max(from, s.from), Math.min(to, s.to)] as const)
      .sort((a, b) => a[0] - b[0]);
    let cursor = from;
    const push = (a: number, b: number) => {
      if (b - a < EPS) return;
      pieces.push(alongX ? { kind: w.kind, x: a, y: at - t / 2, w: b - a, d: t } : { kind: w.kind, x: at - t / 2, y: a, w: t, d: b - a });
    };
    for (const [a, b] of holes) { if (a > cursor) push(cursor, a); cursor = Math.max(cursor, b); }
    push(cursor, to);
  }

  const doors: Door[] = [], windows: Window[] = [];
  for (const s of spans) {
    const thick = DIMENSIONS.interiorWall / 2; // window lines sit inside the thinner wall, so they show on both kinds
    if (s.o.kind === 'door') {
      // Hinge at the span start; the leaf stands open, square to the wall, into the room.
      const hinge = s.alongX ? { x: s.from, y: s.at } : { x: s.at, y: s.from };
      const leafEnd = s.alongX ? { x: s.from, y: s.at + s.inward * s.o.width } : { x: s.at + s.inward * s.o.width, y: s.from };
      // The swing from the open leaf to the closed position along the wall: degrees counter-clockwise from +x, y up.
      const [startDeg, endDeg] = s.alongX
        ? (s.inward > 0 ? [0, 90] : [270, 360])
        : (s.inward > 0 ? [0, 90] : [90, 180]);
      doors.push({ id: s.o.id, leaf: { x1: hinge.x, y1: hinge.y, x2: leafEnd.x, y2: leafEnd.y }, hinge, radius: s.o.width, startDeg, endDeg });
    } else {
      const lines: [Seg, Seg] = s.alongX
        ? [{ x1: s.from, y1: s.at - thick, x2: s.to, y2: s.at - thick }, { x1: s.from, y1: s.at + thick, x2: s.to, y2: s.at + thick }]
        : [{ x1: s.at - thick, y1: s.from, x2: s.at - thick, y2: s.to }, { x1: s.at + thick, y1: s.from, x2: s.at + thick, y2: s.to }];
      windows.push({ id: s.o.id, lines });
    }
  }

  return {
    level: floor.level,
    title: floorTitle(floor.level),
    rooms: floor.rooms.map(r => ({
      id: r.id, name: roomLabel(r), size: `${feet(r.w)} x ${feet(r.d)}`, area: Math.round(r.w * r.d),
      cx: r.x + r.w / 2, cy: r.y + r.d / 2, rect: { x: r.x, y: r.y, w: r.w, d: r.d },
    })),
    walls: pieces,
    doors, windows,
    items: (floor.items ?? []).map(i => {
      const t = itemType(i.kind), f = footprint(i.kind, i.rotation);
      return { kind: i.kind, layer: t?.layer ?? 'furniture', label: t?.name ?? i.kind, x: i.x - f.w / 2, y: i.y - f.d / 2, w: f.w, d: f.d };
    }),
    notes: (floor.notes ?? []).map(n => ({ x: n.x, y: n.y, text: n.text })),
  };
}

export const planFloors = (layout: Layout) => [...layout.floors].sort((a, b) => a.level - b.level).map(planFloor);

/** Drawing extent around the plot, in feet: room for dimension lines and the north arrow. */
export const MARGIN_FT = 4;

/** Standard scales, largest drawing first (FR-EXP-13). */
export const SCALES = [50, 100, 200] as const;
export const PAPER = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 } } as const; // landscape, mm
/** Paper margin and the title block's height, mm. */
export const PAGE = { margin: 10, title: 34 } as const;

export const MM_PER_FT = 304.8;

export function fitsAt(layout: Layout, scale: number, paper: keyof typeof PAPER): boolean {
  const p = PAPER[paper];
  const w = ((layout.plot.width + 2 * MARGIN_FT) * MM_PER_FT) / scale;
  const h = ((layout.plot.depth + 2 * MARGIN_FT) * MM_PER_FT) / scale;
  return w <= p.w - 2 * PAGE.margin && h <= p.h - 2 * PAGE.margin - PAGE.title;
}

/** The chosen scale if it fits; otherwise the largest standard scale that does; null when none does. */
export function chooseScale(layout: Layout, paper: keyof typeof PAPER, wanted?: number): number | null {
  if (wanted) return fitsAt(layout, wanted, paper) ? wanted : null;
  return SCALES.find(s => fitsAt(layout, s, paper)) ?? null;
}
