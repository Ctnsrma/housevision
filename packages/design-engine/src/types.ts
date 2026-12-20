/** Layout document types. Units: feet. Origin at plot south-west corner; x east, y north. */
export interface Plot { width: number; depth: number; northDeg: number }
export interface Setbacks { front: number; rear: number; left: number; right: number }
export interface RuleSet { setbacks: Setbacks; maxFar: number; minRoomArea: Record<string, number> }
export interface Room { id: string; type: string; x: number; y: number; w: number; d: number }
export interface Opening { id: string; fromRoom: string; toRoom: string | 'outside'; kind: 'door' | 'window' }
export interface Floor { level: number; rooms: Room[]; openings: Opening[] }
export interface Layout { plot: Plot; floors: Floor[]; entranceRoomId: string }
export type Severity = 'hard' | 'soft';
export interface Violation { code: string; severity: Severity; message: string; refs: string[] }
export interface ValidationResult { valid: boolean; violations: Violation[] }
