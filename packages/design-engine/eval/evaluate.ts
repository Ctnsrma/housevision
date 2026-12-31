/**
 * Generator evaluation (NFR-CORR-01, NFR-PERF-07, FR-GEN-20, 21, 31): many seeds over a set of typical requirements
 * with the production settings. Run: npm run eval -w @housevision/design-engine [-- seedsPerCase]
 * Splits the work over SHARDS processes, so times include some CPU contention.
 * Diversity (Table II of the paper): the mean pairwise layout distance of the presented designs, against two baselines
 * on the same run: five random valid layouts (random genomes, decoded and validated), and the same search with the
 * diversity threshold off (minDistance 0). Quality is reported beside it, as the mean composite score.
 * `--json <file>` also writes every run.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GENERATOR_VERSION, createRng, decode, designChecks, generate, generationRules, genomeLength, layoutDistance, priorityWeights, score, validate, type GenerationRequest, type Layout, type RequirementInput, type RequirementRules, type Side } from '../src/index.ts';

const SHARDS = 4;
// The placeholder rule set IN-PB@1 (services/site-svc/migrations).
const rules: RequirementRules = {
  setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
  minRoomArea: { bedroom: 100, guest: 100, living: 120, dining: 80, living_dining: 160, kitchen: 50, bathroom: 30, puja: 16, study: 64, store: 25, balcony: 30, utility: 25, stair: 40 },
  circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 },
};
type Rooms = RequirementInput['rooms'];
const make = (width: number, depth: number, builtUpArea: number, floors: number, rooms: Partial<Rooms>, o: { load?: boolean; roads?: Side[]; north?: number } = {}): Omit<GenerationRequest, 'seed'> => ({
  requirement: {
    plot: { width, depth }, builtUpArea, floors, budgetPaise: 100_00_000_00, budgetIncludesInteriors: false, constructionType: o.load ? 'load_bearing' : 'rcc_frame',
    rooms: { bedrooms: 2, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [], ...rooms },
  },
  rules, site: { northDeg: o.north ?? 0, roadSides: o.roads ?? ['front'] }, preferences: { priorities: ['space', 'light', 'budget', 'vastu'], vastu: true },
});
const CASES: [string, Omit<GenerationRequest, 'seed'>][] = [
  ['2BHK, 1 floor, 30x40', make(30, 40, 700, 1, {})],
  ['3BHK, 2 floors, 30x50', make(30, 50, 1600, 2, { bedrooms: 3 })],
  ['3BHK + parking + puja, 30x50', make(30, 50, 1800, 2, { bedrooms: 3, bathrooms: 3, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'] })],
  ['3BHK load-bearing, 30x50', make(30, 50, 1800, 2, { bedrooms: 3, bathrooms: 3, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'] }, { load: true })],
  ['3BHK corner plot, north 30 deg', make(30, 50, 1800, 2, { bedrooms: 3, bathrooms: 3, attachedBathrooms: 2, parkingSlots: 1 }, { roads: ['left', 'front'], north: 30 })],
  ['4BHK, 3 floors, 40x60', make(40, 60, 3600, 3, { bedrooms: 4, bathrooms: 4, attachedBathrooms: 3, livingDining: 'separate', parkingSlots: 2, extras: ['study', 'puja', 'store'] })],
  ['2BHK narrow plot, 18x60', make(18, 60, 1200, 2, { parkingSlots: 1 })],
];

/** A second opinion on the basics that shares no code with the engine's validator. */
function independent(l: Layout, r: Omit<GenerationRequest, 'seed'>): string[] {
  const bad: string[] = [], E = 1e-6, s = rules.setbacks, W = l.plot.width, D = l.plot.depth;
  let area = 0;
  for (const f of l.floors) {
    f.rooms.forEach((a, i) => {
      if (a.type !== 'parking') area += a.w * a.d;
      if (a.x < s.left - E || a.y < s.front - E || a.x + a.w > W - s.right + E || a.y + a.d > D - s.rear + E) bad.push(`setback ${a.id}`);
      if (a.w * a.d < (rules.minRoomArea[a.type] ?? 0) - E) bad.push(`small ${a.id}`);
      for (const b of f.rooms.slice(i + 1))
        if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > E && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > E) bad.push(`overlap ${a.id}/${b.id}`);
    });
  }
  if (area > rules.maxFar * W * D + E) bad.push('FAR');
  const count = (t: string) => l.floors.flatMap(f => f.rooms).filter(x => x.type === t).length;
  const want = r.requirement.rooms;
  if (l.floors.length !== r.requirement.floors || count('bedroom') !== want.bedrooms || count('bathroom') !== want.bathrooms || count('kitchen') !== want.kitchens) bad.push('programme');
  return bad;
}

interface Set5 { meanDist: number | null; composite: number }
interface Row { c: number; seed: number; ms: number; n: number; invalid: number; disputed: string[]; minDist: number | null; repeatable?: boolean; ours: Set5; random: Set5 & { tries: number }; noDiversity: Set5 }

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const pairwise = (ls: Layout[]) => ls.flatMap((a, k) => ls.slice(k + 1).map(b => layoutDistance(a, b)));
const set5 = (ls: Layout[], composites: number[]): Set5 => { const d = pairwise(ls); return { meanDist: d.length ? mean(d) : null, composite: mean(composites) }; };

/** The baseline: as many random valid layouts as the generator presented, from random genomes. */
function randomValid(req: GenerationRequest, n: number) {
  const { rules: vr, options } = designChecks(req), L = genomeLength(req.requirement, req.rules), rng = createRng(req.seed ^ 0x5bd1e995);
  const weights = priorityWeights(req.preferences.priorities, req.preferences.vastu);
  const parkingArea = req.requirement.rooms.parkingSlots * req.rules.parkingSlotArea;
  const found: Layout[] = [];
  let tries = 0;
  while (found.length < n && tries < 20_000) {
    tries++;
    const l = decode(Array.from({ length: L }, rng), req);
    if (validate(l, vr, options).valid) found.push(l);
  }
  return { ...set5(found, found.map(l => score(l, weights, { parkingArea }).scores.composite)), tries };
}

if (process.env.EVAL_SHARD !== undefined) {
  const shard = Number(process.env.EVAL_SHARD), seeds = Number(process.env.EVAL_SEEDS);
  generate({ ...CASES[0][1], seed: 1, settings: { generations: 6 } }); // warm up the JIT
  for (let i = shard; i < CASES.length * seeds; i += SHARDS) {
    const c = i % CASES.length, seed = 1000 + Math.floor(i / CASES.length), base = CASES[c][1], req = { ...base, seed };
    const t = performance.now(), out = generate(req), ms = performance.now() - t;
    const vr = generationRules(req.requirement, rules);
    const opts = { roadSides: base.site.roadSides, loadBearing: base.requirement.constructionType === 'load_bearing', floorPlacements: [] };
    const ls = out.candidates.map(x => x.layout), d = ls.flatMap((a, k) => ls.slice(k + 1).map(b => layoutDistance(a, b)));
    const off = generate({ ...req, settings: { minDistance: 0 } });
    const row: Row = {
      c, seed, ms, n: ls.length,
      ours: set5(ls, out.candidates.map(x => x.scores.composite)),
      random: randomValid(req, Math.max(ls.length, 2)),
      noDiversity: set5(off.candidates.map(x => x.layout), off.candidates.map(x => x.scores.composite)), invalid: ls.filter(l => !validate(l, vr, opts).valid).length,
      disputed: ls.flatMap(l => independent(l, base)), minDist: d.length ? Math.min(...d) : null,
      ...(seed === 1000 ? { repeatable: JSON.stringify(generate(req)) === JSON.stringify(out) } : {}),
    };
    process.stdout.write(JSON.stringify(row) + '\n');
  }
} else {
  const seeds = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 30);
  const jsonAt = process.argv.indexOf('--json');
  const shard = (i: number) => new Promise<Row[]>((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url)], { env: { ...process.env, EVAL_SHARD: String(i), EVAL_SEEDS: String(seeds) }, stdio: ['ignore', 'pipe', 'inherit'] });
    let s = '';
    p.stdout.on('data', b => { s += b; });
    p.on('exit', code => (code ? reject(new Error(`shard ${i} exited ${code}`)) : resolve(s.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)))));
  });
  const rows = (await Promise.all(Array.from({ length: SHARDS }, (_, i) => shard(i)))).flat();
  if (rows.length !== CASES.length * seeds) throw new Error(`expected ${CASES.length * seeds} runs, got ${rows.length}`);
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(p * xs.length) - 1)];
  const line = (name: string, r: Row[]) => {
    const dist = r.map(x => x.minDist).filter((x): x is number => x !== null);
    const cells = [name, r.length, r.reduce((s, x) => s + x.n, 0), r.reduce((s, x) => s + x.invalid, 0), r.reduce((s, x) => s + x.disputed.length, 0), r.filter(x => x.n < 3).length,
      dist.length ? Math.min(...dist).toFixed(3) : '-', (q(r.map(x => x.ms), .5) / 1000).toFixed(2), (q(r.map(x => x.ms), .95) / 1000).toFixed(2), (Math.max(...r.map(x => x.ms)) / 1000).toFixed(2)];
    console.log(`| ${cells.join(' | ')} |`);
  };
  console.log('| Case | Runs | Designs | Invalid (engine) | Problems (second check) | Runs with < 3 designs | Smallest distance | p50 s | p95 s | Max s |\n|---|---|---|---|---|---|---|---|---|---|');
  CASES.forEach(([name], c) => line(name, rows.filter(r => r.c === c)));
  line('**All**', rows);
  const rep = rows.filter(r => r.repeatable !== undefined);
  console.log(`\nSame seed repeated: ${rep.filter(r => r.repeatable).length}/${rep.length} identical.`);
  const disputed = [...new Set(rows.flatMap(r => r.disputed.map(d => `${CASES[r.c][0]}: ${d}`)))];
  if (disputed.length) console.log('Second check:', disputed.slice(0, 10));
  const f = (x: number) => x.toFixed(3);
  console.log('\n### Diversity: mean pairwise distance of the presented designs (higher is more varied), and mean quality\n');
  console.log('| Case | Ours: distance | Random valid: distance | No diversity step: distance | Ours: quality | Random valid: quality | No diversity step: quality | Runs where ours is more varied than random |\n|---|---|---|---|---|---|---|---|');
  const div = (name: string, r: Row[]) => {
    const m = (pick: (x: Row) => number | null) => mean(r.map(pick).filter((x): x is number => x !== null));
    const wins = r.filter(x => x.ours.meanDist !== null && x.random.meanDist !== null && x.ours.meanDist > x.random.meanDist).length;
    console.log(`| ${name} | ${f(m(x => x.ours.meanDist))} | ${f(m(x => x.random.meanDist))} | ${f(m(x => x.noDiversity.meanDist))} | ${f(m(x => x.ours.composite))} | ${f(m(x => x.random.composite))} | ${f(m(x => x.noDiversity.composite))} | ${wins}/${r.length} |`);
  };
  CASES.forEach(([name], c) => div(name, rows.filter(r => r.c === c)));
  div('**All**', rows);
  console.log(`\nRandom genomes tried per run to find the valid ones: median ${q(rows.map(r => r.random.tries), .5)}.`);
  if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ generatorVersion: GENERATOR_VERSION, cases: CASES.map(([n]) => n), rows }, null, 1));
  if (rows.some(r => r.invalid) || disputed.length || rep.some(r => !r.repeatable)) process.exitCode = 1;
}
