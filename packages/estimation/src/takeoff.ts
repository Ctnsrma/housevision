import { area, openingTarget, walls, type Layout } from '@housevision/design-engine';
import type { EstimateInputs, Factors, FinishSurface, Mix, QuantityLine, Stage, Unit } from './types';

/**
 * Quantity takeoff from the layout's geometry (FR-EST-01..05). Deterministic and explainable: every line carries the
 * arithmetic behind it. Walls come from the engine (shared walls counted once), so the takeoff sees what the plan shows.
 */
export const FT = 0.3048;
const M2_PER_SQFT = FT * FT;
const r2 = (n: number) => Math.round(n * 100) / 100;
// One formatter per precision: toLocaleString builds a new one on every call, which made the takeoff too slow to run
// on every candidate the generator scores (FR-EST-28).
const formats = new Map<number, Intl.NumberFormat>();
const f = (n: number, dp = 2) => {
  let fmt = formats.get(dp);
  if (!fmt) formats.set(dp, (fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: dp })));
  return fmt.format(Math.round(n * 10 ** dp) / 10 ** dp);
};

export interface Geometry {
  builtUpSqft: number;
  plinthM2: number;
  floorM2: number[];
  roofM2: number;
  exteriorWallM: number;
  interiorWallM: number;
  /** Door and window areas on exterior and interior walls, m2. */
  openings: { exterior: number; interior: number };
  doors: number;
  windowM2: number;
  wetRooms: number;
  /** m2 of floor by finish id (rooms without a choice use the default). */
  floorByFinish: Map<string, number>;
}

export function measure(layout: Layout, factors: Factors): Geometry {
  const floors = [...layout.floors].sort((a, b) => a.level - b.level);
  const floorM2 = floors.map(fl => fl.rooms.reduce((s, r) => s + area(r), 0) * M2_PER_SQFT);
  const g: Geometry = {
    builtUpSqft: floorM2.reduce((s, a) => s + a, 0) / M2_PER_SQFT, plinthM2: floorM2[0] ?? 0, floorM2,
    // What is not covered by the floor above is roof (FR-EST-01 roofing; terraces count as roof).
    roofM2: floorM2.reduce((s, a, i) => s + Math.max(0, a - (floorM2[i + 1] ?? 0)), 0),
    exteriorWallM: 0, interiorWallM: 0, openings: { exterior: 0, interior: 0 }, doors: 0, windowM2: 0, wetRooms: 0, floorByFinish: new Map(),
  };
  for (const fl of floors) {
    for (const w of walls(fl)) {
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * FT;
      if (w.kind === 'exterior') g.exteriorWallM += len; else g.interiorWallM += len;
    }
    for (const o of fl.openings) {
      const a = o.width * FT * (o.kind === 'door' ? factors.doorHeightM : factors.windowHeightM);
      if (openingTarget(fl, o) === 'outside') g.openings.exterior += a; else g.openings.interior += a;
      if (o.kind === 'door') g.doors++; else g.windowM2 += a;
    }
    for (const r of fl.rooms) {
      if (factors.wetRooms.includes(r.type)) g.wetRooms++;
      const id = r.floorFinish ?? factors.defaultFinish.floor;
      g.floorByFinish.set(id, (g.floorByFinish.get(id) ?? 0) + area(r) * M2_PER_SQFT);
    }
  }
  return g;
}

/** Cement, sand and aggregate for a wet volume of concrete or mortar. */
function mixLines(stage: Stage, wet: number, dryFactor: number, mix: Mix, bagM3: number, what: string): QuantityLine[] {
  const parts = mix.cement + mix.sand + (mix.aggregate ?? 0), dry = wet * dryFactor;
  const ratio = [mix.cement, mix.sand, mix.aggregate].filter(x => x !== undefined).join(':');
  const head = `${f(wet)} m³ ${what} (${ratio}) × ${dryFactor} dry = ${f(dry)} m³`;
  const out: QuantityLine[] = [
    { stage, item: 'cement', quantity: Math.ceil((dry * mix.cement) / parts / bagM3), unit: 'bag', basis: `${head}; × ${mix.cement}/${parts} cement ÷ ${bagM3} m³ a bag` },
    { stage, item: 'sand', quantity: r2((dry * mix.sand) / parts), unit: 'm3', basis: `${head}; × ${mix.sand}/${parts} sand` },
  ];
  if (mix.aggregate) out.push({ stage, item: 'aggregate', quantity: r2((dry * mix.aggregate) / parts), unit: 'm3', basis: `${head}; × ${mix.aggregate}/${parts} aggregate` });
  return out;
}

export function takeoff(layout: Layout, inputs: EstimateInputs, factors: Factors): QuantityLine[] {
  const g = measure(layout, factors), F = factors, ct = inputs.constructionType;
  const line = (stage: Stage, item: string, quantity: number, unit: Unit, basis: string): QuantityLine => ({ stage, item, quantity: unit === 'nos' || unit === 'bag' ? Math.ceil(quantity) : r2(quantity), unit, basis });
  const out: QuantityLine[] = [];
  const seismic = F.seismicSteel[inputs.seismicZone];
  const seismicText = seismic === 1 ? '' : ` × ${seismic} for seismic zone ${inputs.seismicZone}`;
  const builtM2 = g.builtUpSqft * M2_PER_SQFT;

  // Foundation (FR-EST-02): per m2 of plinth, by the foundation type site analysis suggested.
  const fd = F.foundation[inputs.foundation];
  const fConcrete = g.plinthM2 * fd.concreteM3PerM2;
  out.push(line('foundation', 'excavation', g.plinthM2 * fd.excavationM3PerM2, 'm3', `${f(g.plinthM2)} m² plinth × ${fd.excavationM3PerM2} m³/m² for ${inputs.foundation} footings`));
  out.push(...mixLines('foundation', fConcrete, F.dryFactor.concrete, F.mixes.concrete, F.bagM3, `concrete (${f(g.plinthM2)} m² plinth × ${fd.concreteM3PerM2})`));
  out.push(line('foundation', 'steel', fConcrete * fd.rebarKgPerM3 * seismic, 'kg', `${f(fConcrete)} m³ footing concrete × ${fd.rebarKgPerM3} kg/m³${seismicText}`));

  // Structure: a slab over every floor, plus beams, columns or bands as a share of it.
  const st = F.structure[ct];
  const slab = builtM2 * F.slabM, frame = slab * st.frameRatio, sConcrete = slab + frame;
  if (sConcrete > 0) {
    out.push(...mixLines('structure', sConcrete, F.dryFactor.concrete, F.mixes.concrete, F.bagM3,
      `concrete (slabs ${f(builtM2)} m² × ${F.slabM} m = ${f(slab)}, plus ${st.frameRatio * 100}% for beams and columns)`));
    out.push(line('structure', 'steel', sConcrete * st.rebarKgPerM3 * seismic, 'kg', `${f(sConcrete)} m³ concrete × ${st.rebarKgPerM3} kg/m³${seismicText}`));
  }
  if (st.structuralSteelKgPerM2 > 0)
    out.push(line('structure', 'steel', builtM2 * st.structuralSteelKgPerM2, 'kg', `${f(builtM2)} m² floor × ${st.structuralSteelKgPerM2} kg/m² structural steel`));

  // Masonry: wall area less doors and windows, times thickness.
  const h = F.floorHeightM - F.slabM, t = F.walls[ct];
  const extFace = Math.max(0, g.exteriorWallM * h - g.openings.exterior), intFace = Math.max(0, g.interiorWallM * h - g.openings.interior);
  const brickwork = extFace * t.exterior + intFace * t.interior;
  const wallText = `outside walls ${f(g.exteriorWallM)} m × ${f(h)} m less ${f(g.openings.exterior)} m² openings × ${t.exterior} m, inside walls ${f(g.interiorWallM)} m × ${f(h)} m less ${f(g.openings.interior)} m² × ${t.interior} m`;
  out.push(line('masonry', 'bricks', brickwork * F.bricksPerM3, 'nos', `${f(brickwork)} m³ brickwork (${wallText}) × ${F.bricksPerM3} bricks/m³`));
  out.push(...mixLines('masonry', brickwork * F.mortarPerM3, F.dryFactor.mortar, F.mixes.masonry, F.bagM3, `mortar (${f(brickwork)} m³ brickwork × ${F.mortarPerM3})`));

  // Plaster: both faces of inside walls, the inner face of outside walls, ceilings; the outer face separately.
  const inner = intFace * 2 + extFace, ceiling = builtM2;
  const plasterWet = inner * F.plasterM.interior + extFace * F.plasterM.exterior + ceiling * F.plasterM.ceiling;
  out.push(...mixLines('plastering', plasterWet, F.dryFactor.mortar, F.mixes.plaster, F.bagM3,
    `plaster (${f(inner)} m² inside × ${F.plasterM.interior * 1000} mm, ${f(extFace)} m² outside × ${F.plasterM.exterior * 1000} mm, ${f(ceiling)} m² ceilings × ${F.plasterM.ceiling * 1000} mm)`));

  // Flooring by the finish chosen per room.
  for (const [id, m2] of g.floorByFinish) out.push(line('flooring', id, m2, 'm2', `${f(m2)} m² of rooms with this floor`));

  // Finishing: paint or cladding on walls and ceilings, and the roof finish.
  const finish = (s: FinishSurface) => layout.finishes?.[s as Exclude<FinishSurface, 'floor'>] ?? F.defaultFinish[s];
  out.push(line('finishing', finish('interiorWall'), inner + ceiling, 'm2', `${f(inner)} m² inside walls + ${f(ceiling)} m² ceilings`));
  out.push(line('finishing', finish('exteriorWall'), extFace, 'm2', `${f(g.exteriorWallM)} m outside walls × ${f(h)} m less ${f(g.openings.exterior)} m² openings`));
  if (g.roofM2 > 0) out.push(line('finishing', finish('roof'), g.roofM2, 'm2', `${f(g.roofM2)} m² of roof not covered by a floor above`));

  if (g.doors) out.push(line('doors_windows', 'door', g.doors, 'nos', `${g.doors} doors on the plan`));
  if (g.windowM2) out.push(line('doors_windows', 'window', g.windowM2, 'm2', `window widths × ${F.windowHeightM} m high`));
  out.push(line('electrical_plumbing', 'electrical', g.builtUpSqft, 'sqft', `${f(g.builtUpSqft, 0)} sq ft built-up area`));
  if (g.wetRooms) out.push(line('electrical_plumbing', 'plumbing', g.wetRooms, 'nos', `${g.wetRooms} bathrooms, kitchens and utility rooms`));

  // FR-EST-07: labour by built-up area and construction type, shared out over the stages.
  for (const s of Object.keys(F.labourShare) as Stage[]) {
    const share = F.labourShare[s];
    if (share > 0) out.push(line(s, 'labour', g.builtUpSqft * share, 'sqft', `${f(g.builtUpSqft, 0)} sq ft × ${share * 100}% of the labour rate for this stage`));
  }
  return out;
}
