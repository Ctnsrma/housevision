/**
 * NSGA-II (Deb et al., 2002) with constraint-domination, over real genes in [0, 1].
 * Deterministic for a given seed (FR-GEN-31): one seeded PRNG, no Math.random, stable sorts.
 */

/** mulberry32: small, fast, good enough for search. Seeds are 32-bit unsigned integers. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type Rng = ReturnType<typeof createRng>;

export interface Evaluation {
  /** Minimised. */
  objectives: number[];
  /** 0 when feasible; otherwise larger is worse. */
  violation: number;
}
export interface Individual extends Evaluation { genes: number[]; rank: number; crowding: number }

export interface Nsga2Options {
  genes: number;
  populationSize: number;
  generations: number;
  evaluate: (genes: number[]) => Evaluation;
  rng: Rng;
  crossoverProbability?: number;
  /** Distribution indexes: larger keeps children closer to their parents. */
  etaCrossover?: number;
  etaMutation?: number;
  /** Called after each generation; return true to stop early (cancellation, FR-GEN-04). */
  onGeneration?: (generation: number, population: Individual[]) => boolean | void;
}

/** a constraint-dominates b: feasible beats infeasible, less violation beats more, else Pareto dominance. */
export function dominates(a: Evaluation, b: Evaluation): boolean {
  if (a.violation === 0 && b.violation > 0) return true;
  if (a.violation > 0) return b.violation > 0 && a.violation < b.violation;
  if (b.violation > 0) return true;
  let better = false;
  for (let i = 0; i < a.objectives.length; i++) {
    if (a.objectives[i] > b.objectives[i]) return false;
    if (a.objectives[i] < b.objectives[i]) better = true;
  }
  return better;
}

/** Fast non-dominated sort: sets rank on each individual and returns the fronts (indexes). */
export function nonDominatedSort(pop: Individual[]): number[][] {
  const n = pop.length;
  const dominated: number[][] = pop.map(() => []);
  const count = new Array<number>(n).fill(0);
  const fronts: number[][] = [[]];
  for (let p = 0; p < n; p++) {
    for (let q = p + 1; q < n; q++) {
      if (dominates(pop[p], pop[q])) { dominated[p].push(q); count[q]++; }
      else if (dominates(pop[q], pop[p])) { dominated[q].push(p); count[p]++; }
    }
  }
  for (let p = 0; p < n; p++) if (count[p] === 0) { pop[p].rank = 0; fronts[0].push(p); }
  for (let i = 0; fronts[i].length; i++) {
    const next: number[] = [];
    for (const p of fronts[i]) for (const q of dominated[p]) if (--count[q] === 0) { pop[q].rank = i + 1; next.push(q); }
    fronts.push(next);
  }
  fronts.pop();
  return fronts;
}

/** Crowding distance within one front; boundary points get Infinity. */
export function assignCrowding(pop: Individual[], front: number[]) {
  for (const i of front) pop[i].crowding = 0;
  if (!front.length) return;
  const m = pop[front[0]].objectives.length;
  for (let k = 0; k < m; k++) {
    const sorted = [...front].sort((a, b) => pop[a].objectives[k] - pop[b].objectives[k] || a - b);
    const lo = pop[sorted[0]].objectives[k], hi = pop[sorted[sorted.length - 1]].objectives[k];
    pop[sorted[0]].crowding = pop[sorted[sorted.length - 1]].crowding = Infinity;
    if (hi - lo <= 0) continue;
    for (let j = 1; j < sorted.length - 1; j++)
      pop[sorted[j]].crowding += (pop[sorted[j + 1]].objectives[k] - pop[sorted[j - 1]].objectives[k]) / (hi - lo);
  }
}

const better = (a: Individual, b: Individual) => a.rank < b.rank || (a.rank === b.rank && a.crowding > b.crowding);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Simulated binary crossover, per gene with probability 0.5. */
function sbx(p1: number[], p2: number[], eta: number, rng: Rng): [number[], number[]] {
  const c1 = [...p1], c2 = [...p2];
  for (let i = 0; i < p1.length; i++) {
    if (rng() > 0.5 || Math.abs(p1[i] - p2[i]) < 1e-12) continue;
    const u = rng();
    const beta = u <= 0.5 ? (2 * u) ** (1 / (eta + 1)) : (1 / (2 * (1 - u))) ** (1 / (eta + 1));
    c1[i] = clamp01(0.5 * ((1 + beta) * p1[i] + (1 - beta) * p2[i]));
    c2[i] = clamp01(0.5 * ((1 - beta) * p1[i] + (1 + beta) * p2[i]));
  }
  return [c1, c2];
}

/** Polynomial mutation, each gene with probability 1/n. */
function mutate(g: number[], eta: number, rng: Rng): number[] {
  const pm = 1 / g.length;
  return g.map(x => {
    if (rng() >= pm) return x;
    const u = rng();
    const delta = u < 0.5 ? (2 * u) ** (1 / (eta + 1)) - 1 : 1 - (2 * (1 - u)) ** (1 / (eta + 1));
    return clamp01(x + delta);
  });
}

export function nsga2(o: Nsga2Options): { population: Individual[]; generations: number; evaluations: number } {
  const { rng, populationSize: N } = o;
  const pc = o.crossoverProbability ?? 0.9, etaC = o.etaCrossover ?? 15, etaM = o.etaMutation ?? 20;
  let evaluations = 0;
  const make = (genes: number[]): Individual => { evaluations++; return { genes, ...o.evaluate(genes), rank: 0, crowding: 0 }; };
  const rankAndCrowd = (pop: Individual[]) => { for (const f of nonDominatedSort(pop)) assignCrowding(pop, f); };

  let pop = Array.from({ length: N }, () => make(Array.from({ length: o.genes }, () => rng())));
  rankAndCrowd(pop);
  const tournament = () => { const a = pop[Math.floor(rng() * N)], b = pop[Math.floor(rng() * N)]; return better(a, b) ? a : b; };

  let gen = 0;
  for (; gen < o.generations; gen++) {
    const children: Individual[] = [];
    while (children.length < N) {
      const p1 = tournament(), p2 = tournament();
      const [c1, c2] = rng() < pc ? sbx(p1.genes, p2.genes, etaC, rng) : [[...p1.genes], [...p2.genes]];
      children.push(make(mutate(c1, etaM, rng)));
      if (children.length < N) children.push(make(mutate(c2, etaM, rng)));
    }
    // Elitist survival: best fronts of parents + children, the last front cut by crowding distance.
    const all = [...pop, ...children];
    const fronts = nonDominatedSort(all);
    const next: Individual[] = [];
    for (const f of fronts) {
      assignCrowding(all, f);
      if (next.length + f.length <= N) { for (const i of f) next.push(all[i]); continue; }
      const rest = [...f].sort((a, b) => all[b].crowding - all[a].crowding || a - b);
      for (const i of rest.slice(0, N - next.length)) next.push(all[i]);
      break;
    }
    pop = next;
    rankAndCrowd(pop);
    if (o.onGeneration?.(gen + 1, pop)) { gen++; break; }
  }
  return { population: pop, generations: gen, evaluations };
}
