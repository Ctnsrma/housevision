import type { Layout, RuleSet, Side, Violation, ValidationResult } from './types';
import { EPS, area, doorDepths, openingTarget, sideLength, sharedWallLength, walls } from './geometry';

/** Context that only some callers know: the generator and design-svc pass what the requirement and site say. */
export interface ValidateOptions {
  /** Plot sides facing a road (FR-SITE-02). Enables the entrance and parking checks (FR-GEN-11, 17). */
  roadSides?: readonly Side[];
  /** Load-bearing construction: upper walls must stand on lower walls (FR-GEN-13). */
  loadBearing?: boolean;
  /** Rooms required on a floor (FR-REQ-15, FR-GEN-16). */
  floorPlacements?: readonly { room: string; floor: number }[];
}

/** Rooms people live in: each needs daylight and ventilation through an exterior window (FR-GEN-14, FR-SITE-24). */
export const HABITABLE_TYPES: readonly string[] = ['bedroom', 'guest', 'living', 'dining', 'living_dining', 'kitchen', 'study', 'lounge'];

/** Buildable envelope: plot minus setbacks (plot frame: front = y 0, rear = y depth, left = x 0, right = x width). */
export function envelope(layout: Layout, rules: RuleSet) {
  const { plot } = layout; const s = rules.setbacks;
  return { x0: s.left, y0: s.front, x1: plot.width - s.right, y1: plot.depth - s.rear };
}

export function checkEnvelope(layout: Layout, rules: RuleSet): Violation[] {
  const e = envelope(layout, rules); const out: Violation[] = [];
  if (e.x1 - e.x0 <= 0 || e.y1 - e.y0 <= 0)
    return [{ code: 'NO_BUILDABLE_AREA', severity: 'hard', message: 'Setbacks leave no buildable area', refs: [] }];
  for (const f of layout.floors) for (const r of f.rooms)
    if (r.x < e.x0 - EPS || r.y < e.y0 - EPS || r.x + r.w > e.x1 + EPS || r.y + r.d > e.y1 + EPS)
      out.push({ code: 'SETBACK', severity: 'hard', message: `Room ${r.id} is outside the buildable envelope`, refs: [r.id] });
  return out;
}

export function checkFar(layout: Layout, rules: RuleSet): Violation[] {
  const plotArea = layout.plot.width * layout.plot.depth;
  const built = layout.floors.reduce((s, f) => s + f.rooms.reduce((a, r) => a + area(r), 0), 0);
  const far = built / plotArea;
  return far > rules.maxFar + EPS
    ? [{ code: 'FAR', severity: 'hard', message: `FAR ${far.toFixed(2)} exceeds ${rules.maxFar}`, refs: [] }] : [];
}

export function checkOverlap(layout: Layout): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) for (let i = 0; i < f.rooms.length; i++) for (let j = i + 1; j < f.rooms.length; j++) {
    const a = f.rooms[i], b = f.rooms[j];
    if (a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.d - EPS && b.y < a.y + a.d - EPS)
      out.push({ code: 'OVERLAP', severity: 'hard', message: `Rooms ${a.id} and ${b.id} overlap`, refs: [a.id, b.id] });
  }
  return out;
}

export function checkMinArea(layout: Layout, rules: RuleSet): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) for (const r of f.rooms) {
    const min = rules.minRoomArea[r.type];
    if (min !== undefined && area(r) + EPS < min)
      out.push({ code: 'MIN_AREA', severity: 'hard', message: `Room ${r.id} (${r.type}) is below ${min} sq ft`, refs: [r.id] });
  }
  return out;
}

/** Reachability: rooms are nodes, doors (derived from wall geometry) are edges; BFS from the entrance or the stair. */
export function checkReachability(layout: Layout): Violation[] {
  const out: Violation[] = [];
  const ground = layout.floors.find(f => f.level === 0);
  if (!ground || !ground.rooms.some(r => r.id === layout.entranceRoomId))
    return [{ code: 'NO_ENTRANCE', severity: 'hard', message: 'Entrance room missing on ground floor', refs: [layout.entranceRoomId] }];
  const entrance = ground.rooms.find(r => r.id === layout.entranceRoomId)!;
  if (!ground.openings.some(o => o.kind === 'door' && o.room === entrance.id && openingTarget(ground, o) === 'outside'))
    out.push({ code: 'NO_ENTRANCE_DOOR', severity: 'hard', message: `Entrance room ${entrance.id} has no door to the outside`, refs: [entrance.id] });
  for (const f of layout.floors) {
    if (f.level !== 0 && f.rooms.length && !f.rooms.some(r => r.type === 'stair')) {
      out.push({ code: 'NO_STAIR', severity: 'hard', message: `Floor ${f.level} has no stair`, refs: [] });
      continue;
    }
    const seen = doorDepths(layout, f);
    for (const r of f.rooms) if (!seen.has(r.id))
      out.push({ code: 'UNREACHABLE', severity: 'hard', message: `Room ${r.id} is unreachable on floor ${f.level}`, refs: [r.id] });
  }
  return out;
}

/** Openings must sit on one wall piece, must not overlap each other, and windows should open to the outside. */
export function checkOpenings(layout: Layout): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) {
    for (const o of f.openings) {
      const room = f.rooms.find(r => r.id === o.room);
      if (!room) { out.push({ code: 'OPENING_ROOM', severity: 'hard', message: `Opening ${o.id} belongs to a room that is not on floor ${f.level}`, refs: [o.id] }); continue; }
      if (o.offset < -EPS || o.offset + o.width > sideLength(room, o.side) + EPS) {
        out.push({ code: 'OPENING_BOUNDS', severity: 'hard', message: `${o.kind === 'door' ? 'Door' : 'Window'} ${o.id} runs past the end of the ${o.side} wall of ${room.id}`, refs: [o.id, room.id] });
        continue;
      }
      const t = openingTarget(f, o);
      if (t === null) out.push({ code: 'OPENING_STRADDLES', severity: 'hard', message: `${o.kind === 'door' ? 'Door' : 'Window'} ${o.id} straddles a wall junction`, refs: [o.id, room.id] });
      else if (o.kind === 'window' && t !== 'outside')
        out.push({ code: 'WINDOW_INTERIOR', severity: 'soft', message: `Window ${o.id} opens into room ${t}, not to the outside`, refs: [o.id, room.id, t] });
    }
    // Two openings in the same wall of the same room must not overlap.
    for (let i = 0; i < f.openings.length; i++) for (let j = i + 1; j < f.openings.length; j++) {
      const a = f.openings[i], b = f.openings[j];
      if (a.room === b.room && a.side === b.side && a.offset < b.offset + b.width - EPS && b.offset < a.offset + a.width - EPS)
        out.push({ code: 'OPENING_OVERLAP', severity: 'hard', message: `Openings ${a.id} and ${b.id} overlap`, refs: [a.id, b.id] });
    }
  }
  return out;
}

/** FR-GEN-14, FR-SITE-24: every habitable room needs a window on an exterior wall. */
export function checkWindows(layout: Layout): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) for (const r of f.rooms) {
    if (!HABITABLE_TYPES.includes(r.type)) continue;
    if (!f.openings.some(o => o.kind === 'window' && o.room === r.id && openingTarget(f, o) === 'outside'))
      out.push({ code: 'NO_EXTERIOR_WINDOW', severity: 'hard', message: `Room ${r.id} (${r.type}) has no window on an exterior wall`, refs: [r.id] });
  }
  return out;
}

/** Upper-floor rooms must sit over rooms of the floor below (simple stacking rule). */
export function checkStacking(layout: Layout): Violation[] {
  const out: Violation[] = []; const floors = [...layout.floors].sort((a, b) => a.level - b.level);
  for (let i = 1; i < floors.length; i++) {
    const below = floors[i - 1].rooms;
    for (const r of floors[i].rooms) {
      const supported = below.some(b => !(r.x >= b.x + b.w - EPS || b.x >= r.x + r.w - EPS || r.y >= b.y + b.d - EPS || b.y >= r.y + r.d - EPS));
      if (!supported) out.push({ code: 'STACKING', severity: 'hard', message: `Room ${r.id} has no support below`, refs: [r.id] });
    }
  }
  return out;
}

/** Soft: bathrooms and bedrooms people must walk through (more than one door, not counting an attached pair). */
export function checkPrivacy(layout: Layout): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) for (const r of f.rooms) {
    if (r.type !== 'bathroom' && r.type !== 'bedroom') continue;
    const others = new Set<string>();
    for (const o of f.openings) {
      if (o.kind !== 'door') continue;
      const t = o.room === r.id ? openingTarget(f, o) : openingTarget(f, o) === r.id ? o.room : null;
      if (!t || t === 'outside') continue;
      const partner = f.rooms.find(x => x.id === t);
      if (partner && (partner.attachedTo === r.id || r.attachedTo === partner.id)) continue;
      others.add(t);
    }
    if (others.size > 1) out.push({ code: 'PASS_THROUGH', severity: 'soft', message: `${r.type === 'bathroom' ? 'Bathroom' : 'Bedroom'} ${r.id} is a passage between rooms`, refs: [r.id] });
  }
  return out;
}

/** FR-GEN-12: a stair sits in the same place on every floor it connects. */
export function checkStairs(layout: Layout): Violation[] {
  const out: Violation[] = [];
  const byLevel = new Map(layout.floors.map(f => [f.level, f]));
  for (const f of layout.floors) {
    if (f.level === 0) continue;
    const below = byLevel.get(f.level - 1);
    for (const s of f.rooms.filter(r => r.type === 'stair')) {
      const aligned = below?.rooms.some(b => b.type === 'stair' && Math.abs(b.x - s.x) < EPS && Math.abs(b.y - s.y) < EPS && Math.abs(b.w - s.w) < EPS && Math.abs(b.d - s.d) < EPS);
      if (!aligned) out.push({ code: 'STAIR_ALIGNMENT', severity: 'hard', message: `Stair ${s.id} on floor ${f.level} is not directly above a stair on floor ${f.level - 1}`, refs: [s.id] });
    }
  }
  return out;
}

/** FR-GEN-15: an attached bathroom shares a wall and a door with its bedroom. */
export function checkAttached(layout: Layout): Violation[] {
  const out: Violation[] = [];
  for (const f of layout.floors) for (const r of f.rooms) {
    if (!r.attachedTo) continue;
    const bed = f.rooms.find(b => b.id === r.attachedTo);
    const door = bed && f.openings.some(o => o.kind === 'door' && (
      (o.room === r.id && openingTarget(f, o) === bed.id) || (o.room === bed.id && openingTarget(f, o) === r.id)));
    if (!bed || sharedWallLength(f, r, bed) < 2.5 - EPS || !door)
      out.push({ code: 'ATTACHED_BATHROOM', severity: 'hard', message: `Attached bathroom ${r.id} must share a wall and a door with ${r.attachedTo}`, refs: [r.id, r.attachedTo] });
  }
  return out;
}

/** FR-GEN-11, 17: the main entrance and parking open onto a road-facing side. */
export function checkRoadAccess(layout: Layout, roadSides: readonly Side[]): Violation[] {
  const out: Violation[] = [];
  const ground = layout.floors.find(f => f.level === 0);
  const toRoad = (roomId: string) => !!ground?.openings.some(o =>
    o.kind === 'door' && o.room === roomId && roadSides.includes(o.side) && openingTarget(ground, o) === 'outside');
  if (ground?.rooms.some(r => r.id === layout.entranceRoomId) && !toRoad(layout.entranceRoomId))
    out.push({ code: 'ENTRANCE_NOT_ON_ROAD', severity: 'hard', message: `The main entrance must open onto a road-facing side (${roadSides.join(', ')})`, refs: [layout.entranceRoomId] });
  for (const f of layout.floors) for (const r of f.rooms) {
    if (r.type !== 'parking') continue;
    if (f.level !== 0) out.push({ code: 'PARKING_FLOOR', severity: 'hard', message: `Parking ${r.id} must be on the ground floor`, refs: [r.id] });
    else if (!toRoad(r.id)) out.push({ code: 'PARKING_ACCESS', severity: 'hard', message: `Parking ${r.id} needs an opening onto a road-facing side`, refs: [r.id] });
  }
  return out;
}

/** FR-GEN-16. */
export function checkPlacements(layout: Layout, placements: readonly { room: string; floor: number }[]): Violation[] {
  return placements.filter(p => !layout.floors.find(f => f.level === p.floor)?.rooms.some(r => r.type === p.room))
    .map(p => ({ code: 'PLACEMENT', severity: 'hard' as const, message: `A ${p.room} is required on floor ${p.floor}`, refs: [] }));
}

/** FR-GEN-13: in load-bearing construction every upper wall stands on a wall of the floor below. */
export function checkLoadBearing(layout: Layout): Violation[] {
  const out: Violation[] = [];
  const byLevel = new Map(layout.floors.map(f => [f.level, f]));
  const key = (w: { x1: number; y1: number; x2: number; y2: number }) => (Math.abs(w.x1 - w.x2) < EPS ? `v:${w.x1.toFixed(4)}` : `h:${w.y1.toFixed(4)}`);
  const span = (w: { x1: number; y1: number; x2: number; y2: number }) =>
    (Math.abs(w.x1 - w.x2) < EPS ? [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)] : [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)]);
  for (const f of layout.floors) {
    const below = byLevel.get(f.level - 1);
    if (f.level === 0 || !below) continue;
    const lines = new Map<string, number[][]>();
    for (const w of walls(below)) lines.set(key(w), [...(lines.get(key(w)) ?? []), span(w)]);
    for (const w of walls(f)) {
      const [a, b] = span(w);
      const covered = (lines.get(key(w)) ?? []).sort((p, q) => p[0] - q[0]).reduce((cur, [p, q]) => (p <= cur + EPS && q > cur ? q : cur), a);
      if (covered < b - EPS) out.push({ code: 'WALL_NOT_SUPPORTED', severity: 'hard', message: `A wall of ${w.rooms.join('/')} on floor ${f.level} has no wall below it`, refs: w.rooms });
    }
  }
  return out;
}

export function validate(layout: Layout, rules: RuleSet, opts: ValidateOptions = {}): ValidationResult {
  const violations = [
    ...checkEnvelope(layout, rules), ...checkOverlap(layout), ...checkFar(layout, rules),
    ...checkMinArea(layout, rules), ...checkOpenings(layout), ...checkReachability(layout),
    ...checkWindows(layout), ...checkStacking(layout), ...checkStairs(layout), ...checkAttached(layout), ...checkPrivacy(layout),
    ...(opts.roadSides ? checkRoadAccess(layout, opts.roadSides) : []),
    ...(opts.floorPlacements ? checkPlacements(layout, opts.floorPlacements) : []),
    ...(opts.loadBearing ? checkLoadBearing(layout) : [])];
  return { valid: !violations.some(v => v.severity === 'hard'), violations };
}
