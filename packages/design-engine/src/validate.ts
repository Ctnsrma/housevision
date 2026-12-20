import type { Layout, RuleSet, Violation, ValidationResult, Room } from './types';

const EPS = 1e-9;
const area = (r: Room) => r.w * r.d;

/** Buildable envelope: plot minus setbacks (front=south, rear=north, left=west, right=east). */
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

/** Reachability: rooms are nodes, doors are edges; BFS from the entrance room must reach every room on the floor. */
export function checkReachability(layout: Layout): Violation[] {
  const out: Violation[] = [];
  const ground = layout.floors.find(f => f.level === 0);
  if (!ground || !ground.rooms.some(r => r.id === layout.entranceRoomId))
    return [{ code: 'NO_ENTRANCE', severity: 'hard', message: 'Entrance room missing on ground floor', refs: [layout.entranceRoomId] }];
  for (const f of layout.floors) {
    const adj = new Map<string, string[]>(f.rooms.map(r => [r.id, []]));
    for (const o of f.openings) if (o.kind === 'door' && o.toRoom !== 'outside' && adj.has(o.fromRoom) && adj.has(o.toRoom)) {
      adj.get(o.fromRoom)!.push(o.toRoom); adj.get(o.toRoom)!.push(o.fromRoom);
    }
    const start = f.level === 0 ? layout.entranceRoomId : f.rooms.find(r => r.type === 'stair')?.id;
    if (!start) { if (f.rooms.length) out.push({ code: 'NO_STAIR', severity: 'hard', message: `Floor ${f.level} has no stair`, refs: [] }); continue; }
    const seen = new Set([start]); const q = [start];
    while (q.length) for (const n of adj.get(q.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
    for (const r of f.rooms) if (!seen.has(r.id))
      out.push({ code: 'UNREACHABLE', severity: 'hard', message: `Room ${r.id} is unreachable on floor ${f.level}`, refs: [r.id] });
  }
  return out;
}

/** Upper-floor rooms must sit within the footprint of the floor below (simple stacking rule). */
export function checkStacking(layout: Layout): Violation[] {
  const out: Violation[] = []; const floors = [...layout.floors].sort((a, b) => a.level - b.level);
  for (let i = 1; i < floors.length; i++) {
    const below = floors[i - 1].rooms;
    for (const r of floors[i].rooms) {
      const supported = below.some(b => r.x >= b.x - EPS && r.y >= b.y - EPS && r.x + r.w <= b.x + b.w + EPS && r.y + r.d <= b.y + b.d + EPS)
        || below.some(b => !(r.x >= b.x + b.w || b.x >= r.x + r.w || r.y >= b.y + b.d || b.y >= r.y + r.d));
      if (!supported) out.push({ code: 'STACKING', severity: 'hard', message: `Room ${r.id} has no support below`, refs: [r.id] });
    }
  }
  return out;
}

export function validate(layout: Layout, rules: RuleSet): ValidationResult {
  const violations = [
    ...checkEnvelope(layout, rules), ...checkOverlap(layout), ...checkFar(layout, rules),
    ...checkMinArea(layout, rules), ...checkReachability(layout), ...checkStacking(layout)];
  return { valid: !violations.some(v => v.severity === 'hard'), violations };
}
