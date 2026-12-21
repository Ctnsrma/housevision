/**
 * The requirement form and site-svc's RequirementDocument (packages/contracts/openapi/site-svc.yaml). The form keeps
 * strings while the user types; toDocument converts, and fields the form does not show yet are carried over.
 */
export const PRIORITIES = ['budget', 'space', 'light', 'vastu'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const EXTRAS = ['puja', 'study', 'store', 'balcony', 'utility', 'guest'] as const;
export const STYLES = ['modern', 'contemporary', 'traditional', 'minimalist', 'indo_contemporary', 'colonial'] as const;
export const CONSTRUCTION = ['rcc_frame', 'load_bearing', 'steel_frame', 'prefab'] as const;

export interface RequirementDocument {
  unit: 'ft' | 'm';
  plot: { width: number; depth: number };
  builtUpArea: number;
  floors: number;
  budgetPaise: number;
  budgetIncludesInteriors: boolean;
  constructionType: (typeof CONSTRUCTION)[number];
  rooms: {
    bedrooms: number; bathrooms: number; kitchens: number; attachedBathrooms: number;
    livingDining: 'combined' | 'separate'; parkingSlots: number; extras: string[];
    minSizes?: Record<string, number>; floorPlacements?: { room: string; floor: number }[];
  };
  style: (typeof STYLES)[number];
  priorities: Priority[];
  vastu: boolean;
  notes?: string;
  setbackOverride?: { front: number; rear: number; left: number; right: number; justification: string };
  [k: string]: unknown;
}

export interface FormState {
  unit: 'ft' | 'm';
  plotWidth: string; plotDepth: string; builtUpArea: string; floors: string;
  budgetRupees: string; budgetIncludesInteriors: boolean;
  constructionType: RequirementDocument['constructionType'];
  bedrooms: string; bathrooms: string; attachedBathrooms: string; kitchens: string;
  livingDining: 'combined' | 'separate'; parkingSlots: string; extras: string[];
  style: RequirementDocument['style'];
  priorities: Priority[];
  vastu: boolean;
  notes: string;
}

export const emptyForm = (): FormState => ({
  unit: 'ft', plotWidth: '30', plotDepth: '50', builtUpArea: '1500', floors: '2',
  budgetRupees: '4000000', budgetIncludesInteriors: false, constructionType: 'rcc_frame',
  bedrooms: '3', bathrooms: '2', attachedBathrooms: '1', kitchens: '1', livingDining: 'combined', parkingSlots: '1', extras: [],
  style: 'modern', priorities: ['budget', 'space', 'light', 'vastu'], vastu: false, notes: '',
});

export function fromDocument(d: RequirementDocument): FormState {
  return {
    unit: d.unit, plotWidth: String(d.plot.width), plotDepth: String(d.plot.depth), builtUpArea: String(d.builtUpArea),
    floors: String(d.floors), budgetRupees: String(Math.round(d.budgetPaise / 100)), budgetIncludesInteriors: d.budgetIncludesInteriors,
    constructionType: d.constructionType, bedrooms: String(d.rooms.bedrooms), bathrooms: String(d.rooms.bathrooms),
    attachedBathrooms: String(d.rooms.attachedBathrooms), kitchens: String(d.rooms.kitchens), livingDining: d.rooms.livingDining,
    parkingSlots: String(d.rooms.parkingSlots), extras: [...d.rooms.extras], style: d.style, priorities: [...d.priorities],
    vastu: d.vastu, notes: d.notes ?? '',
  };
}

export type FormErrors = Partial<Record<keyof FormState, string>>;

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

/** Client-side checks for fast feedback (FR-REQ-20); the engine still decides feasibility on save. */
export function toDocument(f: FormState, base?: RequirementDocument): { document?: RequirementDocument; errors: FormErrors } {
  const errors: FormErrors = {};
  const positive = (k: keyof FormState, v: number, max = 1e6) => { if (!(v > 0 && v <= max)) errors[k] = 'Enter a number above zero'; return v; };
  const count = (k: keyof FormState, v: number, max: number) => { if (!Number.isInteger(v) || v < 0 || v > max) errors[k] = `Enter a whole number from 0 to ${max}`; return v; };
  const width = positive('plotWidth', num(f.plotWidth), 5000);
  const depth = positive('plotDepth', num(f.plotDepth), 5000);
  const builtUp = positive('builtUpArea', num(f.builtUpArea));
  const floors = num(f.floors);
  if (!Number.isInteger(floors) || floors < 1 || floors > 4) errors.floors = 'Choose 1 to 4 floors';
  const rupees = num(f.budgetRupees);
  if (!(rupees >= 0) || !Number.isFinite(rupees)) errors.budgetRupees = 'Enter the budget in rupees';
  const bedrooms = count('bedrooms', num(f.bedrooms), 12);
  const bathrooms = count('bathrooms', num(f.bathrooms), 12);
  const attached = count('attachedBathrooms', num(f.attachedBathrooms), 12);
  const kitchens = count('kitchens', num(f.kitchens), 4);
  const parking = count('parkingSlots', num(f.parkingSlots), 6);
  if (!errors.attachedBathrooms && attached > Math.min(bathrooms, bedrooms)) errors.attachedBathrooms = 'Cannot exceed the bathrooms or bedrooms';
  if (f.notes.length > 1000) errors.notes = 'Keep notes under 1000 characters';
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    document: {
      ...base,
      unit: f.unit, plot: { width, depth }, builtUpArea: builtUp, floors,
      budgetPaise: Math.round(rupees * 100), budgetIncludesInteriors: f.budgetIncludesInteriors, constructionType: f.constructionType,
      rooms: {
        ...base?.rooms,
        bedrooms, bathrooms, kitchens, attachedBathrooms: attached, livingDining: f.livingDining, parkingSlots: parking, extras: [...f.extras],
        minSizes: base?.rooms.minSizes ?? {}, floorPlacements: base?.rooms.floorPlacements ?? [],
      },
      style: f.style, priorities: [...f.priorities], vastu: f.vastu,
      ...(f.notes.trim() ? { notes: f.notes.trim() } : { notes: undefined }),
    },
  };
}

/** Move a priority up or down (keyboard-friendly ranking instead of drag and drop). */
export function movePriority(list: Priority[], p: Priority, by: -1 | 1): Priority[] {
  const i = list.indexOf(p), j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** site-svc field pointers -> form fields, for showing server errors next to inputs. */
export const POINTER_TO_FIELD: Record<string, keyof FormState> = {
  '/plot/width': 'plotWidth', '/plot/depth': 'plotDepth', '/builtUpArea': 'builtUpArea', '/floors': 'floors',
  '/budgetPaise': 'budgetRupees', '/rooms/bedrooms': 'bedrooms', '/rooms/bathrooms': 'bathrooms',
  '/rooms/attachedBathrooms': 'attachedBathrooms', '/rooms/kitchens': 'kitchens', '/rooms/parkingSlots': 'parkingSlots',
  '/document/plot/width': 'plotWidth', '/document/plot/depth': 'plotDepth', '/document/builtUpArea': 'builtUpArea', '/document/floors': 'floors',
};
