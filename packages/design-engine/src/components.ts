import type { Rotation } from './types';

/**
 * Component library (FR-EDT-31, 32, 36). PLACEHOLDER sizes (feet) of common Indian residential items, for drawing
 * and clearance only: no prices, no makes. Layouts store the ids, so an id never changes meaning. Retire one by
 * setting `retired` (still drawn, no longer offered). Instances refer to their type by id, so changing a type here
 * changes every instance (FR-EDT-33).
 */

/** Editing layers (FR-EDT-29, ROLES.md Matrix 2). Materials is a permission domain, not a drawing layer. */
export type EditLayer = 'structure' | 'openings' | 'materials' | 'furniture' | 'electrical' | 'plumbing' | 'annotations';
export type ItemLayer = Extract<EditLayer, 'furniture' | 'electrical' | 'plumbing'>;

export interface ItemType {
  id: string; name: string; layer: ItemLayer;
  /** Footprint at rotation 0: w along x, d along y. */
  w: number; d: number;
  /** Height for the 3D view; 0 draws a flat symbol. */
  h: number;
  /** Room types it usually goes in, to sort the library; empty = anywhere. */
  rooms: readonly string[];
  color: string;
  retired?: boolean;
}

export const ITEM_TYPES: readonly ItemType[] = [
  // Furniture
  { id: 'bed-double', name: 'Double bed', layer: 'furniture', w: 5, d: 6.5, h: 1.8, rooms: ['bedroom', 'guest'], color: '#b9a48a' },
  { id: 'bed-single', name: 'Single bed', layer: 'furniture', w: 3, d: 6.5, h: 1.8, rooms: ['bedroom', 'guest', 'study'], color: '#b9a48a' },
  { id: 'wardrobe', name: 'Wardrobe', layer: 'furniture', w: 6, d: 2, h: 7, rooms: ['bedroom', 'guest'], color: '#a88c6c' },
  { id: 'sofa-3', name: 'Three-seat sofa', layer: 'furniture', w: 7, d: 3, h: 2.8, rooms: ['living', 'living_dining', 'lounge'], color: '#8fa3b5' },
  { id: 'armchair', name: 'Armchair', layer: 'furniture', w: 3, d: 3, h: 2.8, rooms: ['living', 'living_dining', 'lounge', 'study'], color: '#8fa3b5' },
  { id: 'coffee-table', name: 'Coffee table', layer: 'furniture', w: 4, d: 2, h: 1.4, rooms: ['living', 'living_dining', 'lounge'], color: '#a88c6c' },
  { id: 'tv-unit', name: 'TV unit', layer: 'furniture', w: 6, d: 1.5, h: 2, rooms: ['living', 'living_dining', 'lounge', 'bedroom'], color: '#7d6d5c' },
  { id: 'dining-4', name: 'Dining table, 4 seats', layer: 'furniture', w: 5, d: 5, h: 2.5, rooms: ['dining', 'living_dining', 'kitchen'], color: '#a88c6c' },
  { id: 'dining-6', name: 'Dining table, 6 seats', layer: 'furniture', w: 7, d: 5, h: 2.5, rooms: ['dining', 'living_dining'], color: '#a88c6c' },
  { id: 'desk', name: 'Study desk', layer: 'furniture', w: 4, d: 2, h: 2.5, rooms: ['study', 'bedroom'], color: '#a88c6c' },
  { id: 'kitchen-counter', name: 'Kitchen counter', layer: 'furniture', w: 8, d: 2, h: 3, rooms: ['kitchen'], color: '#9a9a96' },
  { id: 'fridge', name: 'Refrigerator', layer: 'furniture', w: 2.5, d: 2.5, h: 6, rooms: ['kitchen', 'dining'], color: '#d8dbde' },
  { id: 'washing-machine', name: 'Washing machine', layer: 'furniture', w: 2, d: 2, h: 3, rooms: ['utility', 'bathroom'], color: '#d8dbde' },
  { id: 'puja-unit', name: 'Puja unit', layer: 'furniture', w: 3, d: 1.5, h: 5, rooms: ['puja'], color: '#c9a45c' },
  { id: 'car', name: 'Car space', layer: 'furniture', w: 6, d: 14, h: 0, rooms: ['parking'], color: '#bdbdbd' },
  // Electrical points (symbols)
  { id: 'switchboard', name: 'Switchboard', layer: 'electrical', w: 1, d: 0.5, h: 0, rooms: [], color: '#d08a1f' },
  { id: 'socket', name: 'Socket', layer: 'electrical', w: 0.75, d: 0.5, h: 0, rooms: [], color: '#d08a1f' },
  { id: 'power-socket', name: 'Power socket (16 A)', layer: 'electrical', w: 0.75, d: 0.5, h: 0, rooms: ['kitchen', 'utility', 'bathroom'], color: '#d08a1f' },
  { id: 'light', name: 'Light point', layer: 'electrical', w: 1, d: 1, h: 0, rooms: [], color: '#d08a1f' },
  { id: 'fan', name: 'Ceiling fan', layer: 'electrical', w: 1.5, d: 1.5, h: 0, rooms: ['bedroom', 'living', 'living_dining', 'dining', 'study', 'guest', 'lounge'], color: '#d08a1f' },
  { id: 'ac-point', name: 'AC point', layer: 'electrical', w: 1, d: 0.5, h: 0, rooms: ['bedroom', 'living', 'living_dining', 'guest'], color: '#d08a1f' },
  { id: 'db-box', name: 'Distribution board', layer: 'electrical', w: 1.5, d: 0.5, h: 0, rooms: ['corridor', 'utility', 'store', 'living', 'living_dining'], color: '#d08a1f' },
  // Plumbing points (symbols, and fixtures with a footprint)
  { id: 'wc', name: 'WC', layer: 'plumbing', w: 1.5, d: 2.5, h: 1.3, rooms: ['bathroom'], color: '#e9eef2' },
  { id: 'wash-basin', name: 'Wash basin', layer: 'plumbing', w: 2, d: 1.5, h: 2.8, rooms: ['bathroom', 'dining', 'utility'], color: '#e9eef2' },
  { id: 'shower', name: 'Shower', layer: 'plumbing', w: 3, d: 3, h: 0, rooms: ['bathroom'], color: '#7fb3d5' },
  { id: 'kitchen-sink', name: 'Kitchen sink', layer: 'plumbing', w: 2.5, d: 2, h: 0, rooms: ['kitchen', 'utility'], color: '#7fb3d5' },
  { id: 'tap', name: 'Tap', layer: 'plumbing', w: 0.5, d: 0.5, h: 0, rooms: [], color: '#2e86c1' },
  { id: 'floor-drain', name: 'Floor drain', layer: 'plumbing', w: 0.5, d: 0.5, h: 0, rooms: ['bathroom', 'utility', 'kitchen', 'balcony'], color: '#2e86c1' },
  { id: 'water-heater', name: 'Water heater point', layer: 'plumbing', w: 1, d: 1, h: 0, rooms: ['bathroom', 'kitchen'], color: '#2e86c1' },
];

const ITEMS = new Map(ITEM_TYPES.map(t => [t.id, t]));
export const itemType = (id: string): ItemType | undefined => ITEMS.get(id);
/** What the library offers for a layer, the usual ones for a room type first. */
export function itemTypesFor(layer: ItemLayer, roomType?: string): ItemType[] {
  const offered = ITEM_TYPES.filter(t => t.layer === layer && !t.retired);
  if (!roomType) return offered;
  const usual = (t: ItemType) => (t.rooms.includes(roomType) ? 0 : t.rooms.length === 0 ? 1 : 2);
  return [...offered].sort((a, b) => usual(a) - usual(b));
}

/** Footprint on the plan at a rotation: 90 and 270 swap width and depth. */
export function footprint(kind: string, rotation: Rotation): { w: number; d: number } {
  const t = itemType(kind);
  const w = t?.w ?? 1, d = t?.d ?? 1;
  return rotation === 90 || rotation === 270 ? { w: d, d: w } : { w, d };
}

/** Door, window and staircase types (FR-EDT-32). `width` is the usual clear width for a new one. */
export interface Style { id: string; name: string; for: 'door' | 'window' | 'stair'; width?: number; retired?: boolean }
export const STYLES: readonly Style[] = [
  { id: 'panel-door', name: 'Panel door', for: 'door', width: 3 },
  { id: 'flush-door', name: 'Flush door', for: 'door', width: 3 },
  { id: 'sliding-door', name: 'Sliding door', for: 'door', width: 5 },
  { id: 'french-door', name: 'French door, two leaves', for: 'door', width: 5 },
  { id: 'main-door', name: 'Main door, teak', for: 'door', width: 3.5 },
  { id: 'casement-window', name: 'Casement window', for: 'window', width: 4 },
  { id: 'sliding-window', name: 'Sliding window', for: 'window', width: 5 },
  { id: 'fixed-window', name: 'Fixed glass', for: 'window', width: 3 },
  { id: 'ventilator', name: 'Ventilator', for: 'window', width: 2 },
  { id: 'straight-stair', name: 'Straight flight', for: 'stair' },
  { id: 'dog-legged-stair', name: 'Dog-legged', for: 'stair' },
  { id: 'l-shaped-stair', name: 'L-shaped', for: 'stair' },
  { id: 'spiral-stair', name: 'Spiral', for: 'stair' },
];
const STYLE = new Map(STYLES.map(s => [s.id, s]));
export const style = (id: string | undefined): Style | undefined => (id === undefined ? undefined : STYLE.get(id));
export const stylesFor = (f: Style['for']) => STYLES.filter(s => s.for === f && !s.retired);
