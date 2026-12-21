import type { Command } from '@housevision/design-engine';
import { forbidden, type Role } from '@housevision/shared';

/** ROLES.md Matrix 1b. */
export const CAN_GENERATE = ['owner', 'architect'] as const satisfies readonly Role[];
export const CAN_SELECT = ['owner'] as const satisfies readonly Role[];
export const CAN_SAVE_VERSION = ['owner', 'architect', 'designer', 'technician'] as const satisfies readonly Role[];

/** ROLES.md Matrix 2: who edits which layer (FR-COL-13). Furniture and services join with their elements. */
export type Layer = 'structure' | 'openings' | 'materials';
export const LAYER_ROLES: Record<Layer, readonly Role[]> = {
  structure: ['owner', 'architect'], // walls, rooms, stairs, slabs
  openings: ['owner', 'architect'],  // doors and windows
  materials: ['owner', 'architect', 'designer'],
};

export function layersOf(cmd: Command, out = new Set<Layer>()): Set<Layer> {
  switch (cmd.type) {
    case 'batch': for (const c of cmd.commands) layersOf(c, out); break;
    case 'addOpening': case 'updateOpening': case 'removeOpening': case 'setEntrance': out.add('openings'); break;
    case 'setFinish': out.add('materials'); break;
    default: out.add('structure');
  }
  return out;
}

/** The backend refuses what the UI would hide (ROLES.md: bypassing the UI is still refused). */
export function authorizeCommand(role: Role, cmd: Command) {
  for (const layer of layersOf(cmd))
    if (!LAYER_ROLES[layer].includes(role)) throw forbidden(`your project role cannot edit the ${layer} layer`);
}
