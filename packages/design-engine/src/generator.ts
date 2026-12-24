import type { Floor, Layout, Opening, Room, Side, Violation } from './types';
import { area, sideLength, walls } from './geometry';
import { envelope, validate, checkPrivacy, HABITABLE_TYPES, type ValidateOptions } from './validate';
import { metrics, type Metrics } from './metrics';
import { vastu, type VastuResult } from './vastu';
import { checkRequirement, type RequirementInput, type RequirementRules } from './requirements';
import { nsga2, createRng, type Evaluation, type Individual } from './nsga2';

/**
 * Design generation (FR-GEN). NSGA-II searches over genes that a deterministic decoder turns into layouts.
 * The decoder builds a corridor running back from the road with one or two bands of rooms beside it, so most hard
 * constraints hold by construction (every room touches the corridor and an outside wall, the stair is in the same
 * place on every floor). validate() still has the last word: only layouts it passes are ever presented (FR-GEN-34).
 * Bump GENERATOR_VERSION whenever the same seed would give a different result (FR-GEN-32).
 */
export const GENERATOR_VERSION = '1.0.0';

export type Priority = 'budget' | 'space' | 'light' | 'vastu';
export const PRIORITIES: readonly Priority[] = ['budget', 'space', 'light', 'vastu'];

export interface GeneratorSettings {
  populationSize: number;
  /** Total generations, shared between the islands. */
  generations: number;
  /** Independent NSGA-II runs (seeds derived from the request seed): feasible regions are rare and runs converge. */
  islands: number;
  minCandidates: number;
  maxCandidates: number;
  /** Minimum layout distance between presented designs, 0..1 (FR-GEN-21). */
  minDistance: number;
  corridorWidth: number;
  minBandDepth: number;
  maxBandDepth: number;
  /** Stair footprint along the band, ft; across it takes the band depth. */
  stairLength: number;
  grid: number;
}
export const DEFAULT_SETTINGS: GeneratorSettings = {
  populationSize: 48, generations: 60, islands: 3, minCandidates: 3, maxCandidates: 5, minDistance: 0.12,
  corridorWidth: 3.5, minBandDepth: 7.5, maxBandDepth: 16, stairLength: 11, grid: 0.5,
};

export interface GenerationRequest {
  /** Feet; see site-svc toEngineInput. */
  requirement: RequirementInput;
  rules: RequirementRules;
  site: { northDeg: number; roadSides: Side[] };
  preferences: { priorities: Priority[]; vastu: boolean };
  seed: number;
  settings?: Partial<GeneratorSettings>;
}

export interface Scores { budget: number; space: number; light: number; vastu?: number; composite: number }
export type Focus = 'best-match' | `${Priority}-focused` | 'alternative';
export interface Candidate {
  id: string;
  layout: Layout;
  scores: Scores;
  focus: Focus;
  bestMatch: boolean;
  metrics: Metrics;
  vastu?: VastuResult;
  /** Soft issues only: every candidate passes all hard checks. */
  warnings: Violation[];
}
export interface FailureReason { code: string; count: number; explanation: string }
export interface GenerationResult {
  generatorVersion: string;
  seed: number;
  settings: GeneratorSettings;
  weights: Partial<Record<Priority, number>>;
  candidates: Candidate[];
  stats: { generations: number; evaluations: number; feasibleInFinalPopulation: number };
  cancelled: boolean;
  /** FR-GEN-33, 34: why there are no designs, or fewer than the minimum. */
  explanation?: { message: string; reasons: FailureReason[] };
}

// ---------------------------------------------------------------- room programme

/** Comfortable sizes, sq ft, used as targets (the rule minimum still applies). PLACEHOLDERS to tune with the team. */
export const TYPICAL_AREA: Record<string, number> = {
  bedroom: 130, guest: 120, living: 180, dining: 110, living_dining: 260, kitchen: 90, bathroom: 45, puja: 30,
  study: 90, store: 35, balcony: 45, utility: 35, lounge: 120, parking: 135,
};
/** Rooms entered through a narrow door. */
const SMALL_DOOR = new Set(['bathroom', 'store', 'utility', 'puja']);
const NO_WINDOW = new Set(['parking', 'balcony']);
const GROUND_ONLY = new Set(['living', 'living_dining', 'dining', 'parking']);

interface Slot { id: string; type: string; min: number; target: number; attachedTo?: string; fixedFloor?: number }

function programme(req: RequirementInput, rules: RequirementRules): Slot[] {
  const r = req.rooms, slots: Slot[] = [];
  const min = (type: string) => Math.max(rules.minRoomArea[type] ?? 0, r.minSizes[type] ?? 0);
  const add = (type: string, id: string, extra: Partial<Slot> = {}) => {
    const m = type === 'parking' ? r.parkingSlots * rules.parkingSlotArea : min(type);
    slots.push({ id, type, min: m, target: Math.max(m, type === 'parking' ? m : TYPICAL_AREA[type] ?? m), ...extra });
  };
  if (r.livingDining === 'combined') add('living_dining', 'living'); else { add('living', 'living'); add('dining', 'dining'); }
  for (let i = 1; i <= r.kitchens; i++) add('kitchen', `kitchen-${i}`, i === 1 ? { fixedFloor: 0 } : {});
  for (let i = 1; i <= r.bedrooms; i++) add('bedroom', `bedroom-${i}`);
  for (let i = 1; i <= r.bathrooms; i++) add('bathroom', `bathroom-${i}`, i <= r.attachedBathrooms && i <= r.bedrooms ? { attachedTo: `bedroom-${i}` } : {});
  const seen: Record<string, number> = {};
  for (const e of r.extras) add(e, `${e}-${(seen[e] = (seen[e] ?? 0) + 1)}`);
  if (r.parkingSlots > 0) add('parking', 'parking');
  for (const s of slots) if (GROUND_ONLY.has(s.type)) s.fixedFloor = 0;
  // FR-REQ-15: a placement pins the first instance of that type not pinned by another placement.
  const pinned = new Set<string>();
  for (const p of r.floorPlacements) {
    const s = slots.find(x => x.type === p.room && !pinned.has(x.id));
    if (s) { s.fixedFloor = p.floor; pinned.add(s.id); }
  }
  return slots;
}

/** Rules used to check generated layouts: user minimums and the parking area join the regional ones. */
export function generationRules(req: RequirementInput, rules: RequirementRules) {
  const minRoomArea = { ...rules.minRoomArea };
  for (const [k, v] of Object.entries(req.rooms.minSizes)) minRoomArea[k] = Math.max(minRoomArea[k] ?? 0, v);
  if (req.rooms.parkingSlots > 0) minRoomArea.parking = req.rooms.parkingSlots * rules.parkingSlotArea;
  return { ...rules, setbacks: req.setbackOverride ?? rules.setbacks, minRoomArea };
}

/**
 * The rules and options a design for this request is checked with: what the generator used, and what an edited
 * version of the design must still pass (design-svc re-checks with this, ADR-013).
 */
export function designChecks(req: Pick<GenerationRequest, 'requirement' | 'rules' | 'site'>): { rules: ReturnType<typeof generationRules>; options: ValidateOptions } {
  const R = req.requirement;
  return {
    rules: generationRules(R, req.rules),
    options: { roadSides: req.site.roadSides, loadBearing: R.constructionType === 'load_bearing', floorPlacements: R.rooms.floorPlacements },
  };
}

// ---------------------------------------------------------------- decoder

const GLOBAL_GENES = 6;
const GENES_PER_SLOT = 5;
type LocalSide = 'roadEnd' | 'farEnd' | 'vLow' | 'vHigh';
const SIDE_MAP: Record<Side, Record<LocalSide, Side>> = {
  front: { roadEnd: 'front', farEnd: 'rear', vLow: 'left', vHigh: 'right' },
  rear: { roadEnd: 'rear', farEnd: 'front', vLow: 'left', vHigh: 'right' },
  left: { roadEnd: 'left', farEnd: 'right', vLow: 'front', vHigh: 'rear' },
  right: { roadEnd: 'right', farEnd: 'left', vLow: 'front', vHigh: 'rear' },
};

interface Band { v: number; depth: number; outer: LocalSide; inner: LocalSide }


const snapDown = (x: number, g: number) => Math.floor(x / g + 1e-9) * g;
const round2 = (x: number) => Math.round(x * 100) / 100;

export function genomeLength(req: RequirementInput, rules: RequirementRules) {
  return GLOBAL_GENES + programme(req, rules).length * GENES_PER_SLOT;
}

/** Deterministic genes -> layout. Always returns a layout; validate() decides whether it is acceptable. */
export function decode(genes: number[], req: GenerationRequest, s: GeneratorSettings = { ...DEFAULT_SETTINGS, ...req.settings }): Layout {
  const R = req.requirement, floors = R.floors;
  const rules = generationRules(R, req.rules);
  const slots = programme(R, req.rules);
  const gene = (slot: number, k: number) => genes[GLOBAL_GENES + slot * GENES_PER_SLOT + k] ?? 0.5;
  const plot = { width: R.plot.width, depth: R.plot.depth, northDeg: req.site.northDeg };
  const e = envelope({ schemaVersion: 1, plot, floors: [], entranceRoomId: '' }, rules);

  // Orientation: the corridor runs back from a road side (corner plots choose one).
  const roads = [...new Set(req.site.roadSides)].sort();
  const road = roads.length ? roads[Math.min(roads.length - 1, Math.floor(genes[0] * roads.length))] : 'front';
  const alongY = road === 'front' || road === 'rear';
  const envAlong = alongY ? e.y1 - e.y0 : e.x1 - e.x0, envCross = alongY ? e.x1 - e.x0 : e.y1 - e.y0;
  const perFloor = R.builtUpArea / floors, c = s.corridorWidth, g = s.grid;

  // Footprint: cross dimension from genes within what the bands allow; along = area / cross.
  const double = envCross >= 2 * s.minBandDepth + c;
  const crossMin = Math.max(double ? 2 * s.minBandDepth + c : Math.min(envCross, s.minBandDepth + c), perFloor / Math.max(envAlong, 1e-9));
  const crossMax = Math.min(envCross, Math.max(crossMin, double ? 2 * s.maxBandDepth + c : s.maxBandDepth + c));
  const cross = Math.max(Math.min(envCross, crossMin), snapDown(Math.min(crossMin, crossMax) + genes[1] * Math.max(0, crossMax - crossMin), g));
  const L = Math.min(snapDown(envAlong, g), snapDown(perFloor / cross, g)); // equal floors (load-bearing)
  const v0 = snapDown((envCross - cross) * genes[2], g);
  // Single band: a side corridor, or (gene) a chain of rooms opening into each other, which wastes no area on narrow plots.
  const chain = !double && genes[3] >= 0.5;
  const bandA = double ? snapDown(s.minBandDepth + genes[3] * (cross - c - 2 * s.minBandDepth), g) : chain ? cross : cross - c;
  const bands: Band[] = [{ v: 0, depth: bandA, outer: 'vLow', inner: 'vHigh' }];
  if (double) bands.push({ v: bandA + c, depth: cross - c - bandA, outer: 'vHigh', inner: 'vLow' });
  const corridorV = bandA;
  const stairBand = floors > 1 ? (double && genes[4] >= 0.5 ? 1 : 0) : -1;
  const livingBand = double && genes[5] >= 0.5 ? 1 : 0;

  // Floors: fixed rooms stay put, attached bathrooms follow their bedroom, others follow their gene.
  const floorOf = new Map<string, number>();
  slots.forEach((sl, i) => floorOf.set(sl.id, sl.fixedFloor ?? Math.min(floors - 1, Math.floor(gene(i, 0) * floors))));
  for (const sl of slots) if (sl.attachedTo && floorOf.has(sl.attachedTo)) floorOf.set(sl.id, floorOf.get(sl.attachedTo)!);
  const bandOf = new Map<string, number>();
  slots.forEach((sl, i) => bandOf.set(sl.id, double && gene(i, 1) >= 0.5 ? 1 : 0));
  for (const sl of slots) if (sl.attachedTo && bandOf.has(sl.attachedTo)) bandOf.set(sl.id, bandOf.get(sl.attachedTo)!);
  const living = slots.find(sl => sl.id === 'living'), parking = slots.find(sl => sl.type === 'parking');
  if (living) bandOf.set(living.id, livingBand);
  if (parking) bandOf.set(parking.id, double ? 1 - livingBand : 0);

  const point = (u: number, v: number) => {
    const vv = v0 + v;
    switch (road) {
      case 'front': return { x: e.x0 + vv, y: e.y0 + u };
      case 'rear': return { x: e.x0 + vv, y: e.y1 - u };
      case 'left': return { x: e.x0 + u, y: e.y0 + vv };
      default: return { x: e.x1 - u, y: e.y0 + vv };
    }
  };
  const sideOf = (ls: LocalSide) => SIDE_MAP[road][ls];
  /** Rectangles come from rounded corner points, so neighbours share their edges exactly. */
  const rect = (u: number, du: number, v: number, dv: number) => {
    const a = point(u, v), b = point(u + du, v + dv);
    const x0 = round2(Math.min(a.x, b.x)), x1 = round2(Math.max(a.x, b.x)), y0 = round2(Math.min(a.y, b.y)), y1 = round2(Math.max(a.y, b.y));
    return { x: x0, y: y0, w: round2(x1 - x0), d: round2(y1 - y0) };
  };

  const order = (sl: Slot) => gene(slots.indexOf(sl), 2);
  const previousCuts = new Map<number, number[]>(); // band -> cuts on the floor below (load-bearing)
  const out: Floor[] = [];
  let entranceRoomId = 'living';
  let enteredViaLiving = false;

  // Band lists per floor. Every band needs a room besides the stair: borrow one, or add a lounge (scored as unrequested).
  const floorLists: Slot[][][] = [];
  for (let f = 0; f < floors; f++) {
    const lists: Slot[][] = bands.map(() => []);
    for (const sl of slots.filter(x => floorOf.get(x.id) === f)) lists[bandOf.get(sl.id)!].push(sl);
    for (let b = 0; b < bands.length; b++) {
      if (lists[b].length) continue;
      const other = lists[1 - b];
      const movable = other?.filter(sl => sl.fixedFloor === undefined && !sl.attachedTo && !slots.some(x => x.attachedTo === sl.id));
      if (other && other.length >= 2 && movable?.length) {
        const m = movable.sort((a, z) => order(z) - order(a))[0];
        other.splice(other.indexOf(m), 1); lists[b].push(m);
      } else lists[b].push({ id: `lounge-${f}${b ? '-b' : ''}`, type: 'lounge', min: 0, target: TYPICAL_AREA.lounge });
    }
    floorLists.push(lists);
  }
  // Floor lengths: area follows what each floor's rooms need, total unchanged; upper floors may be shorter, leaving an
  // open terrace at the road end. Load-bearing keeps equal floors so walls stack (FR-GEN-13).
  const lengths: number[] = new Array(floors).fill(L);
  if (R.constructionType !== 'load_bearing' && floors > 1) {
    const demand = floorLists.map(ls => ls.flat().reduce((a, sl) => a + sl.target, 0) * 1.18 + s.stairLength * 9);
    const total = demand.reduce((a, d) => a + d, 0);
    const raw = demand.map(d => (R.builtUpArea * d) / total / cross);
    for (let f = 1; f < floors; f++) raw[f] = Math.min(raw[f], raw[f - 1]);
    const short = R.builtUpArea / cross - raw.reduce((a, x) => a + x, 0); // what the caps removed goes to the ground floor
    raw[0] = Math.min(envAlong, raw[0] + short);
    for (let f = 0; f < floors; f++) lengths[f] = Math.max(s.stairLength + 4, snapDown(Math.min(raw[f], f ? lengths[f - 1] : envAlong), g));
  }
  const L0 = lengths[0];

  for (let f = 0; f < floors; f++) {
    const rooms: Room[] = [], openings: Opening[] = [];
    const opening = (room: Room, kind: Opening['kind'], ls: LocalSide, width: number, center = 0.5, minWidth = 1.5) => {
      const side = sideOf(ls), len = sideLength(room, side);
      const w = Math.min(width, len - 0.25);
      if (w < minWidth) return;
      const offset = Math.max(0, Math.min(len - w, center * len - w / 2));
      openings.push({ id: `${kind === 'door' ? 'd' : 'w'}-${room.id}-${side}`, kind, room: room.id, side, offset: Math.floor(offset * 100) / 100, width: Math.floor(w * 100) / 100 });
    };

    const lists = floorLists[f];
    const Lf = lengths[f], u0 = L0 - Lf; // upper floors start behind a road-end terrace

    for (let b = 0; b < bands.length; b++) {
      const band = bands[b];
      const pinned = lists[b].filter(sl => f === 0 && (sl === parking || sl === living))
        .sort((a, z) => (a === parking ? -1 : 1) - (z === parking ? -1 : 1)); // single band: parking at the road end
      const rest = lists[b].filter(sl => !pinned.includes(sl) && !sl.attachedTo).sort((a, z) => order(a) - order(z) || (a.id < z.id ? -1 : 1));
      const seq: Slot[] = [...pinned];
      for (const sl of rest) {
        seq.push(sl);
        for (const bath of lists[b].filter(x => x.attachedTo === sl.id)) seq.push(bath);
      }
      for (const bath of lists[b].filter(x => x.attachedTo && !seq.includes(x))) seq.push(bath); // bedroom elsewhere: checks will say so
      const avail = Lf - (b === stairBand ? s.stairLength : 0);
      const weights = seq.map(sl => sl.target * (0.85 + 0.5 * (slots.includes(sl) ? gene(slots.indexOf(sl), 3) : 0.5)));
      const total = weights.reduce((a, w) => a + w, 0);
      // Repair: each room first gets its minimum length (on the grid), the genes share out the rest. Where the band
      // can hold every minimum, MIN_AREA holds by construction; otherwise fall back to plain proportions.
      // At least 4 ft along the band too: room for a 2.5 ft door and its frame.
      const minLen = seq.map(sl => Math.max(4, Math.ceil(sl.min / band.depth / g - 1e-9) * g));
      const spare = avail - minLen.reduce((x, y) => x + y, 0);
      let lens: number[];
      if (spare >= 0) {
        lens = minLen.map((m, i) => m + snapDown((spare * weights[i]) / total, g));
        const left = avail - lens.reduce((x, y) => x + y, 0);
        const biggest = weights.indexOf(Math.max(...weights));
        lens[biggest] += left; // rounding leftovers, still on the grid
      } else lens = weights.map(w => (avail * w) / total);
      let cuts: number[] = [];
      let acc = 0;
      for (let i = 0; i < seq.length - 1; i++) { acc += lens[i]; cuts.push(Math.round(acc * 1e6) / 1e6); }
      // FR-GEN-13: load-bearing upper floors reuse cross walls of the floor below (nearest, in order).
      if (R.constructionType === 'load_bearing' && f > 0) {
        const below = previousCuts.get(b) ?? [];
        if (below.length >= cuts.length) cuts = matchCuts(cuts, below, minLen, avail);
      }
      previousCuts.set(b, cuts);
      const bounds = [0, ...cuts, avail];
      seq.forEach((sl, i) => {
        const room: Room = { id: sl.id, type: sl.type, ...rect(u0 + bounds[i], bounds[i + 1] - bounds[i], band.v, band.depth) };
        if (sl.attachedTo) room.attachedTo = sl.attachedTo;
        rooms.push(room);
        const isEntrance = f === 0 && sl === living && i === 0;
        if (isEntrance) { opening(room, 'door', 'roadEnd', 3.5, 0.35, 3); enteredViaLiving = true; }
        if (sl === parking && i === 0) opening(room, 'door', 'roadEnd', 9, 0.5, 6);
        if (sl.attachedTo && i > 0 && seq[i - 1].id === sl.attachedTo) opening(room, 'door', 'roadEnd', 2.5, 0.5, 2.5);
        else if (chain && i > 0) opening(room, 'door', 'roadEnd', SMALL_DOOR.has(sl.type) ? 2.5 : 3, 0.5, 2.5);
        else if (!chain) opening(room, 'door', band.inner, SMALL_DOOR.has(sl.type) ? 2.5 : 3, 0.5, 2.5);
        if (chain && f === 0 && i === 0 && sl !== parking && !isEntrance) { opening(room, 'door', 'roadEnd', 3.5, 0.35, 3); entranceRoomId = room.id; enteredViaLiving = true; }
        if (chain && f === 0 && i === 0 && sl === parking) { entranceRoomId = room.id; enteredViaLiving = true; } // enter through the car porch
        if (!NO_WINDOW.has(sl.type)) {
          const frac = (sl.type === 'bathroom' || sl.type === 'store' || sl.type === 'utility' ? 0.2 : 0.3) + 0.35 * (slots.includes(sl) ? gene(slots.indexOf(sl), 4) : 0.5);
          const cap = sl.type === 'living' || sl.type === 'living_dining' ? 8 : 6; // ft; wider is a facade decision, not a default
          opening(room, 'window', band.outer, Math.min(cap, Math.max(2, frac * sideLength(room, sideOf(band.outer)))), 0.5, HABITABLE_TYPES.includes(sl.type) ? 2 : 1.5);
        }
      });
      if (b === stairBand) {
        const stair: Room = { id: `stair-${f}`, type: 'stair', ...rect(L0 - s.stairLength, s.stairLength, band.v, band.depth) };
        rooms.push(stair);
        opening(stair, 'door', chain ? 'roadEnd' : band.inner, 3, 0.5, 2.5);
        opening(stair, 'window', band.outer, 3, 0.5);
      }
    }
    if (!chain) {
      const corridor: Room = { id: `corridor-${f}`, type: 'corridor', ...rect(u0, Lf, corridorV, c) };
      rooms.push(corridor);
      opening(corridor, 'window', 'farEnd', 2, 0.5);
      if (f === 0 && !enteredViaLiving) {
      // Living is not at the road end (single band behind the parking): enter through the corridor.
        opening(corridor, 'door', 'roadEnd', 3, 0.5, 2.5);
        entranceRoomId = corridor.id;
      }
    }
    out.push({ level: f, rooms, openings });
  }
  return { schemaVersion: 1, plot, floors: out, entranceRoomId };
}

/**
 * Choose, in order, one available cut (a wall on the floor below) per desired cut, keeping every room at least its
 * minimum length and moving walls as little as possible. Small DP over (cut, position). Without a feasible choice the
 * plain nearest match is used and validate() reports the unsupported wall or the small room.
 */
function matchCuts(desired: number[], available: number[], minLen: number[], end: number): number[] {
  const P = [0, ...available, end], m = desired.length, n = P.length;
  const best: number[][] = Array.from({ length: m + 1 }, () => new Array(n).fill(Infinity));
  const from: number[][] = Array.from({ length: m + 1 }, () => new Array(n).fill(-1));
  best[0][0] = 0;
  for (let i = 1; i <= m; i++) for (let k = 1; k < n - 1; k++) for (let q = 0; q < k; q++) {
    if (best[i - 1][q] === Infinity || P[k] - P[q] < minLen[i - 1] - 1e-9) continue;
    const c = best[i - 1][q] + Math.abs(P[k] - desired[i - 1]);
    if (c < best[i][k]) { best[i][k] = c; from[i][k] = q; }
  }
  let k = -1;
  for (let j = 1; j < n - 1; j++) if (best[m][j] < Infinity && end - P[j] >= minLen[m] - 1e-9 && (k < 0 || best[m][j] < best[m][k])) k = j;
  if (m === 0 || k < 0) {
    // No feasible choice: nearest in order, ignoring minimums.
    const out: number[] = []; let lo = 0;
    for (const d of desired) {
      let bestJ = -1;
      for (let j = lo; j <= available.length - (desired.length - out.length); j++) if (bestJ < 0 || Math.abs(available[j] - d) < Math.abs(available[bestJ] - d)) bestJ = j;
      out.push(available[bestJ]); lo = bestJ + 1;
    }
    return m === 0 ? [] : out;
  }
  const out: number[] = [];
  for (let i = m; i > 0; i--) { out.unshift(P[k]); k = from[i][k]; }
  return out;
}

// ---------------------------------------------------------------- objectives


export function priorityWeights(priorities: readonly Priority[], vastuOn: boolean): Partial<Record<Priority, number>> {
  const RANK = [0.4, 0.3, 0.2, 0.1];
  const ordered = [...priorities, ...PRIORITIES.filter(p => !priorities.includes(p))];
  const w: Partial<Record<Priority, number>> = {};
  ordered.forEach((p, i) => { if (p !== 'vastu' || vastuOn) w[p] = RANK[i] ?? 0.1; });
  const total = Object.values(w).reduce((a, b) => a + b!, 0);
  for (const k of Object.keys(w) as Priority[]) w[k] = Math.round((w[k]! / total) * 1000) / 1000;
  return w;
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Scores 0..1 (FR-GEN-18). budget: from the priced cost against the budget when a cost hook is given (FR-EST-28),
 * otherwise wall length per sq ft (outside walls count 1.5x), a proxy for cost once the area is fixed; space: room proportions, sizes against comfortable targets, circulation and adjacency, less any
 * unrequested area; light: mean of summer and winter daylight; vastu: share of Vastu rules met.
 */
export function score(layout: Layout, weights: Partial<Record<Priority, number>>, opts: { parkingArea?: number; cost?: CostHook } = {}) {
  const m = metrics(layout);
  const wallLen = () => layout.floors.reduce((s, f) => s + walls(f).reduce((a, w) => a + Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * (w.kind === 'exterior' ? 1.5 : 1), 0), 0);
  // Wall length per sq ft runs ~0.27 (large, compact) to ~0.41 (small) for these layouts.
  const budget = opts.cost ? clamp(opts.cost(layout).score) : clamp((0.55 - wallLen() / Math.max(m.totalArea, 1)) / 0.35);
  const rooms = layout.floors.flatMap(f => f.rooms).filter(r => !['corridor', 'stair', 'parking'].includes(r.type));
  const roomArea = rooms.reduce((a, r) => a + area(r), 0) || 1;
  const aspect = rooms.reduce((a, r) => a + area(r) * clamp(Math.min(r.w, r.d) / Math.max(r.w, r.d) / 0.5), 0) / roomArea;
  // Size fit includes parking: an oversized car porch is wasted built-up area.
  const sized = [...rooms, ...layout.floors.flatMap(f => f.rooms).filter(r => r.type === 'parking')];
  const sizedArea = sized.reduce((a, r) => a + area(r), 0) || 1;
  const fit = sized.reduce((a, r) => {
    const t = r.type === 'parking' ? opts.parkingArea ?? TYPICAL_AREA.parking : TYPICAL_AREA[r.type] ?? area(r), q = area(r) / t;
    return a + area(r) * (q < 1 ? q : clamp(1 - (q - 1.5) / 1.5));
  }, 0) / sizedArea;
  const filler = rooms.filter(r => r.type === 'lounge').reduce((a, r) => a + area(r), 0) / Math.max(m.totalArea, 1);
  const privacy = Math.max(0.4, 1 - 0.2 * checkPrivacy(layout).length);
  const space = ((aspect + fit + m.circulation.score + m.adjacency.score) / 4) * (1 - filler) * privacy;
  const light = (m.daylight.summer + m.daylight.winter) / 2;
  const v = weights.vastu !== undefined ? vastu(layout) : undefined;
  const scores: Scores = { budget: r3(budget), space: r3(space), light: r3(light), ...(v ? { vastu: v.score } : {}), composite: 0 };
  scores.composite = r3((Object.keys(weights) as Priority[]).reduce((a, k) => a + weights[k]! * (scores[k] ?? 0), 0));
  return { scores, metrics: m, vastu: v };
}

// ---------------------------------------------------------------- run

const EXPLAIN: Record<string, string> = {
  MIN_AREA: 'Rooms cannot reach their minimum sizes in the floor area available; add a floor, add built-up area or request fewer rooms.',
  SETBACK: 'The house does not fit inside the setbacks.',
  NO_BUILDABLE_AREA: 'The setbacks leave no buildable area.',
  FAR: 'The built-up area exceeds the floor area ratio.',
  NO_EXTERIOR_WINDOW: 'Some rooms cannot reach an outside wall for a window.',
  UNREACHABLE: 'Some rooms cannot be reached through doors.',
  OPENING_BOUNDS: 'Some rooms are too narrow for their doors or windows.',
  ATTACHED_BATHROOM: 'Attached bathrooms cannot be placed next to their bedrooms.',
  PARKING_ACCESS: 'Parking cannot reach a road-facing side.',
  PARKING_FLOOR: 'Parking must be on the ground floor.',
  ENTRANCE_NOT_ON_ROAD: 'The entrance cannot be placed on a road-facing side.',
  WALL_NOT_SUPPORTED: 'Upper-floor walls cannot all stand on walls below (load-bearing construction); try fewer rooms upstairs.',
  PLACEMENT: 'A room required on a specific floor cannot be placed there.',
  STAIR_ALIGNMENT: 'The stair cannot be aligned across floors.',
  OVERLAP: 'Rooms overlap.',
  STACKING: 'Upper-floor rooms lack support below.',
};

/**
 * Prices a layout: the likely total in paise and a budget score 0..1. @housevision/estimation provides it (costScorer);
 * the engine takes it as a function so it does not depend on prices (FR-EST-28).
 */
export type CostHook = (layout: Layout) => { likelyPaise: number; score: number };

export interface GenerationHooks {
  /** FR-EST-28: score budget by priced cost. Without it, budget is scored by wall length. */
  cost?: CostHook;
  /** FR-GEN-03: called after every generation. */
  onProgress?: (p: { generation: number; generations: number; feasible: number }) => void;
  /** FR-GEN-04: return true to stop; the best designs found so far are still returned. */
  shouldCancel?: () => boolean;
}

export function generate(req: GenerationRequest, hooks: GenerationHooks = {}): GenerationResult {
  const settings: GeneratorSettings = { ...DEFAULT_SETTINGS, ...req.settings };
  const weights = priorityWeights(req.preferences.priorities, req.preferences.vastu);
  const base = { generatorVersion: GENERATOR_VERSION, seed: req.seed, settings, weights };
  const R = req.requirement;

  // Do not search when the requirement itself is infeasible (FR-REQ-21..23).
  const pre = checkRequirement(R, req.rules);
  if (!pre.valid) {
    const hard = pre.issues.filter(i => i.severity === 'hard');
    return { ...base, candidates: [], cancelled: false, stats: { generations: 0, evaluations: 0, feasibleInFinalPopulation: 0 },
      explanation: { message: 'The requirements cannot be met, so no design was generated.', reasons: hard.map(i => ({ code: i.code, count: 1, explanation: `${i.message}. ${i.suggestions[0] ?? ''}`.trim() })) } };
  }

  const { rules, options: vopts } = designChecks(req);
  const failures = new Map<string, number>();
  // Every feasible genome seen, with its scores: NSGA-II converges, so diverse picks come from the whole run.
  const archive = new Map<string, { genes: number[]; scores: Scores }>();
  const objectiveKeys = Object.keys(weights) as Priority[];
  const scoreOpts = { parkingArea: R.rooms.parkingSlots * req.rules.parkingSlotArea, cost: hooks.cost };

  const evaluate = (genes: number[]): Evaluation => {
    const layout = decode(genes, req, settings);
    const v = validate(layout, rules, vopts);
    const hard = v.violations.filter(x => x.severity === 'hard');
    let violation = hard.length;
    for (const h of hard) {
      failures.set(h.code, (failures.get(h.code) ?? 0) + 1);
      if (h.code === 'MIN_AREA') { // graded, so the search can climb towards the minimum
        const room = layout.floors.flatMap(f => f.rooms).find(r => r.id === h.refs[0]);
        const min = room ? rules.minRoomArea[room.type] ?? 0 : 0;
        if (room && min) violation += Math.max(0, min - area(room)) / min;
      }
    }
    const { scores } = score(layout, weights, scoreOpts);
    if (violation === 0) archive.set(genes.join(','), { genes, scores });
    return { objectives: objectiveKeys.map(k => 1 - (scores[k] ?? 0)), violation };
  };

  let cancelled = false;
  const perIsland = Math.max(1, Math.ceil(settings.generations / settings.islands));
  const finals: Individual[] = [];
  let generationsRun = 0, evaluations = 0;
  for (let island = 0; island < settings.islands && !cancelled; island++) {
    const run = nsga2({
      genes: genomeLength(R, req.rules), populationSize: settings.populationSize, generations: perIsland,
      // Derived seeds keep the whole run reproducible from one number (FR-GEN-31).
      rng: createRng((Math.imul(req.seed >>> 0, 0x9e3779b1) + island * 0x85ebca6b) >>> 0), evaluate,
      onGeneration: (generation, pop) => {
        hooks.onProgress?.({ generation: generationsRun + generation, generations: perIsland * settings.islands, feasible: pop.filter(p => p.violation === 0).length });
        if (hooks.shouldCancel?.()) { cancelled = true; return true; }
      },
    });
    generationsRun += run.generations; evaluations += run.evaluations;
    finals.push(...run.population);
  }

  // Rebuild designs lazily (decoding is deterministic); only what validate() passes can be presented (FR-GEN-34).
  const feasible = finals.filter(p => p.violation === 0);
  type Built = { layout: Layout; scores: Scores; metrics: Metrics; vastu?: VastuResult; warnings: Violation[] };
  const built = new Map<string, Built | null>();
  const build = (e: { genes: number[] }): Built | null => {
    const key = e.genes.join(',');
    if (!built.has(key)) {
      const layout = decode(e.genes, req, settings);
      const v = validate(layout, rules, vopts);
      built.set(key, v.valid ? { layout, ...score(layout, weights, scoreOpts), warnings: v.violations } : null);
    }
    return built.get(key)!;
  };
  const entries = [...archive.values()].sort((a, b) => b.scores.composite - a.scores.composite || (a.genes.join(',') < b.genes.join(',') ? -1 : 1));
  const chosen = select(entries, build, objectiveKeys, settings);
  const candidates: Candidate[] = chosen.map((c, i) => ({
    id: `c${i + 1}`, layout: c.item.layout, scores: c.item.scores, focus: c.focus, bestMatch: i === 0,
    metrics: c.item.metrics, ...(c.item.vastu ? { vastu: c.item.vastu } : {}), warnings: c.item.warnings,
  }));

  const reasons = [...failures.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3)
    .map(([code, count]) => ({ code, count, explanation: EXPLAIN[code] ?? code }));
  const explanation = candidates.length === 0
    ? { message: 'No valid design was found for these requirements. The constraints below failed most often.', reasons }
    : candidates.length < settings.minCandidates
      ? { message: `Only ${candidates.length} sufficiently different valid design(s) were found; designs are never padded with invalid ones.`, reasons }
      : undefined;
  return {
    ...base, candidates, cancelled,
    stats: { generations: generationsRun, evaluations, feasibleInFinalPopulation: feasible.length },
    ...(explanation ? { explanation } : {}),
  };
}

// ---------------------------------------------------------------- diversity (FR-GEN-20..23)

/** Mean distance between the same rooms in two layouts (centroids normalised by plot size; another floor counts 1). */
export function layoutDistance(a: Layout, b: Layout): number {
  const pos = (l: Layout) => new Map(l.floors.flatMap(f => f.rooms.filter(r => r.type !== 'corridor').map(r =>
    [r.id.replace(/^(stair|lounge)-.*/, '$1'), [(r.x + r.w / 2) / l.plot.width, (r.y + r.d / 2) / l.plot.depth, f.level] as const])));
  const pa = pos(a), pb = pos(b);
  let sum = 0, n = 0;
  for (const [id, p] of pa) {
    const q = pb.get(id);
    if (!q) { sum += 1; n++; continue; }
    sum += p[2] !== q[2] ? 1 : Math.min(1, Math.hypot(p[0] - q[0], p[1] - q[1]));
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * FR-GEN-20..23: the best overall match first, then the leader on each objective (priority order), then other good
 * designs, each at least minDistance from those already chosen. The distance relaxes in steps when fewer than
 * minCandidates qualify; an invalid design is never added to reach a count.
 */
function select<E extends { scores: Scores }, B extends { layout: Layout }>(entries: E[], build: (e: E) => B | null, keys: Priority[], s: GeneratorSettings) {
  const MAX_SCAN = 1500; // decodes per pick, to bound the time spent choosing
  const thresholds = [s.minDistance, s.minDistance / 2, s.minDistance / 4];
  for (const threshold of thresholds) {
    const chosen: { item: B; focus: Focus }[] = [];
    const pick = (ordered: E[]) => {
      for (const e of ordered.slice(0, MAX_SCAN)) {
        const b = build(e);
        if (b && chosen.every(c => layoutDistance(c.item.layout, b.layout) >= threshold)) return b;
      }
      return undefined;
    };
    const first = pick(entries);
    if (first) chosen.push({ item: first, focus: 'best-match' });
    for (const k of keys) {
      if (!first || chosen.length >= s.maxCandidates) break;
      const b = pick([...entries].sort((a, z) => (z.scores[k] ?? 0) - (a.scores[k] ?? 0) || z.scores.composite - a.scores.composite));
      if (b) chosen.push({ item: b, focus: `${k}-focused` });
    }
    while (first && chosen.length < s.maxCandidates) {
      const b = pick(entries);
      if (!b) break;
      chosen.push({ item: b, focus: 'alternative' });
    }
    if (chosen.length >= s.minCandidates || threshold === thresholds[thresholds.length - 1]) return chosen;
  }
  return [];
}
