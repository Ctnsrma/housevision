import type { Project, Role } from '../../entities/project';

/** ROLES.md Matrix 2, mirrored to show the right controls; design-svc enforces it. */
export type Layer = 'structure' | 'openings' | 'materials';
const ROLES: Record<Layer, readonly Role[]> = {
  structure: ['owner', 'architect'], openings: ['owner', 'architect'], materials: ['owner', 'architect', 'designer'],
};
export type EditRights = Record<Layer, boolean> & {
  any: boolean; saveVersion: boolean;
  /** ROLES.md Matrix 1c: pricing changes nothing in the design, so an approved project can still be estimated. */
  estimate: boolean;
  prices: boolean;
};

export function editRights(p: Pick<Project, 'myRole' | 'state' | 'status'> | undefined): EditRights {
  // Approved, archived and trashed projects are read-only (ROLES.md Matrix 3).
  const open = !!p && p.state === 'active' && p.status !== 'approved';
  const may = (l: Layer) => open && ROLES[l].includes(p!.myRole);
  const r = { structure: may('structure'), openings: may('openings'), materials: may('materials') };
  const active = !!p && p.state === 'active';
  return {
    ...r, any: r.structure || r.openings || r.materials, saveVersion: open && p!.myRole !== 'viewer',
    estimate: active && p!.myRole !== 'viewer', prices: open && (p!.myRole === 'owner' || p!.myRole === 'technician'),
  };
}
