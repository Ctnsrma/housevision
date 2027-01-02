/**
 * The house on the landing page is a real HouseVision design: this script asks the engine for one and saves it.
 *   npx tsx apps/web/scripts/hero-layout.ts     # writes apps/web/src/pages/landing/hero-layout.json
 * 3BHK with parking and a puja room, two floors on a 30 x 50 ft plot, the placeholder rule set IN-PB@1. The
 * layout is validated again before it is written; an invalid one would stop the script.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { designChecks, generate, validate, GENERATOR_VERSION, type GenerationRequest } from '@housevision/design-engine';

const req: GenerationRequest = {
  seed: 20270102,
  requirement: {
    plot: { width: 30, depth: 50 }, builtUpArea: 1800, floors: 2, budgetPaise: 100_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
    rooms: { bedrooms: 3, bathrooms: 3, kitchens: 1, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [] },
  },
  rules: {
    setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
    minRoomArea: { bedroom: 100, guest: 100, living: 120, dining: 80, living_dining: 160, kitchen: 50, bathroom: 30, puja: 16, study: 64, store: 25, balcony: 30, utility: 25, stair: 40 },
    circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 },
  },
  site: { northDeg: 0, roadSides: ['front'] },
  preferences: { priorities: ['space', 'light', 'budget', 'vastu'], vastu: true },
};

const out = generate(req);
const best = out.candidates.find(c => c.bestMatch) ?? out.candidates[0];
if (!best) throw new Error(out.explanation?.message ?? 'no design');
const { rules, options } = designChecks(req);
const check = validate(best.layout, rules, options);
if (!check.valid) throw new Error(`the engine returned an invalid layout: ${JSON.stringify(check.violations.slice(0, 3))}`);
const file = fileURLToPath(new URL('../src/pages/landing/hero-layout.json', import.meta.url));
writeFileSync(file, JSON.stringify({ generatorVersion: GENERATOR_VERSION, seed: req.seed, layout: best.layout }) + '\n');
console.log(`wrote ${file}: ${best.layout.floors?.length ?? '?'} floors, scores ${JSON.stringify(best.scores)}`);
