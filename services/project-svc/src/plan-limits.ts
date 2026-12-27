import type { EventEnvelope } from '@housevision/contracts';
import type { Queryable } from '@housevision/shared';
import { emit, limitsFor, lockOwner, recordActivity, type Deps } from './core.js';

/** The billing events this service keeps plan limits from (ADR-031). */
export const PLAN_EVENTS = ['plan.updated', 'subscription.changed'];

interface Limits { maxActiveProjects: number; maxCollaborators: number }

/** Keep the limits read model; whenever an Owner's limits change, apply them to their projects (FR-BIL-03, 18). */
export async function applyPlanEvent(tx: Queryable, d: Deps, evt: EventEnvelope<Record<string, unknown>>) {
  if (evt.type === 'subscription.changed') {
    const { userId, planId, entitlements: e } = evt.data as { userId: string; planId: string; entitlements: Limits };
    const r = await tx.query(
      `INSERT INTO entitlements (user_id, plan_id, max_active_projects, max_collaborators, event_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, max_active_projects = EXCLUDED.max_active_projects,
         max_collaborators = EXCLUDED.max_collaborators, event_at = EXCLUDED.event_at, updated_at = now()
       WHERE entitlements.event_at IS NULL OR entitlements.event_at < EXCLUDED.event_at`,
      [userId, planId, e.maxActiveProjects, e.maxCollaborators, evt.occurredAt]);
    if (r.rowCount) await reconcile(tx, d, userId);
  } else if (evt.type === 'plan.updated') {
    // billing-svc announces every plan when it starts; only a newer version changes anything.
    const { planId, version, entitlements: e } = evt.data as { planId: string; version: number; entitlements: Limits };
    const r = await tx.query(
      `INSERT INTO plan_limits (plan_id, version, max_active_projects, max_collaborators) VALUES ($1, $2, $3, $4)
       ON CONFLICT (plan_id) DO UPDATE SET version = EXCLUDED.version, max_active_projects = EXCLUDED.max_active_projects,
         max_collaborators = EXCLUDED.max_collaborators, updated_at = now()
       WHERE plan_limits.version < EXCLUDED.version`, [planId, version, e.maxActiveProjects, e.maxCollaborators]);
    if (!r.rowCount) return;
    const { rows } = await tx.query<{ user_id: string }>(
      `UPDATE entitlements SET max_active_projects = $2, max_collaborators = $3, updated_at = now() WHERE plan_id = $1 RETURNING user_id`,
      [planId, e.maxActiveProjects, e.maxCollaborators]);
    const owners = rows.map(r => r.user_id);
    if (planId === 'free') { // Owners never heard of from billing are on Free
      const free = await tx.query<{ owner_id: string }>(
        'SELECT DISTINCT owner_id FROM projects p WHERE NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = p.owner_id)');
      owners.push(...free.rows.map(r => r.owner_id));
    }
    for (const id of owners) await reconcile(tx, d, id);
  }
}

/**
 * FR-BIL-18: within the Owner's limits, the most recently updated active projects stay writable and the earliest
 * collaborators keep access; the rest are read-only or paused. Nothing is deleted, and everything comes back as soon as
 * the limits allow (an upgrade, an archived project, a removed collaborator). Pausing tells every service as
 * member.removed (reason paused), so open sessions close; resuming as member.added (reason resumed).
 */
export async function reconcile(tx: Queryable, d: Deps, ownerId: string) {
  await lockOwner(tx, ownerId);
  const limits = await limitsFor(tx, ownerId, d.defaultLimits);
  const { rows: projects } = await tx.query<{ id: string; limited_at: Date | null }>(
    `SELECT id, limited_at FROM projects WHERE owner_id = $1 AND archived_at IS NULL AND deleted_at IS NULL
     ORDER BY updated_at DESC, id FOR UPDATE`, [ownerId]);
  for (const [i, p] of projects.entries()) {
    const limited = i >= limits.maxActiveProjects;
    if (limited === (p.limited_at !== null)) continue;
    await tx.query('UPDATE projects SET limited_at = $2 WHERE id = $1', [p.id, limited ? new Date() : null]);
    await recordActivity(tx, p.id, null, limited ? 'project.limited' : 'project.unlimited', { maxActiveProjects: limits.maxActiveProjects });
  }

  const { rows: members } = await tx.query<{ project_id: string; user_id: string; role: string; paused_at: Date | null; n: string }>(
    `SELECT m.project_id, m.user_id, m.role, m.paused_at, row_number() OVER (PARTITION BY m.project_id ORDER BY m.joined_at, m.user_id) AS n
     FROM members m JOIN projects p ON p.id = m.project_id
     WHERE p.owner_id = $1 AND p.deleted_at IS NULL AND m.role <> 'owner'`, [ownerId]);
  for (const m of members) {
    const paused = Number(m.n) > limits.maxCollaborators;
    if (paused === (m.paused_at !== null)) continue;
    await tx.query('UPDATE members SET paused_at = $3 WHERE project_id = $1 AND user_id = $2', [m.project_id, m.user_id, paused ? new Date() : null]);
    await recordActivity(tx, m.project_id, null, paused ? 'member.paused' : 'member.resumed', { userId: m.user_id, role: m.role, maxCollaborators: limits.maxCollaborators });
    await emit(tx, paused ? 'member.removed' : 'member.added', { projectId: m.project_id, userId: m.user_id, role: m.role, reason: paused ? 'paused' : 'resumed' });
  }
}
