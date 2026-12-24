import { createEvent, type EventEnvelope } from '@housevision/contracts';
import type { GenerationRequest } from '@housevision/design-engine';
import { PLACEHOLDER_CATALOG, type CostModel } from '@housevision/estimation';
import { createLogger, type Publisher } from '@housevision/shared';
import type { JobData } from '../src/jobs.js';

/** A 2BHK on a 30 x 40 ft plot, feet; rules are the PLACEHOLDER IN@1 values. */
export const input = (): Omit<GenerationRequest, 'seed'> => ({
  requirement: {
    plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false,
    constructionType: 'rcc_frame',
    rooms: { bedrooms: 2, bathrooms: 1, kitchens: 1, attachedBathrooms: 0, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] },
  },
  rules: {
    setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
    minRoomArea: { bedroom: 100, living: 120, living_dining: 160, kitchen: 50, bathroom: 30, stair: 40 },
    circulationFactor: 1.2, parkingSlotArea: 135, minCostPerSqftPaise: { rcc_frame: 180000 }, interiorsFactor: 1.35,
  },
  site: { northDeg: 0, roadSides: ['front'] },
  preferences: { priorities: ['space', 'light', 'budget', 'vastu'], vastu: true },
  settings: { populationSize: 24, generations: 24, islands: 2 },
});

/** The cost model design-svc puts in a job (FR-EST-28): ₹14 lakh for 700 sq ft is close to the likely cost. */
export const costModel = (): CostModel & { catalogVersion: string } => ({
  catalogVersion: PLACEHOLDER_CATALOG.version, catalog: PLACEHOLDER_CATALOG, userPrices: {},
  inputs: { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: true },
  budget: { budgetPaise: 14_00_000_00, includesInteriors: false }, contingencyPct: 10,
});

export const job = (over: Partial<JobData> = {}): EventEnvelope<JobData> => createEvent({
  type: 'generation.requested', producer: 'design-svc', correlationId: crypto.randomUUID(), data: {
    designRequestId: crypto.randomUUID(), projectId: crypto.randomUUID(), reqVersionId: crypto.randomUUID(),
    ruleSetVersion: 'IN@1', priceSnapshotId: '00000000-0000-0000-0000-000000000000', seed: 7, input: input(), ...over,
  },
}) as EventEnvelope<JobData>;

export class RecordingPublisher implements Publisher {
  events: EventEnvelope[] = [];
  failNext = 0;
  async publish(evt: EventEnvelope) {
    if (this.failNext > 0) { this.failNext--; throw new Error('broker unavailable'); }
    this.events.push(evt);
  }
  of = (type: string) => this.events.filter(e => e.type === type);
}

export const logger = createLogger({ service: 'generation-worker', level: 'silent' });
