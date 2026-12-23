import { changedLayers, itemType, type Command, type EditLayer, type Layout } from '@housevision/design-engine';
import { forbidden, type Role } from '@housevision/shared';

/** ROLES.md Matrix 1b. */
export const CAN_GENERATE = ['owner', 'architect'] as const satisfies readonly Role[];
export const CAN_SELECT = ['owner'] as const satisfies readonly Role[];
export const CAN_SAVE_VERSION = ['owner', 'architect', 'designer', 'technician'] as const satisfies readonly Role[];

/** ROLES.md Matrix 2: who edits which layer (FR-COL-13). */
export type Layer = EditLayer;
export const LAYER_ROLES: Record<Layer, readonly Role[]> = {
  structure: ['owner', 'architect'], // walls, rooms, stairs, slabs
  openings: ['owner', 'architect'],  // doors and windows
  materials: ['owner', 'architect', 'designer'],
  furniture: ['owner', 'designer'],
  electrical: ['owner', 'technician'],
  plumbing: ['owner', 'technician'],
  annotations: ['owner', 'architect', 'designer', 'technician'],
};

/**
 * Layers a command names on its face, checked before it is applied. Commands that only name an existing item
 * (update, remove) are judged by what they change (authorizeChange).
 */
export function layersOf(cmd: Command, out = new Set<Layer>()): Set<Layer> {
  switch (cmd.type) {
    case 'batch': for (const c of cmd.commands) layersOf(c, out); break;
    case 'addOpening': case 'updateOpening': case 'removeOpening': case 'setEntrance': out.add('openings'); break;
    case 'setFinish': out.add('materials'); break;
    case 'addItem': out.add(itemType(cmd.item.kind)?.layer ?? 'furniture'); break;
    case 'updateItem': case 'removeItem': break;
    case 'addNote': case 'updateNote': case 'removeNote': out.add('annotations'); break;
    default: out.add('structure');
  }
  return out;
}

const check = (role: Role, layers: Iterable<Layer>) => {
  for (const layer of layers) if (!LAYER_ROLES[layer].includes(role)) throw forbidden(`your project role cannot edit the ${layer} layer`);
};

/** The backend refuses what the UI would hide (ROLES.md: bypassing the UI is still refused). */
export function authorizeCommand(role: Role, cmd: Command) { check(role, layersOf(cmd)); }

/**
 * After applying: every element that changed must be on a layer the role edits. This also covers side effects,
 * such as the furniture on a floor being removed with it, and a restore that touches many layers at once.
 */
export function authorizeChange(role: Role, before: Layout, after: Layout) { check(role, changedLayers(before, after)); }
