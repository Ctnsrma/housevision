import type { CatalogItem, PriceCatalog, Range } from './types';

/**
 * PLACEHOLDER price catalog and takeoff factors for development and demos. The figures are rough illustrations, not
 * market rates and not engineering values. Replace them by publishing a new catalog revision (admin API) with sourced
 * prices and factors checked by a civil engineer. Money in paise.
 */
const r = (low: number, likely: number, high: number): Range => ({ low: low * 100, likely: likely * 100, high: high * 100 }); // rupees -> paise

const item = (id: string, name: string, unit: CatalogItem['unit'], price: Range, gstPct: number, wastagePct: number, extra: Partial<CatalogItem> = {}): CatalogItem =>
  ({ id, name, unit, price, gstPct, wastagePct, ...extra });

export const PLACEHOLDER_CATALOG: PriceCatalog = {
  version: 'IN@1', region: 'IN', priceDate: '2026-12-01', placeholder: true,
  source: 'PLACEHOLDER: illustrative figures for development, not market rates',
  items: [
    item('cement', 'Cement, OPC 53 (50 kg bag)', 'bag', r(380, 420, 460), 28, 2),
    item('sand', 'Sand', 'm3', r(1800, 2200, 2800), 5, 5),
    item('aggregate', 'Coarse aggregate, 20 mm', 'm3', r(1500, 1800, 2200), 5, 5),
    item('steel', 'Reinforcement steel, Fe 500', 'kg', r(60, 68, 76), 18, 3),
    item('bricks', 'Burnt clay bricks', 'nos', r(7, 9, 11), 12, 5),
    item('excavation', 'Excavation (work)', 'm3', r(250, 350, 450), 18, 0),
    item('door', 'Door with frame and fittings', 'nos', r(12000, 18000, 28000), 18, 0),
    item('window', 'Window, aluminium or uPVC with glass', 'm2', r(4000, 6000, 9000), 18, 0),
    item('electrical', 'Electrical wiring, points and fittings', 'sqft', r(90, 120, 160), 18, 0),
    item('plumbing', 'Plumbing and sanitary, per wet room', 'nos', r(40000, 60000, 90000), 18, 0),
    item('waterproofing', 'Waterproofing membrane', 'm2', r(400, 600, 900), 18, 5, { note: 'Below ground and in wet rooms' }),
    item('steel-fe500d', 'Reinforcement steel, Fe 500D (ductile)', 'kg', r(64, 72, 80), 18, 3, { note: 'More ductile; recommended in seismic zones IV and V' }),
    // Finishes: ids are design-engine material ids. Prices include laying or application.
    item('vitrified-tile', 'Vitrified tile', 'm2', r(900, 1200, 1600), 18, 7, { tier: 'standard', surfaces: ['floor'], durability: 4, thermal: 3, speed: 4 }),
    item('ceramic-tile', 'Ceramic tile, anti-skid', 'm2', r(600, 800, 1000), 18, 7, { tier: 'economy', surfaces: ['floor'], durability: 3, thermal: 3, speed: 4 }),
    item('marble', 'Marble', 'm2', r(1800, 2500, 3500), 18, 10, { tier: 'premium', surfaces: ['floor'], durability: 4, thermal: 4, speed: 2 }),
    item('granite', 'Granite', 'm2', r(1500, 2000, 2800), 18, 8, { tier: 'premium', surfaces: ['floor'], durability: 5, thermal: 3, speed: 2 }),
    item('kota-stone', 'Kota stone', 'm2', r(700, 900, 1200), 5, 8, { tier: 'economy', surfaces: ['floor'], durability: 4, thermal: 4, speed: 3 }),
    item('wood-laminate', 'Wooden laminate', 'm2', r(1100, 1500, 2000), 18, 7, { tier: 'standard', surfaces: ['floor'], durability: 2, thermal: 5, speed: 5 }),
    item('plaster-cream', 'Paint on plaster, cream', 'm2', r(150, 220, 300), 18, 5, { tier: 'economy', surfaces: ['exteriorWall', 'interiorWall'], durability: 3, thermal: 3, speed: 4 }),
    item('plaster-white', 'Paint on plaster, white', 'm2', r(150, 220, 300), 18, 5, { tier: 'economy', surfaces: ['exteriorWall', 'interiorWall'], durability: 3, thermal: 4, speed: 4 }),
    item('plaster-sage', 'Paint on plaster, sage', 'm2', r(170, 250, 330), 18, 5, { tier: 'standard', surfaces: ['exteriorWall', 'interiorWall'], durability: 3, thermal: 3, speed: 4 }),
    item('exposed-brick', 'Exposed brick, pointed and sealed', 'm2', r(250, 350, 450), 18, 5, { tier: 'standard', surfaces: ['exteriorWall', 'interiorWall'], durability: 4, thermal: 3, speed: 3 }),
    item('stone-cladding', 'Stone cladding', 'm2', r(2000, 2800, 3800), 18, 8, { tier: 'premium', surfaces: ['exteriorWall'], durability: 5, thermal: 4, speed: 2 }),
    item('clay-roof-tile', 'Clay roof tile over the slab', 'm2', r(900, 1200, 1600), 18, 8, { tier: 'premium', surfaces: ['roof'], durability: 4, thermal: 4, speed: 3 }),
    item('white-roof-tile', 'Heat-reflective white tile', 'm2', r(700, 900, 1200), 18, 7, { tier: 'standard', surfaces: ['roof'], durability: 4, thermal: 5, speed: 4 }),
    item('cement-roof', 'Cement finish with waterproofing', 'm2', r(300, 450, 600), 18, 5, { tier: 'economy', surfaces: ['roof'], durability: 3, thermal: 2, speed: 5 }),
  ],
  labour: { rcc_frame: r(350, 450, 550), load_bearing: r(300, 380, 480), steel_frame: r(400, 520, 650), prefab: r(250, 330, 420) },
  labourGstPct: 18,
  factors: {
    floorHeightM: 3.05, slabM: 0.125, doorHeightM: 2.1, windowHeightM: 1.2,
    walls: {
      rcc_frame: { exterior: 0.23, interior: 0.115 }, load_bearing: { exterior: 0.23, interior: 0.23 },
      steel_frame: { exterior: 0.2, interior: 0.1 }, prefab: { exterior: 0.15, interior: 0.1 },
    },
    bricksPerM3: 500, mortarPerM3: 0.25, dryFactor: { concrete: 1.54, mortar: 1.27 }, bagM3: 0.0347,
    mixes: { concrete: { cement: 1, sand: 1.5, aggregate: 3 }, masonry: { cement: 1, sand: 6 }, plaster: { cement: 1, sand: 4 } },
    plasterM: { interior: 0.012, exterior: 0.02, ceiling: 0.01 },
    structure: {
      rcc_frame: { frameRatio: 0.6, rebarKgPerM3: 100, structuralSteelKgPerM2: 0 },
      load_bearing: { frameRatio: 0.15, rebarKgPerM3: 80, structuralSteelKgPerM2: 0 },
      steel_frame: { frameRatio: 0, rebarKgPerM3: 80, structuralSteelKgPerM2: 35 },
      prefab: { frameRatio: 0.3, rebarKgPerM3: 90, structuralSteelKgPerM2: 0 },
    },
    foundation: {
      isolated: { excavationM3PerM2: 0.9, concreteM3PerM2: 0.12, rebarKgPerM3: 60 },
      combined: { excavationM3PerM2: 1.0, concreteM3PerM2: 0.18, rebarKgPerM3: 55 },
      raft: { excavationM3PerM2: 0.8, concreteM3PerM2: 0.3, rebarKgPerM3: 90 },
      pile: { excavationM3PerM2: 0.5, concreteM3PerM2: 0.35, rebarKgPerM3: 70 },
    },
    seismicSteel: { II: 1, III: 1.05, IV: 1.1, V: 1.15 },
    labourShare: { foundation: 0.1, structure: 0.3, masonry: 0.15, plastering: 0.12, flooring: 0.1, finishing: 0.1, doors_windows: 0.05, electrical_plumbing: 0.08 },
    uncertainty: { foundation: 0.15, structure: 0.1, masonry: 0.08, plastering: 0.08, flooring: 0.05, finishing: 0.08, doors_windows: 0.05, electrical_plumbing: 0.1 },
    assumedSoilUncertainty: 0.1,
    interiorsFactor: 1.25,
    wetRooms: ['bathroom', 'kitchen', 'utility'],
    defaultFinish: { floor: 'vitrified-tile', interiorWall: 'plaster-white', exteriorWall: 'plaster-cream', roof: 'cement-roof' },
  },
};
