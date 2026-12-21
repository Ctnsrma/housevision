import type { Floor, Layout, Room } from './types';
import { facingBearing, openingTarget } from './geometry';

/**
 * Vastu as a neutral user preference (FR-SITE-17..20): rules are data, scored as soft preferences, never as validity.
 * DEFAULT_VASTU_RULES are PLACEHOLDERS for the admin-managed rule set (FR-ADM) and should be reviewed by the team.
 */
export type Zone = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW' | 'C';
export interface VastuRule {
  id: string;
  /** Room types the rule applies to; or the main entrance door. */
  roomTypes?: string[];
  entrance?: true;
  prefer?: Zone[];
  avoid?: Zone[];
  meaning: string;
  suggestion: string;
}

export const DEFAULT_VASTU_RULES: readonly VastuRule[] = [
  { id: 'entrance-north-east', entrance: true, prefer: ['N', 'NE', 'E'], meaning: 'The main entrance should face north, north-east or east.', suggestion: 'Move the main entrance to a north- or east-facing wall.' },
  { id: 'kitchen-south-east', roomTypes: ['kitchen'], prefer: ['SE', 'NW'], meaning: 'The kitchen belongs in the south-east (fire), with the north-west as the alternative.', suggestion: 'Move the kitchen to the south-east corner.' },
  { id: 'bedroom-south-west', roomTypes: ['bedroom'], prefer: ['SW', 'S', 'W'], meaning: 'Bedrooms are best in the south-west, south or west.', suggestion: 'Move this bedroom towards the south-west.' },
  { id: 'puja-north-east', roomTypes: ['puja'], prefer: ['NE', 'N', 'E'], meaning: 'The prayer room belongs in the north-east.', suggestion: 'Move the prayer room to the north-east.' },
  { id: 'living-north-east', roomTypes: ['living', 'living_dining'], prefer: ['N', 'NE', 'E', 'NW'], meaning: 'Living areas are best towards the north or east.', suggestion: 'Move the living room towards the north or east.' },
  { id: 'bathroom-not-north-east', roomTypes: ['bathroom'], avoid: ['NE', 'C'], meaning: 'Toilets should not be in the north-east or the centre.', suggestion: 'Move this bathroom away from the north-east and the centre.' },
  { id: 'stair-south-west', roomTypes: ['stair'], prefer: ['S', 'SW', 'W'], meaning: 'Stairs are best in the south, south-west or west.', suggestion: 'Move the stair towards the south or west.' },
];

const ZONES: Zone[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const zoneOfBearing = (bearing: number): Zone => ZONES[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

/** Zone of a room relative to the centre of its floor's footprint; near the centre is 'C'. */
export function roomZone(floor: Floor, room: Room, northDeg: number): Zone {
  const xs = floor.rooms.flatMap(r => [r.x, r.x + r.w]), ys = floor.rooms.flatMap(r => [r.y, r.y + r.d]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const dx = room.x + room.w / 2 - cx, dy = room.y + room.d / 2 - cy;
  const half = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
  if (Math.hypot(dx, dy) < 0.15 * half) return 'C';
  // Angle clockwise from the plot's +y axis, then turned to compass bearings (see facingBearing).
  return zoneOfBearing((Math.atan2(dx, dy) * 180) / Math.PI - northDeg);
}

export interface VastuCheck { ruleId: string; roomId: string; zone: Zone; pass: boolean; meaning: string; suggestion?: string }
export interface VastuResult { score: number; checks: VastuCheck[] }

/** FR-SITE-17, 18, 19: score, every rule checked with its meaning, and a suggestion for each failure. */
export function vastu(layout: Layout, rules: readonly VastuRule[] = DEFAULT_VASTU_RULES): VastuResult {
  const checks: VastuCheck[] = [];
  const ok = (r: VastuRule, z: Zone) => (!r.prefer || r.prefer.includes(z)) && !(r.avoid ?? []).includes(z);
  const push = (r: VastuRule, roomId: string, zone: Zone) => {
    const pass = ok(r, zone);
    checks.push({ ruleId: r.id, roomId, zone, pass, meaning: r.meaning, ...(pass ? {} : { suggestion: r.suggestion }) });
  };
  for (const r of rules) {
    if (r.entrance) {
      const ground = layout.floors.find(f => f.level === 0);
      const door = ground?.openings.find(o => o.kind === 'door' && o.room === layout.entranceRoomId && openingTarget(ground, o) === 'outside');
      if (door) push(r, layout.entranceRoomId, zoneOfBearing(facingBearing(door.side, layout.plot.northDeg)));
      continue;
    }
    for (const f of layout.floors) for (const room of f.rooms) if (r.roomTypes?.includes(room.type)) push(r, room.id, roomZone(f, room, layout.plot.northDeg));
  }
  return { score: checks.length ? Math.round((checks.filter(c => c.pass).length / checks.length) * 1000) / 1000 : 1, checks };
}
