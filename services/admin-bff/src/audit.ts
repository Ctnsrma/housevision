import type { EventEnvelope } from '@housevision/contracts';
import { badRequest, forbidden, type AuthUser, type PlatformRole, type Queryable } from '@housevision/shared';

export type Area = 'content' | 'users' | 'billing';

/** Which admin sees which part of the log: each sees the area of their duty (ROLES Matrix 4); the Super Admin sees all. */
const AREAS: Partial<Record<PlatformRole, Area[]>> = {
  super_admin: ['content', 'users', 'billing'], content_admin: ['content'], support: ['users'], finance: ['billing'],
};
export const areasFor = (u: AuthUser): Area[] => [...new Set(u.roles.flatMap(r => AREAS[r] ?? []))];
export const ADMIN_ROLES: PlatformRole[] = ['support', 'content_admin', 'finance', 'super_admin'];

const BILLING_ACTIONS = new Set(['plan.updated', 'subscription.granted', 'payment.refunded']);
const areaOf = (action: string): Area => (BILLING_ACTIONS.has(action) ? 'billing' : action.startsWith('user.') ? 'users' : 'content');

interface ActionData {
  action: string; target: { type: string; id: string; label?: string }; summary: string; reason?: string;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}
interface UserData { userId: string; email?: string; displayName?: string }

export interface AuditEntry {
  id: string; at: string; producer: string; action: string; area: Area;
  actor: { id: string; name: string | null; email: string | null };
  target: { type: string; id: string; label: string | null };
  summary: string; reason: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}

interface Row {
  event_id: string; seq: string; occurred_at: Date; producer: string; actor_id: string; action: string; area: Area; target_type: string; target_id: string;
  target_label: string | null; summary: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
  actor_name: string | null; actor_email: string | null;
}
const toEntry = (r: Row): AuditEntry => ({
  id: r.event_id, at: r.occurred_at.toISOString(), producer: r.producer, action: r.action, area: r.area,
  actor: { id: r.actor_id, name: r.actor_name, email: r.actor_email },
  target: { type: r.target_type, id: r.target_id, label: r.target_label },
  summary: r.summary, reason: r.reason, before: r.before, after: r.after,
});

/** Position in the log: time, then the order entries were recorded in, for actions in the same millisecond. */
const encodeCursor = (at: Date, seq: string) => Buffer.from(`${at.toISOString()}|${seq}`).toString('base64url');
function decodeCursor(c: string): { at: Date; seq: string } {
  const [iso, seq] = Buffer.from(c, 'base64url').toString().split('|');
  const at = new Date(iso ?? '');
  if (Number.isNaN(at.getTime()) || !/^\d{1,19}$/.test(seq ?? '')) throw badRequest('invalid cursor');
  return { at, seq };
}

export interface ListQuery { area?: Area; targetId?: string; cursor?: string; limit: number }

export class AuditLog {
  constructor(private readonly db: Queryable) {}

  /** Consumer side: one call per event, inside the idempotent handler's transaction. */
  async apply(tx: Queryable, evt: EventEnvelope): Promise<void> {
    if (evt.type === 'admin.action') {
      const d = evt.data as unknown as ActionData;
      if (!evt.actor) throw new Error('admin.action without an actor');
      await tx.query(
        `INSERT INTO audit_log (event_id, occurred_at, producer, actor_id, action, area, target_type, target_id, target_label, summary, reason, before, after)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (event_id) DO NOTHING`,
        [evt.id, evt.occurredAt, evt.producer, evt.actor.userId, d.action, areaOf(d.action), d.target.type, d.target.id, d.target.label ?? null,
          d.summary, d.reason ?? null, d.before && JSON.stringify(d.before), d.after && JSON.stringify(d.after)]);
    } else if (evt.type === 'user.registered' || evt.type === 'user.updated') {
      const d = evt.data as unknown as UserData;
      await tx.query(
        `INSERT INTO user_directory (user_id, email, name) VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET email = coalesce(EXCLUDED.email, user_directory.email),
           name = coalesce(EXCLUDED.name, user_directory.name), updated_at = now()`,
        [d.userId, d.email ?? null, d.displayName ?? null]);
    }
  }

  /** Newest first, limited to the areas the caller's roles cover. */
  async list(user: AuthUser, q: ListQuery): Promise<{ items: AuditEntry[]; nextCursor: string | null }> {
    const allowed = areasFor(user);
    if (!allowed.length) throw forbidden('no part of the audit log belongs to your role');
    if (q.area && !allowed.includes(q.area)) throw forbidden(`the ${q.area} part of the audit log is not for your role`);
    const areas = q.area ? [q.area] : allowed;
    const c = q.cursor ? decodeCursor(q.cursor) : null;
    const { rows } = await this.db.query<Row>(
      `SELECT a.*, d.name AS actor_name, d.email AS actor_email FROM audit_log a LEFT JOIN user_directory d ON d.user_id = a.actor_id
       WHERE a.area = ANY($1) AND ($2::text IS NULL OR a.target_id = $2)
         AND ($3::timestamptz IS NULL OR (a.occurred_at, a.seq) < ($3, $4::bigint))
       ORDER BY a.occurred_at DESC, a.seq DESC LIMIT $5`,
      [areas, q.targetId ?? null, c?.at ?? null, c?.seq ?? null, q.limit + 1]);
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit).map(toEntry);
    const last = rows[q.limit - 1];
    return { items, nextCursor: more && last ? encodeCursor(last.occurred_at, last.seq) : null };
  }
}
