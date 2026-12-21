import type { RuleSet, Setbacks, Severity } from './types';

/**
 * Requirement feasibility (FR-REQ-21..26). Deterministic: the same input and rules always give the same answer.
 * All lengths are feet and areas square feet; callers convert from the user's unit first.
 */
export interface RequirementRules extends RuleSet {
  /** Multiplier on the sum of room minimums for walls and circulation (PLACEHOLDER value in seeded rule sets). */
  circulationFactor: number;
  /** Area one car parking slot needs, sq ft. */
  parkingSlotArea: number;
  /** Indicative minimum construction cost per sq ft, paise, by construction type (FR-REQ-24). */
  minCostPerSqftPaise: Record<string, number>;
  /** Multiplier applied to the minimum cost when the budget includes interiors and finishes (FR-REQ-08). */
  interiorsFactor: number;
}

export interface RequirementInput {
  plot: { width: number; depth: number };
  builtUpArea: number;
  floors: number;
  budgetPaise: number;
  budgetIncludesInteriors: boolean;
  constructionType: string;
  rooms: {
    bedrooms: number; bathrooms: number; kitchens: number; attachedBathrooms: number;
    livingDining: 'combined' | 'separate'; parkingSlots: number; extras: string[];
    /** User minimums per room type, sq ft (FR-REQ-14); only raise the rule minimum. */
    minSizes: Record<string, number>;
    /** Rooms required on a floor, level 0 = ground (FR-REQ-15). */
    floorPlacements: { room: string; floor: number }[];
  };
  /** Architect override of the regional setbacks (FR-REQ-32). */
  setbackOverride?: Setbacks;
}

export interface RequirementIssue {
  code: string; severity: Severity; message: string;
  /** Field paths the issue is about, for showing it next to the field (FR-REQ-20). */
  fields: string[];
  /** At least one change that would clear a hard issue (FR-REQ-25). */
  suggestions: string[];
}

export interface RequirementCheck {
  valid: boolean;
  issues: RequirementIssue[];
  figures: {
    plotArea: number; buildableArea: number; builtUpPerFloor: number; far: number; maxFar: number;
    roomsMinimumArea: number; minCostPaise: number; setbacks: Setbacks; setbacksOverridden: boolean;
    /** Unit of the lengths and areas in figures. */
    unit: 'ft' | 'm';
  };
}

/** Rooms the input asks for, as type -> count. Stairs come in when there is more than one floor. */
export function requestedRooms(r: RequirementInput): Record<string, number> {
  const out: Record<string, number> = { bedroom: r.rooms.bedrooms, bathroom: r.rooms.bathrooms, kitchen: r.rooms.kitchens };
  if (r.rooms.livingDining === 'combined') out.living_dining = 1; else { out.living = 1; out.dining = 1; }
  for (const e of r.rooms.extras) out[e] = (out[e] ?? 0) + 1;
  if (r.rooms.parkingSlots > 0) out.parking = r.rooms.parkingSlots;
  if (r.floors > 1) out.stair = r.floors;
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
export const FT_PER_M = 3.28084;

/** A requirement as the user entered it, in feet or metres (site-svc RequirementDocument has this shape and more). */
export type UnitRequirement = Omit<RequirementInput, 'setbackOverride'> & { unit: 'ft' | 'm'; setbackOverride?: Setbacks };

/** Convert to the engine's feet and square feet. Only the fields the engine reads are kept. */
export function toFeet(d: UnitRequirement): RequirementInput {
  const l = d.unit === 'm' ? FT_PER_M : 1, a = l * l;
  const o = d.setbackOverride;
  const r = d.rooms;
  return {
    plot: { width: d.plot.width * l, depth: d.plot.depth * l },
    builtUpArea: d.builtUpArea * a, floors: d.floors, budgetPaise: d.budgetPaise,
    budgetIncludesInteriors: d.budgetIncludesInteriors, constructionType: d.constructionType,
    rooms: {
      bedrooms: r.bedrooms, bathrooms: r.bathrooms, kitchens: r.kitchens, attachedBathrooms: r.attachedBathrooms,
      livingDining: r.livingDining, parkingSlots: r.parkingSlots, extras: [...(r.extras ?? [])],
      minSizes: Object.fromEntries(Object.entries(r.minSizes ?? {}).map(([k, v]) => [k, v * a])),
      floorPlacements: (r.floorPlacements ?? []).map(p => ({ room: p.room, floor: p.floor })),
    },
    ...(o ? { setbackOverride: { front: o.front * l, rear: o.rear * l, left: o.left * l, right: o.right * l } } : {}),
  };
}

/** Display unit for messages and figures; the input and rules are always feet. */
export interface CheckOptions { unit?: 'ft' | 'm' }

export function checkRequirement(input: RequirementInput, rules: RequirementRules, opts: CheckOptions = {}): RequirementCheck {
  const m = opts.unit === 'm';
  const len = (n: number) => (m ? n / FT_PER_M : n);
  const ar = (n: number) => (m ? n / (FT_PER_M * FT_PER_M) : n);
  const sqft = (n: number) => (m ? `${Math.round(ar(n) * 10) / 10} m²` : `${Math.round(n)} sq ft`);
  const lu = m ? 'm' : 'ft';
  const l = (n: number) => round(len(n));
  const issues: RequirementIssue[] = [];
  const s = input.setbackOverride ?? rules.setbacks;
  const plotArea = input.plot.width * input.plot.depth;
  const bw = input.plot.width - s.left - s.right, bd = input.plot.depth - s.front - s.rear;
  const buildableArea = bw > 0 && bd > 0 ? bw * bd : 0;
  const perFloor = input.builtUpArea / input.floors;
  const far = input.builtUpArea / plotArea;

  // FR-REQ-21
  if (buildableArea === 0) {
    issues.push({ code: 'NO_BUILDABLE_AREA', severity: 'hard', fields: ['/plot/width', '/plot/depth'],
      message: `Setbacks (front ${l(s.front)}, rear ${l(s.rear)}, left ${l(s.left)}, right ${l(s.right)} ${lu}) leave no buildable area on this plot`,
      suggestions: [`Use a plot wider than ${l(s.left + s.right)} ${lu} and deeper than ${l(s.front + s.rear)} ${lu}`] });
  } else if (perFloor > buildableArea + 1e-9) {
    const suggestions: string[] = [];
    const needFloors = Math.ceil(input.builtUpArea / buildableArea - 1e-9);
    if (needFloors <= 4 && needFloors > input.floors) suggestions.push(`Increase floors to ${needFloors}`);
    suggestions.push(`Reduce built-up area to ${sqft(buildableArea * input.floors)} or less`);
    issues.push({ code: 'PER_FLOOR_EXCEEDS_BUILDABLE', severity: 'hard', fields: ['/builtUpArea', '/floors'],
      message: `Built-up area per floor (${sqft(perFloor)}) exceeds the buildable area after setbacks (${sqft(buildableArea)})`, suggestions });
  }

  // FR-REQ-22
  if (far > rules.maxFar + 1e-9) {
    issues.push({ code: 'FAR_EXCEEDED', severity: 'hard', fields: ['/builtUpArea'],
      message: `Floor area ratio ${round(far)} exceeds the regional maximum ${rules.maxFar}`,
      suggestions: [`Reduce built-up area to ${sqft(rules.maxFar * plotArea)} or less`] });
  }

  // FR-REQ-23: requested rooms at their minimum sizes, plus circulation, must fit in the built-up area.
  const rooms = requestedRooms(input);
  let roomsMinimumArea = 0;
  for (const [type, count] of Object.entries(rooms)) {
    const min = type === 'parking' ? rules.parkingSlotArea : Math.max(rules.minRoomArea[type] ?? 0, input.rooms.minSizes[type] ?? 0);
    roomsMinimumArea += min * count;
  }
  roomsMinimumArea *= rules.circulationFactor;
  if (roomsMinimumArea > input.builtUpArea + 1e-9) {
    const suggestions = [`Increase built-up area to at least ${sqft(roomsMinimumArea)}`];
    if (input.rooms.extras.length) suggestions.push('Remove some additional rooms');
    if (input.rooms.bedrooms > 1) suggestions.push('Reduce the number of bedrooms');
    issues.push({ code: 'ROOMS_DO_NOT_FIT', severity: 'hard', fields: ['/rooms', '/builtUpArea'],
      message: `The requested rooms need about ${sqft(roomsMinimumArea)} including circulation, more than the ${sqft(input.builtUpArea)} built-up area`,
      suggestions });
  }

  // FR-REQ-10, 15: consistency checks that would make generation impossible.
  if (input.rooms.attachedBathrooms > Math.min(input.rooms.bedrooms, input.rooms.bathrooms))
    issues.push({ code: 'ATTACHED_BATHROOMS', severity: 'hard', fields: ['/rooms/attachedBathrooms'],
      message: 'Attached bathrooms cannot exceed the number of bedrooms or bathrooms',
      suggestions: [`Set attached bathrooms to ${Math.min(input.rooms.bedrooms, input.rooms.bathrooms)} or less`] });
  input.rooms.floorPlacements.forEach((p, i) => {
    if (p.floor >= input.floors)
      issues.push({ code: 'PLACEMENT_FLOOR', severity: 'hard', fields: [`/rooms/floorPlacements/${i}/floor`],
        message: `A ${p.room} is required on floor ${p.floor}, but the house has ${input.floors} floor(s)`,
        suggestions: [`Increase floors to ${p.floor + 1}`, `Place the ${p.room} on floor ${input.floors - 1} or lower`] });
    if (!rooms[p.room])
      issues.push({ code: 'PLACEMENT_ROOM', severity: 'hard', fields: [`/rooms/floorPlacements/${i}/room`],
        message: `A ${p.room} is placed on a floor but none is requested`, suggestions: [`Add a ${p.room} or remove this placement`] });
  });

  // FR-REQ-24: soft only; estimates are uncertain and the user may have unstated funds.
  const perSqft = rules.minCostPerSqftPaise[input.constructionType] ?? 0;
  const minCostPaise = Math.round(input.builtUpArea * perSqft * (input.budgetIncludesInteriors ? rules.interiorsFactor : 1));
  if (minCostPaise > 0 && input.budgetPaise < minCostPaise)
    issues.push({ code: 'BUDGET_LOW', severity: 'soft', fields: ['/budgetPaise'],
      message: `Budget is below the indicative minimum of about Rs ${Math.round(minCostPaise / 100).toLocaleString('en-IN')} for this area and construction type`,
      suggestions: ['Increase the budget', 'Reduce built-up area', 'Choose a different construction type'] });

  return {
    valid: !issues.some(i => i.severity === 'hard'), issues,
    figures: {
      plotArea: round(ar(plotArea)), buildableArea: round(ar(buildableArea)), builtUpPerFloor: round(ar(perFloor)), far: round(far),
      maxFar: rules.maxFar, roomsMinimumArea: round(ar(roomsMinimumArea)), minCostPaise,
      setbacks: { front: l(s.front), rear: l(s.rear), left: l(s.left), right: l(s.right) }, setbacksOverridden: !!input.setbackOverride,
      unit: m ? 'm' : 'ft',
    },
  };
}
