import { z } from '@housevision/shared';
import { CONSTRUCTION_TYPES, ROOM_TYPES } from './requirements.js';
import { SOIL_TYPES } from './rules.js';

/** Every room type the requirement form can ask for needs a minimum area; parking uses parkingSlotArea. */
export const RULE_ROOM_TYPES = ROOM_TYPES.filter(t => t !== 'parking');

/** An object with exactly these keys, each a value of `v` (FR-ADM-12: nothing missing, nothing unknown). */
const keyed = <K extends string>(keys: readonly K[], v: z.ZodType<number>) =>
  z.object(Object.fromEntries(keys.map(k => [k, v])) as Record<K, z.ZodType<number>>).strict();

const ft = (max: number) => z.number().min(0).max(max);

/**
 * A new revision of a region's rules (FR-ADM-04, 12). Limits reject impossible values (negative setbacks, zero
 * areas); they are deliberately wide, because the right values are the region's to decide, not this service's.
 */
export const ruleSetInput = z.object({
  region: z.string().regex(/^[A-Za-z]{2}(-[A-Za-z0-9]{1,10}){0,3}$/, 'a region like IN or IN-PB').transform(s => s.toUpperCase()),
  source: z.string().trim().min(1).max(300),
  placeholder: z.boolean(),
  reason: z.string().trim().max(500).optional(),
  setbacks: z.object({ front: ft(100), rear: ft(100), left: ft(100), right: ft(100) }).strict(),
  maxFar: z.number().gt(0).max(10),
  minRoomArea: keyed(RULE_ROOM_TYPES, z.number().gt(0).max(2000)),
  circulationFactor: z.number().min(1).max(2),
  parkingSlotArea: z.number().min(50).max(500),
  minCostPerSqftPaise: keyed(CONSTRUCTION_TYPES, z.number().int().gt(0).max(10_000_000)),
  interiorsFactor: z.number().min(1).max(3),
  seismicZone: z.enum(['II', 'III', 'IV', 'V']),
  soilDefaults: z.object({
    soilType: z.enum(SOIL_TYPES),
    sbcKnPerM2ByType: keyed(SOIL_TYPES, z.number().gt(0).max(5000)),
    groundwaterDepthM: z.number().min(0).max(200),
  }).strict(),
}).strict();
export type RuleSetInput = z.infer<typeof ruleSetInput>;
