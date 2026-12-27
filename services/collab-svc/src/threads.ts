import { randomUUID } from 'node:crypto';
import { authorize, forbidden, inTransaction, notFound, validationFailed, type AuthUser, type Queryable } from '@housevision/shared';
import { active, CAN_COMMENT, emit, idempotent, remember, type Deps } from './core.js';

export interface Anchor { floor: number; x: number; y: number; elementId?: string; view?: 'plan' | '3d' }
export interface Filter { designId?: string; status?: 'open' | 'resolved'; author?: string; floor?: number }

interface ThreadRow {
  id: string; project_id: string; design_id: string; anchor: Anchor; status: 'open' | 'resolved'; created_by: string; created_at: Date;
  resolved_by: string | null; resolved_at: Date | null; last_activity_at: Date;
  comments: { id: string; author_id: string; body: string; mentions: string[]; created_at: string }[];
}

const view = (t: ThreadRow) => ({
  id: t.id, projectId: t.project_id, designId: t.design_id, anchor: t.anchor, status: t.status, createdBy: t.created_by,
  createdAt: t.created_at.toISOString(), resolvedBy: t.resolved_by, resolvedAt: t.resolved_at?.toISOString() ?? null,
  lastActivityAt: t.last_activity_at.toISOString(),
  comments: t.comments.map(c => ({ id: c.id, authorId: c.author_id, body: c.body, mentions: c.mentions, createdAt: new Date(c.created_at).toISOString() })),
});
export type ThreadView = ReturnType<typeof view>;

const SELECT = `
  SELECT t.*, coalesce((SELECT json_agg(json_build_object('id', c.id, 'author_id', c.author_id, 'body', c.body, 'mentions', c.mentions, 'created_at', c.created_at) ORDER BY c.created_at, c.id)
                        FROM comments c WHERE c.thread_id = t.id), '[]') AS comments
  FROM threads t`;
const MAX_THREADS = 500;

/** The start of a comment for notifications: one line, at most 200 characters. */
const excerpt = (body: string) => { const one = body.replace(/\s+/g, ' ').trim(); return one.length > 200 ? one.slice(0, 199) + '…' : one; };

export class ThreadService {
  constructor(private readonly d: Deps) {}

  private async row(db: Queryable, id: string) {
    const { rows } = await db.query<ThreadRow>(`${SELECT} WHERE t.id = $1`, [id]);
    if (!rows[0]) throw notFound('thread not found');
    return rows[0];
  }

  /** FR-COL-23: only members can be mentioned, so a notification never tells an outsider about the project. */
  private async checkMentions(projectId: string, mentions: string[], token: string) {
    if (!mentions.length) return;
    const members = new Set((await this.d.upstream.members(projectId, token)).map(m => m.userId));
    const outside = mentions.filter(m => !members.has(m));
    if (outside.length) throw validationFailed(outside.map(id => ({ path: '/mentions', message: `${id} is not a member of this project` })), 'only project members can be mentioned');
  }

  /** FR-COL-25: by design, status, author (started or replied) and floor; newest activity first. */
  async list(projectId: string, token: string, f: Filter) {
    await this.d.membership.read(projectId, token);
    const where = ['t.project_id = $1'], args: unknown[] = [projectId];
    const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
    if (f.designId) add('t.design_id = ?', f.designId);
    if (f.status) add('t.status = ?', f.status);
    if (f.floor !== undefined) add('t.floor = ?', f.floor);
    if (f.author) add('EXISTS (SELECT 1 FROM comments c WHERE c.thread_id = t.id AND c.author_id = ?)', f.author); // the first comment is the starter's
    const { rows } = await this.d.pool.query<ThreadRow>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY t.last_activity_at DESC, t.id DESC LIMIT ${MAX_THREADS}`, args);
    return { items: rows.map(view) };
  }

  /** FR-COL-21. The design must belong to the project; design-svc answers that with the caller's token. */
  async create(user: AuthUser, token: string, projectId: string, b: { designId: string; anchor: Anchor; body: string; mentions?: string[] }, key: string): Promise<ThreadView> {
    active(authorize(await this.d.membership.get(projectId, token), { roles: CAN_COMMENT }));
    const prior = await idempotent<ThreadView>(this.d.pool, user.userId, key);
    if (prior) return prior;
    const design = await this.d.upstream.design(b.designId, token);
    if (design.projectId !== projectId) throw notFound('design not found in this project');
    const mentions = [...new Set(b.mentions ?? [])].filter(m => m !== user.userId);
    await this.checkMentions(projectId, mentions, token);
    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<ThreadView>(tx, user.userId, key);
      if (again) return again;
      const id = randomUUID(), commentId = randomUUID();
      await tx.query('INSERT INTO threads (id, project_id, design_id, anchor, floor, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, projectId, b.designId, JSON.stringify(b.anchor), b.anchor.floor, user.userId]);
      await tx.query('INSERT INTO comments (id, thread_id, author_id, body, mentions) VALUES ($1, $2, $3, $4, $5)', [commentId, id, user.userId, b.body, mentions]);
      await emit(tx, 'comment.added', {
        projectId, designId: b.designId, threadId: id, commentId, authorId: user.userId, mentions, reply: false, participants: [], excerpt: excerpt(b.body),
      }, user.userId);
      const out = view(await this.row(tx, id));
      await remember(tx, user.userId, key, out);
      return out;
    });
  }

  /** FR-COL-22. Replying to a resolved thread reopens it: the discussion is live again. */
  async reply(user: AuthUser, token: string, threadId: string, b: { body: string; mentions?: string[] }): Promise<ThreadView> {
    const t = await this.row(this.d.pool, threadId);
    active(authorize(await this.d.membership.get(t.project_id, token), { roles: CAN_COMMENT }));
    const mentions = [...new Set(b.mentions ?? [])].filter(m => m !== user.userId);
    await this.checkMentions(t.project_id, mentions, token);
    return inTransaction(this.d.pool, async tx => {
      const commentId = randomUUID();
      await tx.query('INSERT INTO comments (id, thread_id, author_id, body, mentions) VALUES ($1, $2, $3, $4, $5)', [commentId, threadId, user.userId, b.body, mentions]);
      await tx.query(`UPDATE threads SET last_activity_at = now(), status = 'open', resolved_by = NULL, resolved_at = NULL WHERE id = $1`, [threadId]);
      // Everyone who wrote in the thread before, so they hear about the reply (ADR-029); the author is left out.
      const { rows: earlier } = await tx.query<{ author_id: string }>(
        'SELECT author_id FROM comments WHERE thread_id = $1 AND author_id <> $2 GROUP BY author_id ORDER BY min(created_at) LIMIT 200', [threadId, user.userId]);
      await emit(tx, 'comment.added', {
        projectId: t.project_id, designId: t.design_id, threadId, commentId, authorId: user.userId, mentions, reply: true,
        participants: earlier.map(r => r.author_id), excerpt: excerpt(b.body),
      }, user.userId);
      return view(await this.row(tx, threadId));
    });
  }

  /** FR-COL-24: the thread's author or the Owner (ROLES.md note 6). */
  async setStatus(user: AuthUser, token: string, threadId: string, status: 'open' | 'resolved'): Promise<ThreadView> {
    const t = await this.row(this.d.pool, threadId);
    const m = active(await this.d.membership.get(t.project_id, token));
    if (m.role !== 'owner' && t.created_by !== user.userId) throw forbidden('only the person who started the thread, or the Owner, can resolve or reopen it');
    await this.d.pool.query(
      `UPDATE threads SET status = $2, resolved_by = CASE WHEN $2 = 'resolved' THEN $3::uuid END, resolved_at = CASE WHEN $2 = 'resolved' THEN now() END,
              last_activity_at = now() WHERE id = $1 AND status <> $2`, [threadId, status, user.userId]);
    return view(await this.row(this.d.pool, threadId));
  }
}
