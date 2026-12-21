import type { Floor, Layout } from './types';
import { area, doorDepths, facingBearing, openingTarget, sharedWallLength } from './geometry';
import { HABITABLE_TYPES } from './validate';

/**
 * Design scores, 0..1 where 1 is best (FR-GEN-18, FR-EDT-41, FR-SITE-23). Deterministic and cheap enough to
 * recompute after every edit. Indicative only: daylight is a simplified score, not a lighting simulation.
 */
export interface AdjacencyPreference { a: string; b: string; want: 'adjacent' | 'apart'; weight: number; reason: string }

/** Default preferences. PLACEHOLDER weights, to be tuned with the architects in the team. */
export const DEFAULT_ADJACENCY: readonly AdjacencyPreference[] = [
  { a: 'kitchen', b: 'dining', want: 'adjacent', weight: 3, reason: 'serve food without crossing the house' },
  { a: 'kitchen', b: 'living_dining', want: 'adjacent', weight: 3, reason: 'serve food without crossing the house' },
  { a: 'dining', b: 'living', want: 'adjacent', weight: 2, reason: 'shared family space' },
  { a: 'bedroom', b: 'bathroom', want: 'adjacent', weight: 1, reason: 'a bathroom near every bedroom' },
  { a: 'kitchen', b: 'bathroom', want: 'apart', weight: 2, reason: 'hygiene' },
  { a: 'puja', b: 'bathroom', want: 'apart', weight: 3, reason: 'customary separation' },
];

export const CIRCULATION_TYPES: readonly string[] = ['corridor', 'passage', 'lobby', 'foyer', 'stair'];

export interface MetricOptions {
  adjacency?: readonly AdjacencyPreference[];
  /** Two rooms count as adjacent when they share at least this much wall, ft (room for a door). */
  minSharedWall?: number;
  /** Window height used to turn window width into area, ft. */
  windowHeight?: number;
  /** Window area / floor area that scores 1 in the best orientation (NBC asks at least about 1/10). */
  targetWindowRatio?: number;
}

export interface RoomDaylight { roomId: string; floor: number; windowArea: number; summer: number; winter: number }
export interface Metrics {
  totalArea: number;
  compactness: { score: number; perFloor: { level: number; filled: number; boundingBox: number; score: number }[] };
  circulation: { score: number; ratio: number; meanDepth: number; maxDepth: number };
  adjacency: { score: number; results: { a: string; b: string; roomId: string; want: 'adjacent' | 'apart'; weight: number; satisfied: boolean; reason: string }[] };
  daylight: { summer: number; winter: number; rooms: RoomDaylight[] };
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * How much useful daylight a window facing `bearing` gives, by season, for north India (~30°N).
 * Winter: the low sun is in the south, so south windows are best. Summer: north light is diffuse and glare-free,
 * while east and west get harsh low sun. Simplified on purpose (FR-SITE-23 rationale).
 */
export function orientationFactor(bearing: number) {
  const b = rad(bearing);
  return {
    winter: 0.3 + 0.7 * Math.max(0, -Math.cos(b)),
    summer: 0.6 + 0.4 * Math.max(0, Math.cos(b)) - 0.2 * Math.abs(Math.sin(b)),
  };
}

/** Filled area over the bounding box of each floor: 1 for a plain rectangle, lower for ragged footprints. */
function compactness(layout: Layout) {
  const perFloor = layout.floors.filter(f => f.rooms.length).map(f => {
    const xs = f.rooms.flatMap(r => [r.x, r.x + r.w]), ys = f.rooms.flatMap(r => [r.y, r.y + r.d]);
    const box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    const filled = f.rooms.reduce((s, r) => s + area(r), 0);
    return { level: f.level, filled: r3(filled), boundingBox: r3(box), score: r3(clamp(filled / box)) };
  });
  const total = perFloor.reduce((s, p) => s + p.filled, 0);
  return { score: r3(total ? perFloor.reduce((s, p) => s + p.score * p.filled, 0) / total : 0), perFloor };
}

/**
 * Less area spent on corridors and fewer doors to reach rooms is better.
 * ratioScore: 1 at no circulation area, 0 at 25% or more. depthScore: 1 when every room opens off the start room,
 * 0 at a mean depth of 5 doors. score = mean of the two.
 */
function circulation(layout: Layout, totalArea: number) {
  const circ = layout.floors.reduce((s, f) => s + f.rooms.filter(r => CIRCULATION_TYPES.includes(r.type)).reduce((a, r) => a + area(r), 0), 0);
  const depths = layout.floors.flatMap(f => [...doorDepths(layout, f).values()].filter(d => d > 0));
  const meanDepth = depths.length ? depths.reduce((a, b) => a + b, 0) / depths.length : 0;
  const ratio = totalArea ? circ / totalArea : 0;
  const score = (clamp(1 - ratio / 0.25) + (depths.length ? clamp(1 - (meanDepth - 1) / 4) : 0)) / 2;
  return { score: r3(score), ratio: r3(ratio), meanDepth: r3(meanDepth), maxDepth: depths.length ? Math.max(...depths) : 0 };
}

/** Each room of type a is checked against rooms of type b on its floor; weights add up. 1 when nothing applies. */
function adjacency(layout: Layout, prefs: readonly AdjacencyPreference[], minShared: number) {
  const results: Metrics['adjacency']['results'] = [];
  const typesPresent = new Set(layout.floors.flatMap(f => f.rooms.map(r => r.type)));
  for (const p of prefs) {
    if (!typesPresent.has(p.a) || !typesPresent.has(p.b)) continue;
    for (const f of layout.floors) for (const room of f.rooms.filter(r => r.type === p.a)) {
      const touches = f.rooms.some(o => o.type === p.b && o.id !== room.id && sharedWallLength(f, room, o) >= minShared - 1e-6);
      results.push({ a: p.a, b: p.b, roomId: room.id, want: p.want, weight: p.weight, reason: p.reason, satisfied: p.want === 'adjacent' ? touches : !touches });
    }
  }
  const total = results.reduce((s, r) => s + r.weight, 0);
  return { score: r3(total ? results.reduce((s, r) => s + (r.satisfied ? r.weight : 0), 0) / total : 1), results };
}

function roomDaylight(layout: Layout, f: Floor, opts: Required<Pick<MetricOptions, 'windowHeight' | 'targetWindowRatio'>>): RoomDaylight[] {
  return f.rooms.filter(r => HABITABLE_TYPES.includes(r.type)).map(r => {
    let windowArea = 0, summer = 0, winter = 0;
    for (const o of f.openings) {
      if (o.kind !== 'window' || o.room !== r.id || openingTarget(f, o) !== 'outside') continue;
      const a = o.width * opts.windowHeight;
      const k = orientationFactor(facingBearing(o.side, layout.plot.northDeg));
      windowArea += a; summer += a * k.summer; winter += a * k.winter;
    }
    const need = opts.targetWindowRatio * area(r);
    return { roomId: r.id, floor: f.level, windowArea: r3(windowArea), summer: r3(clamp(summer / need)), winter: r3(clamp(winter / need)) };
  });
}

export function metrics(layout: Layout, options: MetricOptions = {}): Metrics {
  const opts = { windowHeight: options.windowHeight ?? 4, targetWindowRatio: options.targetWindowRatio ?? 0.1 };
  const totalArea = layout.floors.reduce((s, f) => s + f.rooms.reduce((a, r) => a + area(r), 0), 0);
  const rooms = layout.floors.flatMap(f => roomDaylight(layout, f, opts));
  const areaOf = new Map(layout.floors.flatMap(f => f.rooms.map(r => [r.id, area(r)] as const)));
  const lit = rooms.reduce((s, r) => s + areaOf.get(r.roomId)!, 0);
  const weighted = (k: 'summer' | 'winter') => r3(lit ? rooms.reduce((s, r) => s + r[k] * areaOf.get(r.roomId)!, 0) / lit : 0);
  return {
    totalArea: r3(totalArea),
    compactness: compactness(layout),
    circulation: circulation(layout, totalArea),
    adjacency: adjacency(layout, options.adjacency ?? DEFAULT_ADJACENCY, options.minSharedWall ?? 3),
    daylight: { summer: weighted('summer'), winter: weighted('winter'), rooms },
  };
}
