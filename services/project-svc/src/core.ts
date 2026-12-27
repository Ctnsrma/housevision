import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  enqueueEvent, getCorrelationId, notFound, conflict, forbidden, ProblemError,
  type Queryable, type TxPool, type Logger, type Mailer, type Mail,
} from '@housevision/shared';

export const ROLES = ['owner', 'architect', 'designer', 'technician', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const INVITABLE_ROLES = ['architect', 'designer', 'technician', 'viewer'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];
export const STATUSES = ['draft', 'requirements_complete', 'designs_generated', 'design_selected', 'in_review', 'approved'] as const;
export type Status = (typeof STATUSES)[number];
export type State = 'active' | 'archived' | 'trashed';

export interface ProjectRow {
  id: string; owner_id: string; name: string; description: string | null; region: string;
  location_lat: number | null; location_lng: number | null; status: Status;
  archived_at: Date | null; deleted_at: Date | null; created_at: Date; updated_at: Date;
  /** FR-BIL-18: read-only while the Owner's plan allows fewer active projects. */
  limited_at: Date | null;
}

export interface Limits { maxActiveProjects: number; maxCollaborators: number }

export interface Deps {
  pool: TxPool & Queryable;
  mailer: Mailer;
  logger: Logger;
  appBaseUrl: string;
  defaultLimits: Limits;
  trashRetentionDays: number;
  invitationTtlDays: number;
}

export const stateOf = (p: Pick<ProjectRow, 'archived_at' | 'deleted_at'>): State =>
  p.deleted_at ? 'trashed' : p.archived_at ? 'archived' : 'active';

/** FR-COL-10: professional roles need the matching account type. Viewer is open to anyone. */
export const roleFitsAccount = (role: Role, accountType: string | null | undefined) =>
  role === 'viewer' || role === 'owner' || role === accountType;

export interface Access { project: ProjectRow; role: Role; state: State }

/**
 * Load the project as seen by userId. Not a member, or trashed and not the Owner -> 404 (no id probing).
 * `roles` lists who may perform the action (ROLES.md); others get 403 since they can already see the project.
 */
export async function access(db: Queryable, projectId: string, userId: string, opts: {
  roles?: readonly Role[]; writable?: boolean; lock?: boolean;
  /** Archiving and moving to trash stay open on a read-only (limited) project: they are how an Owner gets under the limit. */
  allowLimited?: boolean;
} = {}): Promise<Access> {
  const { rows } = await db.query<ProjectRow & { role: Role }>(
    `SELECT p.*, m.role FROM projects p JOIN members m ON m.project_id = p.id AND m.user_id = $2 AND m.paused_at IS NULL
     WHERE p.id = $1 ${opts.lock ? 'FOR UPDATE OF p' : ''}`, [projectId, userId]);
  const r = rows[0];
  const state = r ? stateOf(r) : undefined;
  if (!r || (state === 'trashed' && r.role !== 'owner')) throw notFound('project not found');
  if (opts.roles && !opts.roles.includes(r.role)) throw forbidden('your project role does not allow this');
  if (opts.writable && state !== 'active') throw conflict(`project is ${state}; restore it first`); // Matrix 3
  if (opts.writable && !opts.allowLimited && r.limited_at) throw limitedProject();
  const { role, ...project } = r;
  return { project, role, state: state! };
}

/** FR-BIL-18 */
export const limitedProject = () => new ProblemError(409, 'plan-limit', 'Plan limit reached',
  "this project is read-only: the Owner's plan allows fewer active projects. Upgrade, or archive another project");

export async function recordActivity(tx: Queryable, projectId: string, actorId: string | null, action: string, details: object = {}) {
  await tx.query('INSERT INTO activity (project_id, actor_id, action, details) VALUES ($1, $2, $3, $4)',
    [projectId, actorId, action, JSON.stringify(details)]);
}

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'project-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

export async function limitsFor(db: Queryable, userId: string, defaults: Limits): Promise<Limits> {
  // The user's plan; without one, Free as billing-svc last announced it; before billing ever spoke, the configured defaults.
  const { rows } = await db.query<{ max_active_projects: number; max_collaborators: number }>(
    `SELECT max_active_projects, max_collaborators FROM (
       SELECT 1 AS k, max_active_projects, max_collaborators FROM entitlements WHERE user_id = $1
       UNION ALL SELECT 2, max_active_projects, max_collaborators FROM plan_limits WHERE plan_id = 'free') x ORDER BY k LIMIT 1`, [userId]);
  return rows[0] ? { maxActiveProjects: rows[0].max_active_projects, maxCollaborators: rows[0].max_collaborators } : defaults;
}

/** Serialise plan-limit checks per owner so two concurrent creates cannot both pass. */
export const lockOwner = (tx: Queryable, ownerId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [ownerId]);

export async function displayName(db: Queryable, userId: string): Promise<string | null> {
  const { rows } = await db.query<{ display_name: string | null }>('SELECT display_name FROM user_directory WHERE user_id = $1', [userId]);
  return rows[0]?.display_name ?? null;
}

/** Side effects never fail a user action. */
export async function sendMail(d: Deps, mail: Mail) {
  try { await d.mailer.send(mail); }
  catch (err) { d.logger.warn({ err, subject: mail.subject }, 'email send failed'); }
}
