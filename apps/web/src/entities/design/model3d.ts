import { footprint, itemType, material, walls, type Floor, type Layout, type Opening, type Room } from '@housevision/design-engine';

/**
 * Layout document -> boxes for the 3D viewer (HLD 5: the scene is a pure render of the layout doc). No three.js here,
 * so it is unit-tested without WebGL.
 *
 * Frame: three.js y is up; plot x stays x; plot y (front -> rear) becomes -z, so the front faces a camera at +z.
 * Dimensions are INDICATIVE defaults for visualisation (feet), not structural values.
 */
export const DIMENSIONS = {
  floorHeight: 10,
  slab: 0.4,
  exteriorWall: 0.75, // 9 in brick
  interiorWall: 0.375, // 4.5 in brick
  doorHead: 7,
  windowSill: 3,
  windowHead: 7,
  parapet: 3,
} as const;

export type BoxKind = 'wall' | 'floor' | 'roof' | 'parapet' | 'step' | 'item';
export interface Box {
  id: string;
  kind: BoxKind;
  level: number;
  /** Centre and size in three.js axes (x, y up, z). */
  center: [number, number, number];
  size: [number, number, number];
  color: string;
  /** Room the box belongs to, for floors and steps. */
  roomId?: string;
}

export interface Model3D {
  boxes: Box[];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  /** Text alternative for the canvas (WCAG 1.1.1): rooms per floor. */
  summary: { level: number; rooms: { id: string; label: string; area: number }[] }[];
}

const FLOOR_COLOR: Record<string, string> = {
  bedroom: '#cfe0f1', guest: '#cfe0f1', bathroom: '#c9e8e0', kitchen: '#f6dcb4', living: '#efd4d4', living_dining: '#efd4d4',
  dining: '#eddcc3', stair: '#d9d3ea', corridor: '#e7e6e1', parking: '#d6d6d6', puja: '#fbe6a6', study: '#d6e8c9',
  store: '#e0e0e0', balcony: '#d9ecf6', utility: '#e0e0e0', lounge: '#e7e6e1',
};
const WALL = { exterior: '#e4d9c6', interior: '#f1ebe0' };
const ROOF = '#9c958a';
const LABEL: Record<string, string> = { living_dining: 'Living and dining', bathroom: 'Bathroom' };
export const roomLabel = (r: Room) => r.name ?? LABEL[r.type] ?? r.type.charAt(0).toUpperCase() + r.type.slice(1).replace(/_/g, ' ');

const EPS = 1e-6;
const r2 = (n: number) => Math.round(n * 1000) / 1000;

/** Plot rectangle (x, y, w, d) at heights y0..y1 -> box. */
function box(id: string, kind: BoxKind, level: number, x: number, y: number, w: number, d: number, y0: number, y1: number, color: string, roomId?: string): Box {
  return {
    id, kind, level, color, ...(roomId ? { roomId } : {}),
    center: [r2(x + w / 2), r2((y0 + y1) / 2), r2(-(y + d / 2))],
    size: [r2(w), r2(y1 - y0), r2(d)],
  };
}

/** The wall line an opening sits on: axis, fixed coordinate and range along it. */
function openingSpan(o: Opening, r: Room) {
  const alongX = o.side === 'front' || o.side === 'rear';
  const at = o.side === 'front' ? r.y : o.side === 'rear' ? r.y + r.d : o.side === 'left' ? r.x : r.x + r.w;
  const start = (alongX ? r.x : r.y) + o.offset;
  return { alongX, at, from: start, to: start + o.width, kind: o.kind };
}

/** Wall pieces with holes for doors and windows: full height between openings, sill and lintel parts at them. */
function wallBoxes(floor: Floor, base: number, wallColor: Record<'exterior' | 'interior', string>): Box[] {
  const D = DIMENSIONS;
  const top = base + D.floorHeight - D.slab;
  const rooms = new Map(floor.rooms.map(r => [r.id, r]));
  const spans = floor.openings.flatMap(o => { const r = rooms.get(o.room); return r ? [openingSpan(o, r)] : []; });
  const out: Box[] = [];
  for (const w of walls(floor)) {
    const alongX = Math.abs(w.y1 - w.y2) < EPS;
    const at = alongX ? w.y1 : w.x1;
    const [from, to] = alongX ? [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)] : [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)];
    const t = w.kind === 'exterior' ? D.exteriorWall : D.interiorWall;
    const holes = spans
      .filter(s => s.alongX === alongX && Math.abs(s.at - at) < EPS && s.to > from + EPS && s.from < to - EPS)
      .map(s => ({ from: Math.max(from, s.from), to: Math.min(to, s.to), kind: s.kind }))
      .sort((a, b) => a.from - b.from);
    // Pieces along the wall: [from, to, y0, y1].
    const pieces: [number, number, number, number][] = [];
    let cursor = from;
    for (const h of holes) {
      if (h.from > cursor + EPS) pieces.push([cursor, h.from, base, top]);
      const head = h.kind === 'door' ? D.doorHead : D.windowHead;
      if (h.kind === 'window') pieces.push([h.from, h.to, base, base + D.windowSill]);
      pieces.push([h.from, h.to, base + head, top]);
      cursor = Math.max(cursor, h.to);
    }
    if (to > cursor + EPS) pieces.push([cursor, to, base, top]);
    const color = wallColor[w.kind];
    pieces.forEach(([a, b, y0, y1], i) => {
      const id = `${floor.level}:${w.id}:${i}`;
      // Thickness straddles the wall line; length runs along it.
      out.push(alongX
        ? box(id, 'wall', floor.level, a, at - t / 2, b - a, t, y0, y1, color)
        : box(id, 'wall', floor.level, at - t / 2, a, t, b - a, y0, y1, color));
    });
  }
  return out;
}

/** Parts of rectangle r not covered by any of `cover`, as rectangles (grid decomposition, rows merged). */
export function uncovered(r: { x: number; y: number; w: number; d: number }, cover: { x: number; y: number; w: number; d: number }[]) {
  const xs = [...new Set([r.x, r.x + r.w, ...cover.flatMap(c => [c.x, c.x + c.w])])].filter(v => v >= r.x - EPS && v <= r.x + r.w + EPS).sort((a, b) => a - b);
  const ys = [...new Set([r.y, r.y + r.d, ...cover.flatMap(c => [c.y, c.y + c.d])])].filter(v => v >= r.y - EPS && v <= r.y + r.d + EPS).sort((a, b) => a - b);
  const out: { x: number; y: number; w: number; d: number }[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    let run: { x: number; y: number; w: number; d: number } | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
      const covered = cover.some(c => cx > c.x && cx < c.x + c.w && cy > c.y && cy < c.y + c.d);
      if (covered || xs[i + 1] - xs[i] < EPS || ys[j + 1] - ys[j] < EPS) { if (run) out.push(run); run = null; continue; }
      if (run) run.w = xs[i + 1] - run.x;
      else run = { x: xs[i], y: ys[j], w: xs[i + 1] - xs[i], d: ys[j + 1] - ys[j] };
    }
    if (run) out.push(run);
  }
  return out;
}

/** Steps rising one storey along the stair room's longer side, from its front (or left) end. */
function stairSteps(r: Room, level: number, base: number): Box[] {
  const n = 16;
  const rise = DIMENSIONS.floorHeight / n;
  const alongY = r.d >= r.w;
  const run = (alongY ? r.d : r.w) / n;
  return Array.from({ length: n }, (_, i) => {
    const y0 = base, y1 = base + rise * (i + 1);
    return alongY
      ? box(`${level}:${r.id}:step${i}`, 'step', level, r.x, r.y + i * run, r.w, run, y0, y1, '#c9c2dc', r.id)
      : box(`${level}:${r.id}:step${i}`, 'step', level, r.x + i * run, r.y, run, r.d, y0, y1, '#c9c2dc', r.id);
  });
}

/** Furniture and fixtures as simple blocks (FR-EDT-36); service points as thin discs on the floor. */
function itemBoxes(f: Floor, base: number): Box[] {
  return (f.items ?? []).map(i => {
    const t = itemType(i.kind), size = footprint(i.kind, i.rotation);
    const h = t?.h ? t.h : 0.06;
    return box(`${f.level}:${i.id}:item`, 'item', f.level, i.x - size.w / 2, i.y - size.d / 2, size.w, size.d, base, base + h, t?.color ?? '#bbbbbb');
  });
}

export function buildModel(layout: Layout, opts: { roof?: boolean; items?: boolean } = {}): Model3D {
  const D = DIMENSIONS;
  const roof = opts.roof ?? true;
  const floors = [...layout.floors].sort((a, b) => a.level - b.level);
  const boxes: Box[] = [];
  // Chosen finishes (FR-EDT-34) replace the neutral defaults.
  const finish = layout.finishes ?? {};
  const wallColor = { exterior: material(finish.exteriorWall)?.color ?? WALL.exterior, interior: material(finish.interiorWall)?.color ?? WALL.interior };
  const roofColor = material(finish.roof)?.color ?? ROOF;
  for (const f of floors) {
    const base = f.level * D.floorHeight;
    for (const r of f.rooms) {
      boxes.push(box(`${f.level}:${r.id}:floor`, 'floor', f.level, r.x, r.y, r.w, r.d, base - D.slab, base, material(r.floorFinish)?.color ?? FLOOR_COLOR[r.type] ?? '#e6e6e6', r.id));
      // Steps only where a stair continues upwards; the top floor's stair is a landing.
      if (r.type === 'stair' && floors.some(g => g.level === f.level + 1)) boxes.push(...stairSteps(r, f.level, base));
    }
    boxes.push(...wallBoxes(f, base, wallColor));
    if (opts.items ?? true) boxes.push(...itemBoxes(f, base));
    if (roof) {
      const above = floors.find(g => g.level === f.level + 1)?.rooms ?? [];
      const top = base + D.floorHeight;
      for (const r of f.rooms) {
        uncovered(r, above).forEach((p, i) => {
          boxes.push(box(`${f.level}:${r.id}:roof${i}`, 'roof', f.level, p.x, p.y, p.w, p.d, top - D.slab, top, roofColor));
        });
      }
    }
  }
  const levels = floors.length ? floors[floors.length - 1].level + 1 : 1;
  return {
    boxes,
    bounds: { min: [0, -D.slab, -layout.plot.depth], max: [layout.plot.width, levels * D.floorHeight, 0] },
    summary: floors.map(f => ({ level: f.level, rooms: f.rooms.map(r => ({ id: r.id, label: roomLabel(r), area: Math.round(r.w * r.d) })) })),
  };
}

// ------------------------------------------------------------------ sections

export type SectionMode = 'none' | 'horizontal' | 'across' | 'along' | 'line';
export interface Section {
  mode: SectionMode;
  /** 0..1 through the model; for 'line', across the plot's diagonal, 0.5 through its middle. */
  position: number;
  /** For 'line' (FR-EDT-08): the cut line's direction on the plan, degrees from the plot's width towards its depth, 0..180. */
  angle?: number;
}

/**
 * Clipping plane keeping the part where normal·p + constant >= 0 (three.js Plane convention):
 * - horizontal: everything below the cut height, a plan section (4 ft above a floor shows doors and windows);
 * - across: the part behind a cut through the depth, so a camera at the front looks into the cut rooms;
 * - along: the part left of a cut through the width, so a camera on the right looks into them.
 */
export function sectionPlane(s: Section, b: Model3D['bounds']): { normal: [number, number, number]; constant: number } | null {
  const p = Math.max(0, Math.min(1, s.position));
  switch (s.mode) {
    case 'none': return null;
    case 'horizontal': { const y = b.min[1] + p * (b.max[1] - b.min[1]); return { normal: [0, -1, 0], constant: y }; }
    case 'across': { const z = b.max[2] - p * (b.max[2] - b.min[2]); return { normal: [0, 0, -1], constant: z }; }
    case 'along': { const x = b.min[0] + p * (b.max[0] - b.min[0]); return { normal: [-1, 0, 0], constant: x }; }
    case 'line': {
      const c = lineCut(s, b);
      // Plan (x, y) is three.js (x, -z): the plan normal (nx, ny) becomes (nx, 0, -ny).
      return { normal: [c.n.x, 0, -c.n.y], constant: -(c.n.x * c.at.x + c.n.y * c.at.y) };
    }
  }
}

/**
 * A cut along any line on the plan. Keeps the part to the left of the line's direction; `at` is the point of the
 * line nearest the plot's middle, and `ends` the line clipped to the plot, for drawing it on a plan.
 */
export function lineCut(s: Section, b: Model3D['bounds']) {
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2];
  const a = THREE_DEG * (s.angle ?? 0);
  const dir = { x: Math.cos(a), y: Math.sin(a) }, n = { x: -Math.sin(a), y: Math.cos(a) };
  const half = Math.hypot(W, D) / 2, t = (Math.max(0, Math.min(1, s.position)) - 0.5) * 2 * half;
  const at = { x: W / 2 + n.x * t, y: D / 2 + n.y * t };
  // Clip at + dir * u to the plot rectangle [0, W] x [0, D].
  let lo = -Infinity, hi = Infinity;
  for (const [p, d, max] of [[at.x, dir.x, W], [at.y, dir.y, D]] as const) {
    if (Math.abs(d) < 1e-9) { if (p < 0 || p > max) { lo = 1; hi = 0; } continue; }
    const u1 = (0 - p) / d, u2 = (max - p) / d;
    lo = Math.max(lo, Math.min(u1, u2)); hi = Math.min(hi, Math.max(u1, u2));
  }
  const ends = lo <= hi ? [{ x: at.x + dir.x * lo, y: at.y + dir.y * lo }, { x: at.x + dir.x * hi, y: at.y + dir.y * hi }] as const : null;
  return { n, dir, at, ends };
}
const THREE_DEG = Math.PI / 180;

/** The 'line' section through two points picked on the plan. */
export function sectionThrough(p: { x: number; y: number }, q: { x: number; y: number }, b: Model3D['bounds']): Section {
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2];
  let angle = Math.atan2(q.y - p.y, q.x - p.x) / THREE_DEG;
  if (angle < 0) angle += 180;
  if (angle >= 180) angle -= 180;
  const a = angle * THREE_DEG, n = { x: -Math.sin(a), y: Math.cos(a) };
  const t = n.x * (p.x - W / 2) + n.y * (p.y - D / 2);
  return { mode: 'line', angle: Math.round(angle * 10) / 10, position: Math.max(0, Math.min(1, 0.5 + t / Math.hypot(W, D))) };
}

/** Where to stand to look straight at a cut, from the side that was removed (a section view, FR-EDT-08). */
export function cutView(s: Section, b: Model3D['bounds']): { position: [number, number, number]; target: [number, number, number] } | null {
  const plane = sectionPlane(s, b);
  if (!plane || s.mode === 'horizontal') return null;
  const [nx, , nz] = plane.normal;
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2], H = b.max[1] - b.min[1];
  // The point of the plane nearest the model's middle.
  const mid: [number, number, number] = [(b.min[0] + b.max[0]) / 2, H / 3, (b.min[2] + b.max[2]) / 2];
  const dist = nx * mid[0] + nz * mid[2] + plane.constant;
  const target: [number, number, number] = [mid[0] - nx * dist, mid[1], mid[2] - nz * dist];
  const far = Math.max(W, D, H) * 1.6;
  return { position: [target[0] - nx * far, target[1], target[2] - nz * far], target };
}

// ------------------------------------------------------------------ walk-through (FR-EDT-05)

export const EYE_HEIGHT = 5.5;
/** Feet per second and degrees per second, at a walking pace. */
export const WALK = { speed: 5, turn: 75 } as const;
/** x, z in three.js axes; yaw 0 looks towards the rear of the plot (-z), growing to the left. */
export interface Pose { level: number; x: number; z: number; yaw: number }
export interface WalkInput { forward: number; strafe: number; turn: number }

/** Start in the middle of the entrance room, facing into the house. */
export function startPose(layout: Layout, level = 0): Pose {
  const floor = layout.floors.find(f => f.level === level) ?? layout.floors[0];
  const room = floor?.rooms.find(r => r.id === layout.entranceRoomId) ?? floor?.rooms[0];
  if (!room) return { level, x: layout.plot.width / 2, z: -layout.plot.depth / 2, yaw: 0 };
  return { level: floor.level, x: room.x + room.w / 2, z: -(room.y + room.d / 2), yaw: 0 };
}

/** One step of walking: move along the view, sideways, and turn; never off the plot. Walls do not stop you. */
export function walkStep(p: Pose, input: WalkInput, dt: number, plot: { width: number; depth: number }): Pose {
  const yaw = p.yaw + input.turn * WALK.turn * dt * THREE_DEG;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw); // forward
  const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right
  const d = WALK.speed * dt;
  const x = p.x + (fx * input.forward + rx * input.strafe) * d;
  const z = p.z + (fz * input.forward + rz * input.strafe) * d;
  return { level: p.level, yaw, x: Math.max(0.5, Math.min(plot.width - 0.5, x)), z: Math.max(-plot.depth + 0.5, Math.min(-0.5, z)) };
}

/** The camera for a pose: at eye height on its floor, looking level. */
export function eye(p: Pose): { position: [number, number, number]; target: [number, number, number] } {
  const y = p.level * DIMENSIONS.floorHeight + EYE_HEIGHT;
  return { position: [p.x, y, p.z], target: [p.x - Math.sin(p.yaw), y, p.z - Math.cos(p.yaw)] };
}

/** Plan-section position for "cut through floor N at 4 ft", as 0..1 of the model height. */
export function planCut(level: number, b: Model3D['bounds'], heightFt = 4): number {
  return Math.max(0, Math.min(1, (level * DIMENSIONS.floorHeight + heightFt - b.min[1]) / (b.max[1] - b.min[1])));
}

/** The boxes to draw with some floors hidden (FR-EDT-04). A floor's walls, slab, stairs and roof all go with it. */
export function visibleBoxes(m: Model3D, hidden: ReadonlySet<number>): Box[] {
  return hidden.size ? m.boxes.filter(b => !hidden.has(b.level)) : m.boxes;
}
