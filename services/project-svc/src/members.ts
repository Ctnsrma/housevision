import { randomUUID } from 'node:crypto';
import {
  inTransaction, conflict, notFound, forbidden, ProblemError, newOpaqueToken, hashToken, type AuthUser, type Queryable,
} from '@housevision/shared';
import {
  access, recordActivity, emit, limitsFor, displayName, sendMail, roleFitsAccount,
  type Deps, type Role, type InvitableRole,
} from './core.js';
import { reconcile } from './plan-limits.js';

interface MemberRow { user_id: string; role: Role; joined_at: Date; display_name: string | null; paused_at: Date | null }
/** paused: no access while the Owner's plan allows fewer collaborators (FR-BIL-18). */
const memberView = (m: MemberRow) => ({ userId: m.user_id, displayName: m.display_name, role: m.role, joinedAt: m.joined_at.toISOString(), paused: m.paused_at !== null });

interface InvitationRow {
  id: string; project_id: string; email: string; role: InvitableRole; invited_by: string; created_at: Date; expires_at: Date;
}
const invitationView = (i: InvitationRow) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at.toISOString(), createdAt: i.created_at.toISOString() });
const PENDING = 'accepted_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL';

export class MembersService {
  constructor(private readonly d: Deps) {}

  async list(user: AuthUser, projectId: string) {
    await access(this.d.pool, projectId, user.userId);
    const { rows } = await this.d.pool.query<MemberRow>(
      `SELECT m.user_id, m.role, m.joined_at, m.paused_at, d.display_name FROM members m LEFT JOIN user_directory d ON d.user_id = m.user_id
       WHERE m.project_id = $1 ORDER BY (m.role = 'owner') DESC, m.joined_at`, [projectId]);
    return rows.map(memberView);
  }

  /** FR-COL-01, 04, 11. A new invitation to the same email replaces the pending one. */
  async invite(user: AuthUser, projectId: string, emailIn: string, role: InvitableRole) {
    const email = emailIn.trim().toLowerCase();
    const { invitation, token, projectName } = await inTransaction(this.d.pool, async tx => {
      const a = await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, lock: true });
      const existing = await tx.query(
        'SELECT 1 FROM members m JOIN user_directory d ON d.user_id = m.user_id WHERE m.project_id = $1 AND d.email = $2', [projectId, email]);
      if (existing.rowCount) throw conflict('this person is already a member');
      await tx.query(`UPDATE invitations SET cancelled_at = now() WHERE project_id = $1 AND email = $2 AND ${PENDING}`, [projectId, email]);
      await this.assertCollaboratorQuota(tx, projectId, a.project.owner_id);
      const token = newOpaqueToken();
      const { rows } = await tx.query<InvitationRow>(
        `INSERT INTO invitations (id, project_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + ($7 || ' days')::interval) RETURNING *`,
        [randomUUID(), projectId, email, role, hashToken(token), user.userId, String(this.d.invitationTtlDays)]);
      await recordActivity(tx, projectId, user.userId, 'invitation.sent', { email, role });
      return { invitation: rows[0], token, projectName: a.project.name };
    });
    const inviter = (await displayName(this.d.pool, user.userId)) ?? 'A HouseVision user';
    await sendMail(this.d, {
      to: email,
      subject: `${inviter} invited you to "${projectName}" on HouseVision`,
      text: `${inviter} invited you to join the project "${projectName}" as ${role}.\n\nAccept or decline here:\n${this.d.appBaseUrl}/invitations/accept?token=${token}\n\nThe invitation expires in ${this.d.invitationTtlDays} days. New to HouseVision? You can sign up from the same link.`,
    });
    return invitationView(invitation);
  }

  async listInvitations(user: AuthUser, projectId: string) {
    await access(this.d.pool, projectId, user.userId, { roles: ['owner'] });
    const { rows } = await this.d.pool.query<InvitationRow>(
      `SELECT * FROM invitations WHERE project_id = $1 AND ${PENDING} AND expires_at > now() ORDER BY created_at DESC`, [projectId]);
    return rows.map(invitationView);
  }

  /** FR-COL-06. */
  async cancelInvitation(user: AuthUser, projectId: string, invitationId: string) {
    await inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'] });
      const r = await tx.query(`UPDATE invitations SET cancelled_at = now() WHERE id = $1 AND project_id = $2 AND ${PENDING} RETURNING email`, [invitationId, projectId]);
      if (!r.rowCount) throw notFound('invitation not found');
      await recordActivity(tx, projectId, user.userId, 'invitation.cancelled', { email: r.rows[0].email });
    });
  }

  /** Public preview for the accept page; reveals only what the invitee already received by email. */
  async preview(token: string) {
    const { rows } = await this.d.pool.query<{ name: string; role: InvitableRole; expires_at: Date; inviter: string | null }>(
      `SELECT p.name, i.role, i.expires_at, d.display_name AS inviter FROM invitations i
       JOIN projects p ON p.id = i.project_id LEFT JOIN user_directory d ON d.user_id = i.invited_by
       WHERE i.token_hash = $1 AND i.${PENDING.replaceAll(' AND ', ' AND i.')} AND i.expires_at > now() AND p.deleted_at IS NULL`, [hashToken(token)]);
    if (!rows[0]) throw notFound('invitation not found or expired');
    return { projectName: rows[0].name, invitedBy: rows[0].inviter, role: rows[0].role, expiresAt: rows[0].expires_at.toISOString() };
  }

  /** FR-COL-03, 05, 10. Possession of the emailed token is the proof of invitation. */
  async accept(user: AuthUser, token: string) {
    return inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<InvitationRow>(
        `SELECT * FROM invitations WHERE token_hash = $1 AND ${PENDING} AND expires_at > now() FOR UPDATE`, [hashToken(token)]);
      const inv = rows[0];
      if (!inv) throw notFound('invitation not found or expired');
      const p = await tx.query<{ deleted_at: Date | null; archived_at: Date | null; owner_id: string }>(
        'SELECT deleted_at, archived_at, owner_id FROM projects WHERE id = $1 FOR UPDATE', [inv.project_id]);
      if (!p.rows[0] || p.rows[0].deleted_at || p.rows[0].archived_at) throw conflict('this project is no longer accepting members');
      // The invitation was within the limit when sent; the Owner's plan may have shrunk since (FR-BIL-18).
      const limits = await limitsFor(tx, p.rows[0].owner_id, this.d.defaultLimits);
      const { rows: [c] } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM members WHERE project_id = $1 AND role <> 'owner'`, [inv.project_id]);
      if (c.n >= limits.maxCollaborators)
        throw new ProblemError(409, 'plan-limit', 'Plan limit reached', "the project Owner's plan has no room for another collaborator right now");
      if (!roleFitsAccount(inv.role, user.accountType))
        throw new ProblemError(409, 'account-type', 'Account type does not match', `the ${inv.role} role needs a ${inv.role} account (FR-COL-10)`);
      const ins = await tx.query<MemberRow>(
        `INSERT INTO members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING user_id, role, joined_at, paused_at, NULL::text AS display_name`,
        [inv.project_id, user.userId, inv.role]);
      if (!ins.rowCount) throw conflict('you are already a member of this project');
      await tx.query('UPDATE invitations SET accepted_at = now(), accepted_by = $2 WHERE id = $1', [inv.id, user.userId]);
      await recordActivity(tx, inv.project_id, user.userId, 'member.joined', { role: inv.role });
      await emit(tx, 'member.added', { projectId: inv.project_id, userId: user.userId, role: inv.role }, user.userId);
      return { projectId: inv.project_id, ...memberView({ ...ins.rows[0], display_name: await displayName(tx, user.userId) }) };
    });
  }

  /** FR-COL-05. Idempotent; unknown tokens are ignored (no oracle). */
  async decline(token: string) {
    await inTransaction(this.d.pool, async tx => {
      const r = await tx.query<{ project_id: string; email: string }>(
        `UPDATE invitations SET declined_at = now() WHERE token_hash = $1 AND ${PENDING} RETURNING project_id, email`, [hashToken(token)]);
      if (r.rowCount) await recordActivity(tx, r.rows[0].project_id, null, 'invitation.declined', { email: r.rows[0].email });
    });
  }

  /** FR-COL-07, 10. The Owner role only moves through ownership transfer. */
  async changeRole(user: AuthUser, projectId: string, memberId: string, role: InvitableRole) {
    return inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, lock: true });
      const m = await this.member(tx, projectId, memberId);
      if (m.role === 'owner') throw conflict('use ownership transfer to change the Owner');
      if (m.role === role) return memberView(m);
      const acct = await tx.query<{ account_type: string | null }>('SELECT account_type FROM user_directory WHERE user_id = $1', [memberId]);
      if (!roleFitsAccount(role, acct.rows[0]?.account_type))
        throw new ProblemError(409, 'account-type', 'Account type does not match', `the ${role} role needs a ${role} account (FR-COL-10)`);
      await tx.query('UPDATE members SET role = $3 WHERE project_id = $1 AND user_id = $2', [projectId, memberId, role]);
      await recordActivity(tx, projectId, user.userId, 'member.role_changed', { userId: memberId, from: m.role, to: role });
      await emit(tx, 'member.role_changed', { projectId, userId: memberId, role, previousRole: m.role }, user.userId);
      return memberView({ ...m, role });
    });
  }

  /** FR-COL-08 (Owner removes) and FR-COL-09 (member leaves). Access ends at once (ADR-003). */
  async remove(user: AuthUser, projectId: string, memberId: string) {
    await inTransaction(this.d.pool, async tx => {
      const self = memberId === user.userId;
      const a = await access(tx, projectId, user.userId, { roles: self ? undefined : ['owner'], lock: true });
      if (a.state === 'trashed') throw conflict('project is in trash');
      const m = await this.member(tx, projectId, memberId);
      if (m.role === 'owner') throw conflict(self ? 'transfer ownership before leaving (FR-PRJ-22)' : 'the Owner cannot be removed');
      await tx.query('DELETE FROM members WHERE project_id = $1 AND user_id = $2', [projectId, memberId]);
      await tx.query('DELETE FROM ownership_offers WHERE project_id = $1 AND to_user_id = $2', [projectId, memberId]);
      await recordActivity(tx, projectId, user.userId, self ? 'member.left' : 'member.removed', { userId: memberId, role: m.role });
      await emit(tx, 'member.removed', { projectId, userId: memberId, role: m.role }, user.userId);
      if (!m.paused_at) await reconcile(tx, this.d, a.project.owner_id); // a free place may resume a paused collaborator
    });
  }

  /** FR-PRJ-21: offer; nothing changes until the member accepts. */
  async offerOwnership(user: AuthUser, projectId: string, toUserId: string) {
    await inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, lock: true });
      if (toUserId === user.userId) throw conflict('you already own this project');
      await this.member(tx, projectId, toUserId);
      await tx.query(
        `INSERT INTO ownership_offers (project_id, to_user_id, offered_by) VALUES ($1, $2, $3)
         ON CONFLICT (project_id) DO UPDATE SET to_user_id = EXCLUDED.to_user_id, offered_by = EXCLUDED.offered_by, created_at = now()`,
        [projectId, toUserId, user.userId]);
      await recordActivity(tx, projectId, user.userId, 'ownership.offered', { userId: toUserId });
    });
  }

  async withdrawOwnershipOffer(user: AuthUser, projectId: string) {
    await inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'] });
      const r = await tx.query('DELETE FROM ownership_offers WHERE project_id = $1', [projectId]);
      if (!r.rowCount) throw notFound('no pending ownership offer');
      await recordActivity(tx, projectId, user.userId, 'ownership.offer_withdrawn');
    });
  }

  /** FR-PRJ-21, 22: atomic swap; the previous Owner stays on as Viewer. */
  async acceptOwnership(user: AuthUser, projectId: string) {
    await inTransaction(this.d.pool, async tx => {
      const a = await access(tx, projectId, user.userId, { writable: true, lock: true });
      const offer = await tx.query<{ to_user_id: string }>('SELECT to_user_id FROM ownership_offers WHERE project_id = $1', [projectId]);
      if (offer.rows[0]?.to_user_id !== user.userId) throw forbidden('no ownership offer for you on this project');
      const oldOwner = a.project.owner_id;
      await tx.query(`UPDATE members SET role = 'viewer' WHERE project_id = $1 AND user_id = $2`, [projectId, oldOwner]);
      await tx.query(`UPDATE members SET role = 'owner' WHERE project_id = $1 AND user_id = $2`, [projectId, user.userId]);
      await tx.query('UPDATE projects SET owner_id = $2, updated_at = now() WHERE id = $1', [projectId, user.userId]);
      await tx.query('DELETE FROM ownership_offers WHERE project_id = $1', [projectId]);
      await recordActivity(tx, projectId, user.userId, 'ownership.transferred', { from: oldOwner, to: user.userId });
      await emit(tx, 'member.role_changed', { projectId, userId: oldOwner, role: 'viewer', previousRole: 'owner' }, user.userId);
      await emit(tx, 'member.role_changed', { projectId, userId: user.userId, role: 'owner', previousRole: a.role }, user.userId);
      // The project now counts against the new Owner's plan (FR-BIL-03) and no longer against the old one's.
      await reconcile(tx, this.d, user.userId);
      await reconcile(tx, this.d, oldOwner);
    });
  }

  /** Read model: user.registered / user.updated (HLD 3). */
  async applyUserEvent(tx: Queryable, type: string, data: { userId: string; email?: string; displayName?: string; accountType?: string }) {
    if (type === 'user.registered') {
      await tx.query(
        `INSERT INTO user_directory (user_id, email, display_name, account_type) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email,
           display_name = COALESCE(user_directory.display_name, EXCLUDED.display_name),
           account_type = EXCLUDED.account_type, updated_at = now()`,
        [data.userId, data.email?.toLowerCase() ?? null, data.displayName ?? null, data.accountType ?? null]);
    } else if (type === 'user.updated') {
      await tx.query(
        `INSERT INTO user_directory (user_id, display_name) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = now()`,
        [data.userId, data.displayName ?? null]);
    }
  }

  private async member(tx: Queryable, projectId: string, userId: string): Promise<MemberRow> {
    const { rows } = await tx.query<MemberRow>(
      `SELECT m.user_id, m.role, m.joined_at, m.paused_at, d.display_name FROM members m LEFT JOIN user_directory d ON d.user_id = m.user_id
       WHERE m.project_id = $1 AND m.user_id = $2`, [projectId, userId]);
    if (!rows[0]) throw notFound('member not found');
    return rows[0];
  }

  /** FR-COL-11: collaborators = members other than the Owner + pending invitations, under the Owner's plan (FR-BIL-03). */
  private async assertCollaboratorQuota(tx: Queryable, projectId: string, ownerId: string) {
    const limits = await limitsFor(tx, ownerId, this.d.defaultLimits);
    const { rows } = await tx.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM members WHERE project_id = $1 AND role <> 'owner')
            + (SELECT count(*) FROM invitations WHERE project_id = $1 AND ${PENDING} AND expires_at > now()) AS n`, [projectId]);
    if (Number(rows[0].n) >= limits.maxCollaborators)
      throw new ProblemError(409, 'plan-limit', 'Plan limit reached',
        limits.maxCollaborators === 0 ? 'your plan does not include collaborators' : `your plan allows ${limits.maxCollaborators} collaborators per project`);
  }
}
