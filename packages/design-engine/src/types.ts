/**
 * Layout document (schema: packages/contracts/schemas/layout.v1.json). Units: feet.
 * Plot frame: origin at the front-left corner of the plot, x to the right, y from the front (road side by default)
 * to the rear. True north is `northDeg` degrees clockwise from +y (0 = rear faces north).
 */
export interface Plot { width: number; depth: number; northDeg: number }
export interface Setbacks { front: number; rear: number; left: number; right: number }
export interface RuleSet { setbacks: Setbacks; maxFar: number; minRoomArea: Record<string, number> }

/** A room is an axis-aligned rectangle: x..x+w along the plot width, y..y+d along its depth. */
export interface Room {
  id: string; type: string; name?: string; x: number; y: number; w: number; d: number;
  /** For an attached bathroom: the bedroom it belongs to (FR-REQ-10, FR-GEN-15). */
  attachedTo?: string;
  /** Floor material id (materials.ts); absent = not chosen. */
  floorFinish?: string;
  /** Staircase type for a stair room (components.ts STYLES); absent = the default. */
  style?: string;
}

/** Room walls, named like the plot edges: front = y, rear = y+d, left = x, right = x+w. */
export type Side = 'front' | 'rear' | 'left' | 'right';

/**
 * A door or window in one wall of a room. `offset` runs from the wall's start (its left end for front/rear walls,
 * its front end for left/right walls). What it connects to is derived from geometry (see geometry.ts), so moving
 * rooms never leaves a stale reference.
 */
export interface Opening {
  id: string; kind: 'door' | 'window'; room: string; side: Side; offset: number; width: number;
  /** Door or window type (components.ts STYLES); absent = the default. */
  style?: string;
}

/** Turns of a placed item, counter-clockwise on the plan. */
export type Rotation = 0 | 90 | 180 | 270;
/**
 * Furniture, an electrical point or a plumbing point (FR-EDT-31, 36), from the library in components.ts.
 * x, y is the centre of its footprint. Items belong to a floor, not a room, so moving a room leaves them in place.
 */
export interface Item { id: string; kind: string; x: number; y: number; rotation: Rotation }
/** A text note pinned to a point on the plan (FR-EDT-28). */
export interface Note { id: string; x: number; y: number; text: string }

export interface Floor {
  level: number; rooms: Room[]; openings: Opening[];
  /** Absent and empty mean the same; the engine leaves them absent until something is placed. */
  items?: Item[]; notes?: Note[];
}
/** Material ids for the whole house (materials.ts); absent = not chosen. */
export interface Finishes { exteriorWall?: string; interiorWall?: string; roof?: string }
export interface Layout { schemaVersion: 1; plot: Plot; floors: Floor[]; entranceRoomId: string; finishes?: Finishes }

export type Severity = 'hard' | 'soft';
export interface Violation { code: string; severity: Severity; message: string; refs: string[] }
export interface ValidationResult { valid: boolean; violations: Violation[] }
