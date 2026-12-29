import { DIMENSIONS, type Box, type Layout, type Model3D } from '@housevision/design-engine';
/** The model itself is built in the design engine, shared with the glTF export (ADR-033). */
export { DIMENSIONS, buildModel, roomLabel, uncovered, type Box, type BoxKind, type Model3D } from '@housevision/design-engine';

// ------------------------------------------------------------------ sections

export type SectionMode = 'none' | 'horizontal' | 'across' | 'along' | 'line';
export interface Section {
  mode: SectionMode;
  /** 0..1 through the model; for 'line', across the plot's diagonal, 0.5 through its middle. */
  position: number;
  /** For 'line' (FR-EDT-08): the cut line's direction on the plan, degrees from the plot's width towards its depth, 0..180. */
  angle?: number;
}

/**
 * Clipping plane keeping the part where normal·p + constant >= 0 (three.js Plane convention):
 * - horizontal: everything below the cut height, a plan section (4 ft above a floor shows doors and windows);
 * - across: the part behind a cut through the depth, so a camera at the front looks into the cut rooms;
 * - along: the part left of a cut through the width, so a camera on the right looks into them.
 */
export function sectionPlane(s: Section, b: Model3D['bounds']): { normal: [number, number, number]; constant: number } | null {
  const p = Math.max(0, Math.min(1, s.position));
  switch (s.mode) {
    case 'none': return null;
    case 'horizontal': { const y = b.min[1] + p * (b.max[1] - b.min[1]); return { normal: [0, -1, 0], constant: y }; }
    case 'across': { const z = b.max[2] - p * (b.max[2] - b.min[2]); return { normal: [0, 0, -1], constant: z }; }
    case 'along': { const x = b.min[0] + p * (b.max[0] - b.min[0]); return { normal: [-1, 0, 0], constant: x }; }
    case 'line': {
      const c = lineCut(s, b);
      // Plan (x, y) is three.js (x, -z): the plan normal (nx, ny) becomes (nx, 0, -ny).
      return { normal: [c.n.x, 0, -c.n.y], constant: -(c.n.x * c.at.x + c.n.y * c.at.y) };
    }
  }
}

/**
 * A cut along any line on the plan. Keeps the part to the left of the line's direction; `at` is the point of the
 * line nearest the plot's middle, and `ends` the line clipped to the plot, for drawing it on a plan.
 */
export function lineCut(s: Section, b: Model3D['bounds']) {
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2];
  const a = THREE_DEG * (s.angle ?? 0);
  const dir = { x: Math.cos(a), y: Math.sin(a) }, n = { x: -Math.sin(a), y: Math.cos(a) };
  const half = Math.hypot(W, D) / 2, t = (Math.max(0, Math.min(1, s.position)) - 0.5) * 2 * half;
  const at = { x: W / 2 + n.x * t, y: D / 2 + n.y * t };
  // Clip at + dir * u to the plot rectangle [0, W] x [0, D].
  let lo = -Infinity, hi = Infinity;
  for (const [p, d, max] of [[at.x, dir.x, W], [at.y, dir.y, D]] as const) {
    if (Math.abs(d) < 1e-9) { if (p < 0 || p > max) { lo = 1; hi = 0; } continue; }
    const u1 = (0 - p) / d, u2 = (max - p) / d;
    lo = Math.max(lo, Math.min(u1, u2)); hi = Math.min(hi, Math.max(u1, u2));
  }
  const ends = lo <= hi ? [{ x: at.x + dir.x * lo, y: at.y + dir.y * lo }, { x: at.x + dir.x * hi, y: at.y + dir.y * hi }] as const : null;
  return { n, dir, at, ends };
}
const THREE_DEG = Math.PI / 180;

/** The 'line' section through two points picked on the plan. */
export function sectionThrough(p: { x: number; y: number }, q: { x: number; y: number }, b: Model3D['bounds']): Section {
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2];
  let angle = Math.atan2(q.y - p.y, q.x - p.x) / THREE_DEG;
  if (angle < 0) angle += 180;
  if (angle >= 180) angle -= 180;
  const a = angle * THREE_DEG, n = { x: -Math.sin(a), y: Math.cos(a) };
  const t = n.x * (p.x - W / 2) + n.y * (p.y - D / 2);
  return { mode: 'line', angle: Math.round(angle * 10) / 10, position: Math.max(0, Math.min(1, 0.5 + t / Math.hypot(W, D))) };
}

/** Where to stand to look straight at a cut, from the side that was removed (a section view, FR-EDT-08). */
export function cutView(s: Section, b: Model3D['bounds']): { position: [number, number, number]; target: [number, number, number] } | null {
  const plane = sectionPlane(s, b);
  if (!plane || s.mode === 'horizontal') return null;
  const [nx, , nz] = plane.normal;
  const W = b.max[0] - b.min[0], D = b.max[2] - b.min[2], H = b.max[1] - b.min[1];
  // The point of the plane nearest the model's middle.
  const mid: [number, number, number] = [(b.min[0] + b.max[0]) / 2, H / 3, (b.min[2] + b.max[2]) / 2];
  const dist = nx * mid[0] + nz * mid[2] + plane.constant;
  const target: [number, number, number] = [mid[0] - nx * dist, mid[1], mid[2] - nz * dist];
  const far = Math.max(W, D, H) * 1.6;
  return { position: [target[0] - nx * far, target[1], target[2] - nz * far], target };
}

// ------------------------------------------------------------------ walk-through (FR-EDT-05)

export const EYE_HEIGHT = 5.5;
/** Feet per second and degrees per second, at a walking pace. */
export const WALK = { speed: 5, turn: 75 } as const;
/** x, z in three.js axes; yaw 0 looks towards the rear of the plot (-z), growing to the left. */
export interface Pose { level: number; x: number; z: number; yaw: number }
export interface WalkInput { forward: number; strafe: number; turn: number }

/** Start in the middle of the entrance room, facing into the house. */
export function startPose(layout: Layout, level = 0): Pose {
  const floor = layout.floors.find(f => f.level === level) ?? layout.floors[0];
  const room = floor?.rooms.find(r => r.id === layout.entranceRoomId) ?? floor?.rooms[0];
  if (!room) return { level, x: layout.plot.width / 2, z: -layout.plot.depth / 2, yaw: 0 };
  return { level: floor.level, x: room.x + room.w / 2, z: -(room.y + room.d / 2), yaw: 0 };
}

/** One step of walking: move along the view, sideways, and turn; never off the plot. Walls do not stop you. */
export function walkStep(p: Pose, input: WalkInput, dt: number, plot: { width: number; depth: number }): Pose {
  const yaw = p.yaw + input.turn * WALK.turn * dt * THREE_DEG;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw); // forward
  const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right
  const d = WALK.speed * dt;
  const x = p.x + (fx * input.forward + rx * input.strafe) * d;
  const z = p.z + (fz * input.forward + rz * input.strafe) * d;
  return { level: p.level, yaw, x: Math.max(0.5, Math.min(plot.width - 0.5, x)), z: Math.max(-plot.depth + 0.5, Math.min(-0.5, z)) };
}

/** The camera for a pose: at eye height on its floor, looking level. */
export function eye(p: Pose): { position: [number, number, number]; target: [number, number, number] } {
  const y = p.level * DIMENSIONS.floorHeight + EYE_HEIGHT;
  return { position: [p.x, y, p.z], target: [p.x - Math.sin(p.yaw), y, p.z - Math.cos(p.yaw)] };
}

/** Plan-section position for "cut through floor N at 4 ft", as 0..1 of the model height. */
export function planCut(level: number, b: Model3D['bounds'], heightFt = 4): number {
  return Math.max(0, Math.min(1, (level * DIMENSIONS.floorHeight + heightFt - b.min[1]) / (b.max[1] - b.min[1])));
}

/** The boxes to draw with some floors hidden (FR-EDT-04). A floor's walls, slab, stairs and roof all go with it. */
export function visibleBoxes(m: Model3D, hidden: ReadonlySet<number>): Box[] {
  return hidden.size ? m.boxes.filter(b => !hidden.has(b.level)) : m.boxes;
}
