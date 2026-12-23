import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  inTransaction, enqueueEvent, enqueueAdminAction, getCorrelationId, badRequest, unauthorized, forbidden, notFound, conflict, tooManyRequests, validationFailed,
  type Queryable, type TxPool, type Logger, type AccountType, type PlatformRole, type AuthUser,
} from '@housevision/shared';
import { hashPassword, verifyPassword, isCommonPassword } from './passwords.js';
import { newOpaqueToken, hashToken, type Signer } from './tokens.js';
import type { Mailer, Mail } from '@housevision/shared';
import { templates } from './emails.js';
import {
  base32Encode, hashRecoveryCode, newRecoveryCode, newSecret, otpauthUrl, verifyTotp, RECOVERY_CODES, type SecretBox,
} from './totp.js';

export const ACCEPTED_MESSAGE = 'If the details are valid, we have sent an email with the next step.';
/** FR-IDN-12: one message for unknown email, wrong password, locked or deactivated account. */
export const LOGIN_FAILED = 'Email or password is incorrect, or the account is temporarily locked.';
const MAX_FAILED_LOGINS = 5; // FR-IDN-13
const LOCK_MINUTES = 15; // FR-IDN-13
const VERIFY_TTL_HOURS = 24; // FR-IDN-03
const RESET_TTL_MINUTES = 30; // FR-IDN-19
const RESEND_PER_HOUR = 3; // FR-IDN-04
const CHALLENGE_TTL_SEC = 300; // the second sign-in step must follow within 5 minutes
const CHALLENGE_ATTEMPTS = 5;
/** One message for a wrong, reused or late code (as FR-IDN-12 does for passwords). */
export const TWO_FACTOR_FAILED = 'That code did not work, or the sign-in took too long. Check the code, or start again.';
/** Admin roles are active only in a session that passed two-factor (FR-ADM-02, ADR-024). */
const activeRoles = (roles: PlatformRole[], twoFactor: boolean): PlatformRole[] => (twoFactor ? roles : roles.filter(r => r === 'user'));
const isAdminRole = (r: PlatformRole) => r !== 'user';

export interface IdentityDeps {
  pool: TxPool & Queryable;
  signer: Signer;
  mailer: Mailer;
  logger: Logger;
  scryptN: number;
  refreshTtlDays: number;
  appBaseUrl: string;
  /** Seals two-factor secrets at rest (TWO_FACTOR_KEY). */
  secrets: SecretBox;
  /** Milliseconds; injected so tests can move to the next 30-second code. */
  clock?: () => number;
}

/** The password was right and the account has two-factor on: the code completes the sign-in. */
export interface TwoFactorChallenge { twoFactorRequired: true; challenge: string; expiresIn: number }
export interface TwoFactorStatus { enabled: boolean; required: boolean; sessionVerified: boolean; recoveryCodesLeft: number }

export interface TokenPair {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: string;
}

export interface UserView {
  id: string; name: string; email: string; emailVerified: boolean; phone: string | null;
  accountType: AccountType; roles: PlatformRole[]; createdAt: string;
}

interface UserRow {
  id: string; email: string; name: string; phone: string | null; password_hash: string; account_type: AccountType;
  roles: PlatformRole[]; email_verified_at: Date | null; failed_logins: number; locked_until: Date | null;
  deactivated_at: Date | null; created_at: Date;
  two_factor_secret: string | null; two_factor_pending: string | null; two_factor_enabled_at: Date | null; two_factor_last_step: string | null;
}

type Ctx = { userAgent?: string };
const normEmail = (e: string) => e.trim().toLowerCase();
const ua = (ctx: Ctx) => ctx.userAgent?.slice(0, 200) ?? null;

export class IdentityService {
  private dummyHash?: Promise<string>;

  constructor(private readonly d: IdentityDeps) {}

  // ---------- registration & verification ----------

  /** FR-IDN-01,05,06,07,08; NFR-PRIV-04. Same outcome whether or not the email exists. */
  async register(input: { name: string; email: string; password: string; accountType: AccountType }, ctx: Ctx = {}): Promise<void> {
    this.assertPasswordAllowed(input.password, '/password');
    const email = normEmail(input.email);
    const passwordHash = await hashPassword(input.password, this.d.scryptN); // always, so timing does not reveal existence
    const mail = await inTransaction(this.d.pool, async tx => {
      const existing = await tx.query('SELECT 1 FROM users WHERE email = $1', [email]);
      if (existing.rowCount) return { to: email, ...templates.alreadyRegistered(`${this.d.appBaseUrl}/login`) };
      const userId = randomUUID();
      await tx.query(
        `INSERT INTO users (id, email, name, password_hash, account_type, terms_accepted_at) VALUES ($1, $2, $3, $4, $5, now())`,
        [userId, email, input.name.trim(), passwordHash, input.accountType]);
      const token = await this.issueOneTimeToken(tx, userId, 'verify_email', `${VERIFY_TTL_HOURS} hours`);
      await enqueueEvent(tx, this.event('user.registered', { userId, email, displayName: input.name.trim(), accountType: input.accountType }, userId));
      await this.securityEvent(tx, userId, 'registered', ctx);
      return { to: email, ...templates.verify(input.name.trim(), `${this.d.appBaseUrl}/verify-email?token=${token}`) };
    });
    await this.sendMail(mail);
  }

  /** FR-IDN-02,03: single-use, 24 h. */
  async verifyEmail(token: string): Promise<void> {
    await inTransaction(this.d.pool, async tx => {
      const userId = await this.consumeOneTimeToken(tx, token, 'verify_email');
      await tx.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1', [userId]);
      await this.securityEvent(tx, userId, 'email_verified', {});
    });
  }

  /** FR-IDN-04: at most 3 links per hour. */
  async resendVerification(user: AuthUser): Promise<void> {
    const mail = await inTransaction(this.d.pool, async tx => {
      const u = await this.userById(tx, user.userId, true);
      if (u.email_verified_at) return undefined;
      const recent = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM one_time_tokens WHERE user_id = $1 AND purpose = 'verify_email' AND created_at > now() - interval '1 hour'`,
        [u.id]);
      if (recent.rows[0].n >= RESEND_PER_HOUR) throw tooManyRequests('verification email limit reached; try again later');
      const token = await this.issueOneTimeToken(tx, u.id, 'verify_email', `${VERIFY_TTL_HOURS} hours`);
      return { to: u.email, ...templates.verify(u.name, `${this.d.appBaseUrl}/verify-email?token=${token}`) };
    });
    if (mail) await this.sendMail(mail);
  }

  // ---------- login & sessions ----------

  /** FR-IDN-10,12,13,14. */
  async login(input: { email: string; password: string }, ctx: Ctx = {}): Promise<TokenPair | TwoFactorChallenge> {
    const email = normEmail(input.email);
    const { rows } = await this.d.pool.query<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
    const u = rows[0];
    if (!u) {
      await verifyPassword(input.password, await this.getDummyHash()); // equalise timing
      throw unauthorized(LOGIN_FAILED);
    }
    const ok = await verifyPassword(input.password, u.password_hash);
    if (u.deactivated_at || (u.locked_until && u.locked_until > new Date())) throw unauthorized(LOGIN_FAILED);
    if (!ok) {
      await inTransaction(this.d.pool, tx => this.recordFailure(tx, u.id, 'login_failed', ctx));
      throw unauthorized(LOGIN_FAILED);
    }
    if (u.two_factor_enabled_at) {
      const challenge = newOpaqueToken();
      await this.d.pool.query(
        `INSERT INTO login_challenges (token_hash, user_id, user_agent, expires_at) VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)`,
        [hashToken(challenge), u.id, ua(ctx), String(CHALLENGE_TTL_SEC)]);
      return { twoFactorRequired: true, challenge, expiresIn: CHALLENGE_TTL_SEC };
    }
    return inTransaction(this.d.pool, async tx => {
      await tx.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
      await this.securityEvent(tx, u.id, 'login', ctx);
      return this.createSession(tx, u, ctx);
    });
  }

  /**
   * Second sign-in step (FR-IDN-21): a code from the authenticator app, or an unused recovery code. Wrong codes count
   * towards the account lock like wrong passwords (FR-IDN-13), and a challenge allows only a few tries.
   */
  async completeTwoFactorLogin(challenge: string, code: string, ctx: Ctx = {}): Promise<TokenPair> {
    const out = await inTransaction(this.d.pool, async tx => {
      const { rows: [c] } = await tx.query<{ user_id: string; attempts: number; expires_at: Date; used_at: Date | null }>(
        'SELECT user_id, attempts, expires_at, used_at FROM login_challenges WHERE token_hash = $1 FOR UPDATE', [hashToken(challenge)]);
      if (!c || c.used_at || c.expires_at <= new Date() || c.attempts >= CHALLENGE_ATTEMPTS) return undefined;
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [c.user_id]);
      if (!u.two_factor_enabled_at || u.deactivated_at || (u.locked_until && u.locked_until > new Date())) return undefined;
      const used = await this.matchCode(tx, u, code);
      if (!used) {
        await tx.query('UPDATE login_challenges SET attempts = attempts + 1 WHERE token_hash = $1', [hashToken(challenge)]);
        await this.recordFailure(tx, u.id, 'two_factor_failed', ctx);
        return null;
      }
      await tx.query('UPDATE login_challenges SET used_at = now() WHERE token_hash = $1', [hashToken(challenge)]);
      await tx.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
      if (used === 'recovery') await this.securityEvent(tx, u.id, 'recovery_code_used', ctx);
      await this.securityEvent(tx, u.id, 'login', ctx);
      return this.createSession(tx, u, ctx, true);
    });
    if (!out) throw unauthorized(TWO_FACTOR_FAILED);
    return out;
  }

  /** NFR-SEC-05: rotate on use; presenting an already-rotated token revokes the session (theft signal). */
  async refresh(refreshToken: string, ctx: Ctx = {}): Promise<TokenPair> {
    const h = hashToken(refreshToken);
    const result = await inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<UserRow & { session_id: string; expires_at: Date; revoked_at: Date | null }>(
        `SELECT u.*, s.id AS session_id, s.expires_at, s.revoked_at, s.two_factor_at FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.refresh_hash = $1 FOR UPDATE OF s`, [h]);
      const s = rows[0] as (typeof rows)[0] & { two_factor_at: Date | null };
      if (!s) {
        const reused = await tx.query<{ id: string; user_id: string }>(
          'UPDATE sessions SET revoked_at = now() WHERE previous_hash = $1 AND revoked_at IS NULL RETURNING id, user_id', [h]);
        for (const r of reused.rows) await this.securityEvent(tx, r.user_id, 'refresh_reuse_detected', ctx);
        return undefined;
      }
      if (s.revoked_at || s.expires_at <= new Date() || s.deactivated_at) return undefined;
      const next = newOpaqueToken();
      await tx.query('UPDATE sessions SET previous_hash = refresh_hash, refresh_hash = $2, last_used_at = now() WHERE id = $1',
        [s.session_id, hashToken(next)]);
      return this.tokenPair(s, s.session_id, next, s.expires_at, !!s.two_factor_at);
    });
    if (!result) throw unauthorized('refresh token is invalid or expired');
    return result;
  }

  /** FR-IDN-15. */
  async logout(user: AuthUser, ctx: Ctx = {}): Promise<void> {
    await inTransaction(this.d.pool, async tx => {
      await tx.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [user.sessionId, user.userId]);
      await this.securityEvent(tx, user.userId, 'logout', ctx);
    });
  }

  /** FR-IDN-16. */
  async logoutAll(user: AuthUser, ctx: Ctx = {}): Promise<void> {
    await inTransaction(this.d.pool, async tx => {
      await this.revokeSessions(tx, user.userId);
      await this.securityEvent(tx, user.userId, 'logout', ctx);
    });
  }

  async listSessions(user: AuthUser) {
    const { rows } = await this.d.pool.query<{ id: string; user_agent: string | null; created_at: Date; last_used_at: Date; expires_at: Date }>(
      `SELECT id, user_agent, created_at, last_used_at, expires_at FROM sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`, [user.userId]);
    return rows.map(r => ({
      id: r.id, userAgent: r.user_agent, createdAt: r.created_at.toISOString(), lastUsedAt: r.last_used_at.toISOString(),
      expiresAt: r.expires_at.toISOString(), current: r.id === user.sessionId,
    }));
  }

  async revokeSession(user: AuthUser, sessionId: string, ctx: Ctx = {}): Promise<void> {
    await inTransaction(this.d.pool, async tx => {
      const r = await tx.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [sessionId, user.userId]);
      if (!r.rowCount) throw notFound('session not found'); // also for other users' sessions (no IDOR oracle)
      await this.securityEvent(tx, user.userId, 'session_revoked', ctx);
    });
  }

  // ---------- passwords ----------

  /** FR-IDN-18: always the same response. */
  async requestPasswordReset(emailIn: string): Promise<void> {
    const email = normEmail(emailIn);
    const mail = await inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<{ id: string; deactivated_at: Date | null }>('SELECT id, deactivated_at FROM users WHERE email = $1', [email]);
      const u = rows[0];
      if (!u || u.deactivated_at) return undefined;
      const token = await this.issueOneTimeToken(tx, u.id, 'reset_password', `${RESET_TTL_MINUTES} minutes`);
      return { to: email, ...templates.reset(`${this.d.appBaseUrl}/reset-password?token=${token}`) };
    });
    if (mail) await this.sendMail(mail);
  }

  /** FR-IDN-19 (single use, 30 min), FR-IDN-17 (ends every session). */
  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    this.assertPasswordAllowed(newPassword, '/newPassword');
    const hash = await hashPassword(newPassword, this.d.scryptN);
    const email = await inTransaction(this.d.pool, async tx => {
      const userId = await this.consumeOneTimeToken(tx, token, 'reset_password');
      await tx.query(`UPDATE one_time_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'reset_password' AND used_at IS NULL`, [userId]);
      const r = await tx.query<{ email: string }>(
        'UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1 RETURNING email', [userId, hash]);
      await this.revokeSessions(tx, userId);
      await this.securityEvent(tx, userId, 'password_reset', {});
      return r.rows[0].email;
    });
    await this.sendMail({ to: email, ...templates.passwordChanged() });
  }

  /** FR-IDN-20 (needs current password), FR-IDN-17 / SRS 4.1 (other sessions end). */
  async changePassword(user: AuthUser, currentPassword: string, newPassword: string, ctx: Ctx = {}): Promise<void> {
    this.assertPasswordAllowed(newPassword, '/newPassword');
    const u = await this.userById(this.d.pool, user.userId, true);
    if (!(await verifyPassword(currentPassword, u.password_hash))) throw badRequest('current password is incorrect');
    const hash = await hashPassword(newPassword, this.d.scryptN);
    await inTransaction(this.d.pool, async tx => {
      await tx.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [u.id, hash]);
      await this.revokeSessions(tx, u.id, user.sessionId);
      await this.securityEvent(tx, u.id, 'password_changed', ctx);
    });
    await this.sendMail({ to: u.email, ...templates.passwordChanged() });
  }

  // ---------- profile ----------

  async me(user: AuthUser): Promise<UserView & { twoFactor: TwoFactorStatus }> {
    const u = await this.userById(this.d.pool, user.userId, true);
    const { rows: [x] } = await this.d.pool.query<{ verified: boolean; left: number }>(
      `SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1 AND user_id = $2 AND two_factor_at IS NOT NULL) AS verified,
              (SELECT count(*)::int FROM recovery_codes WHERE user_id = $2 AND used_at IS NULL) AS left`, [user.sessionId, u.id]);
    return {
      ...toView(u),
      twoFactor: { enabled: !!u.two_factor_enabled_at, required: u.roles.some(isAdminRole), sessionVerified: x.verified, recoveryCodesLeft: x.left },
    };
  }

  // ---------- two-factor (FR-IDN-21, FR-ADM-02; ADR-024) ----------

  /** Step 1: a new secret for the authenticator app. Needs the password; nothing changes until a code confirms it. */
  async setupTwoFactor(user: AuthUser, password: string): Promise<{ secret: string; otpauthUrl: string }> {
    const u = await this.userById(this.d.pool, user.userId, true);
    if (u.two_factor_enabled_at) throw conflict('two-factor sign-in is already on');
    await this.assertPassword(u, password);
    const secret = newSecret();
    await this.d.pool.query('UPDATE users SET two_factor_pending = $2, updated_at = now() WHERE id = $1', [u.id, this.d.secrets.seal(secret)]);
    return { secret: base32Encode(secret), otpauthUrl: otpauthUrl(secret, u.email) };
  }

  /**
   * Step 2: the first code from the app turns two-factor on. Returns the recovery codes (shown once) and new tokens
   * for this session, which now counts as two-factor, so admin roles apply at once.
   */
  async enableTwoFactor(user: AuthUser, code: string, ctx: Ctx = {}): Promise<{ recoveryCodes: string[]; tokens: TokenPair }> {
    return inTransaction(this.d.pool, async tx => {
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.userId]);
      if (!u) throw notFound('user not found');
      if (u.two_factor_enabled_at) throw conflict('two-factor sign-in is already on');
      if (!u.two_factor_pending) throw conflict('start the set-up first');
      const step = verifyTotp(this.d.secrets.open(u.two_factor_pending), code.trim(), this.now(), null);
      if (step === null) throw validationFailed([{ path: '/code', message: 'is not right; check that the time on your phone is set automatically' }]);
      const { rows: [updated] } = await tx.query<UserRow>(
        `UPDATE users SET two_factor_secret = two_factor_pending, two_factor_pending = NULL, two_factor_enabled_at = now(),
           two_factor_last_step = $2, updated_at = now() WHERE id = $1 RETURNING *`, [u.id, step]);
      const recoveryCodes = await this.replaceRecoveryCodes(tx, u.id);
      await this.securityEvent(tx, u.id, 'two_factor_enabled', ctx);
      const refresh = newOpaqueToken();
      const r = await tx.query<{ expires_at: Date }>(
        `UPDATE sessions SET previous_hash = refresh_hash, refresh_hash = $3, two_factor_at = now(), last_used_at = now()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING expires_at`, [user.sessionId, u.id, hashToken(refresh)]);
      if (!r.rowCount) throw unauthorized('this session has ended; sign in again');
      return { recoveryCodes, tokens: await this.tokenPair(updated, user.sessionId, refresh, r.rows[0].expires_at, true) };
    });
  }

  /** New recovery codes replace all old ones; needs a current code from the app. */
  async regenerateRecoveryCodes(user: AuthUser, code: string, ctx: Ctx = {}): Promise<{ recoveryCodes: string[] }> {
    return inTransaction(this.d.pool, async tx => {
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.userId]);
      if (!u?.two_factor_enabled_at) throw conflict('two-factor sign-in is off');
      if ((await this.matchCode(tx, u, code, false)) !== 'totp') throw validationFailed([{ path: '/code', message: 'is not right' }]);
      const recoveryCodes = await this.replaceRecoveryCodes(tx, u.id);
      await this.securityEvent(tx, u.id, 'recovery_codes_replaced', ctx);
      return { recoveryCodes };
    });
  }

  /** Turn two-factor off: password and a code (or recovery code). Every session loses its two-factor standing. */
  async disableTwoFactor(user: AuthUser, password: string, code: string, ctx: Ctx = {}): Promise<void> {
    const u = await this.userById(this.d.pool, user.userId, true);
    if (!u.two_factor_enabled_at) throw conflict('two-factor sign-in is off');
    await this.assertPassword(u, password);
    await inTransaction(this.d.pool, async tx => {
      const { rows: [locked] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [u.id]);
      if (!(await this.matchCode(tx, locked, code))) throw validationFailed([{ path: '/code', message: 'is not right' }]);
      await this.clearTwoFactor(tx, u.id);
      await this.securityEvent(tx, u.id, 'two_factor_disabled', ctx);
    });
    await this.sendMail({ to: u.email, ...templates.twoFactorOff() });
  }

  /**
   * A Super Admin turns two-factor off for someone who lost their phone and recovery codes (ROLES Matrix 4). Their
   * sessions end; they sign in with the password and set it up again. Logged with the reason (FR-ADM-03).
   */
  async resetTwoFactor(actor: AuthUser, userId: string, reason?: string): Promise<void> {
    if (userId === actor.userId) throw conflict('turn off your own two-factor sign-in from your security settings');
    const u = await inTransaction(this.d.pool, async tx => {
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (!u) throw notFound('user not found');
      if (!u.two_factor_enabled_at) throw conflict('two-factor sign-in is already off for this account');
      await this.clearTwoFactor(tx, u.id);
      await this.revokeSessions(tx, u.id);
      await this.securityEvent(tx, u.id, 'two_factor_reset', {});
      await enqueueAdminAction(tx, {
        producer: 'identity-svc', actorId: actor.userId, action: 'user.two_factor_reset',
        target: { type: 'user', id: u.id, label: u.email }, summary: `Turned off two-factor sign-in for ${u.email}`,
        reason, before: { twoFactor: true }, after: { twoFactor: false },
      });
      return u;
    });
    await this.sendMail({ to: u.email, ...templates.twoFactorOff() });
  }

  /** FR-IDN-22. Emits user.updated when the display name changes. */
  async updateMe(user: AuthUser, patch: { name?: string; phone?: string | null }): Promise<UserView> {
    return inTransaction(this.d.pool, async tx => {
      const before = await this.userById(tx, user.userId, true);
      const name = patch.name?.trim() ?? before.name;
      const phone = patch.phone === undefined ? before.phone : patch.phone;
      const { rows } = await tx.query<UserRow>(
        'UPDATE users SET name = $2, phone = $3, updated_at = now() WHERE id = $1 RETURNING *', [user.userId, name, phone]);
      if (name !== before.name) await enqueueEvent(tx, this.event('user.updated', { userId: user.userId, displayName: name }, user.userId));
      return toView(rows[0]);
    }).then(() => this.me(user));
  }

  async securityEvents(user: AuthUser) {
    const { rows } = await this.d.pool.query<{ type: string; at: Date; user_agent: string | null }>(
      'SELECT type, at, user_agent FROM security_events WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT 50', [user.userId]);
    return rows.map(r => ({ type: r.type, at: r.at.toISOString(), userAgent: r.user_agent }));
  }

  // ---------- admin ----------

  /**
   * FR-ADM-19: find users by name or email (Support, Super Admin). Shows account facts only, never project data
   * (ROLES.md: admins manage the platform, not users' data).
   */
  async searchUsers(q: string, limit: number): Promise<AdminUserView[]> {
    const like = `%${q.trim().replace(/[\\%_]/g, m => `\\${m}`)}%`;
    const { rows } = await this.d.pool.query<UserRow & { last_active_at: Date | null }>(
      `SELECT u.*, (SELECT max(last_used_at) FROM sessions s WHERE s.user_id = u.id) AS last_active_at
       FROM users u WHERE u.email ILIKE $1 OR u.name ILIKE $1 ORDER BY u.created_at DESC LIMIT $2`, [like, limit]);
    return rows.map(toAdminView);
  }

  /**
   * FR-IDN-29, FR-ADM-20: blocks login and ends all sessions. Reversible. An admin account is a Super Admin's to
   * manage (ROLES Matrix 4), and nobody switches themselves off. Logged with before and after (FR-ADM-03).
   */
  async setActive(actor: AuthUser, userId: string, active: boolean, reason?: string): Promise<void> {
    if (userId === actor.userId) throw conflict('you cannot deactivate or reactivate your own account');
    await inTransaction(this.d.pool, async tx => {
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (!u) throw notFound('user not found');
      if (isAdmin(u.roles) && !actor.roles.includes('super_admin')) throw forbidden('only a Super Admin can deactivate or reactivate an admin account');
      await tx.query(`UPDATE users SET deactivated_at = ${active ? 'NULL' : 'now()'}, updated_at = now() WHERE id = $1`, [userId]);
      if (!active) await this.revokeSessions(tx, userId);
      await this.securityEvent(tx, userId, active ? 'reactivated' : 'deactivated', {});
      await enqueueAdminAction(tx, {
        producer: 'identity-svc', actorId: actor.userId, action: active ? 'user.reactivated' : 'user.deactivated',
        target: { type: 'user', id: userId, label: u.email }, summary: `${active ? 'Reactivated' : 'Deactivated'} ${u.email}`,
        reason, before: { active: !u.deactivated_at }, after: { active },
      });
    });
  }

  /**
   * Manage admin roles (Super Admin only, ROLES Matrix 4). Everyone keeps 'user'. A Super Admin cannot remove
   * their own Super Admin role, so the platform is never left without one by accident. Taking a role away ends the
   * user's sessions, so the change applies by the time their access token expires.
   */
  async setRoles(actor: AuthUser, userId: string, roles: PlatformRole[], reason?: string): Promise<AdminUserView> {
    const next = [...new Set<PlatformRole>(['user', ...roles])].sort();
    return inTransaction(this.d.pool, async tx => {
      const { rows: [u] } = await tx.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (!u) throw notFound('user not found');
      if (userId === actor.userId && !next.includes('super_admin')) throw conflict('you cannot remove your own Super Admin role');
      const before = [...u.roles].sort();
      if (before.join() === next.join()) return toAdminView({ ...u, last_active_at: null });
      const { rows: [updated] } = await tx.query<UserRow>('UPDATE users SET roles = $2, updated_at = now() WHERE id = $1 RETURNING *', [userId, next]);
      if (before.some(r => !next.includes(r))) await this.revokeSessions(tx, userId);
      await this.securityEvent(tx, userId, 'roles_changed', {});
      await enqueueAdminAction(tx, {
        producer: 'identity-svc', actorId: actor.userId, action: 'user.roles_changed',
        target: { type: 'user', id: userId, label: u.email }, summary: `Changed the roles of ${u.email} to ${next.join(', ')}`,
        reason, before: { roles: before }, after: { roles: next },
      });
      return toAdminView({ ...updated, last_active_at: null });
    });
  }

  // ---------- helpers ----------

  private assertPasswordAllowed(pw: string, path: string) {
    if (pw.length < 10) throw validationFailed([{ path, message: 'must be at least 10 characters' }]);
    if (isCommonPassword(pw)) throw validationFailed([{ path, message: 'this password is too common; choose another' }]);
  }

  private getDummyHash() {
    return (this.dummyHash ??= hashPassword('dummy-password-for-timing', this.d.scryptN));
  }

  private async userById(db: Queryable, id: string, must: true): Promise<UserRow> {
    const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
    if (!rows[0] && must) throw notFound('user not found');
    return rows[0];
  }

  private async createSession(tx: Queryable, u: UserRow, ctx: Ctx, twoFactor = false): Promise<TokenPair> {
    const sessionId = randomUUID();
    const refresh = newOpaqueToken();
    const { rows } = await tx.query<{ expires_at: Date }>(
      `INSERT INTO sessions (id, user_id, refresh_hash, user_agent, expires_at, two_factor_at)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' days')::interval, CASE WHEN $6 THEN now() END) RETURNING expires_at`,
      [sessionId, u.id, hashToken(refresh), ua(ctx), String(this.d.refreshTtlDays), twoFactor]);
    return this.tokenPair(u, sessionId, refresh, rows[0].expires_at, twoFactor);
  }

  private async tokenPair(u: UserRow, sessionId: string, refresh: string, expiresAt: Date, twoFactor: boolean): Promise<TokenPair> {
    const accessToken = await this.d.signer.sign({
      userId: u.id, sessionId, roles: activeRoles(u.roles, twoFactor), accountType: u.account_type, emailVerified: !!u.email_verified_at,
    });
    return { accessToken, tokenType: 'Bearer', expiresIn: this.d.signer.ttlSec, refreshToken: refresh, refreshExpiresAt: expiresAt.toISOString() };
  }

  private now() { return this.d.clock?.() ?? Date.now(); }

  /** FR-IDN-13: wrong passwords and wrong codes both count towards the lock. */
  private async recordFailure(tx: Queryable, userId: string, type: string, ctx: Ctx) {
    const r = await tx.query<{ failed_logins: number }>('UPDATE users SET failed_logins = failed_logins + 1 WHERE id = $1 RETURNING failed_logins', [userId]);
    await this.securityEvent(tx, userId, type, ctx);
    if (r.rows[0].failed_logins >= MAX_FAILED_LOGINS) {
      await tx.query(`UPDATE users SET failed_logins = 0, locked_until = now() + interval '${LOCK_MINUTES} minutes' WHERE id = $1`, [userId]);
      await this.securityEvent(tx, userId, 'account_locked', ctx);
    }
  }

  private async assertPassword(u: UserRow, password: string) {
    if (!(await verifyPassword(password, u.password_hash))) throw validationFailed([{ path: '/password', message: 'is not correct' }]);
  }

  /** An app code newer than the last one used, or (when allowed) an unused recovery code, which is then spent. */
  private async matchCode(tx: Queryable, u: UserRow, code: string, allowRecovery = true): Promise<'totp' | 'recovery' | null> {
    const c = code.trim();
    if (/^\d{6}$/.test(c)) {
      const step = verifyTotp(this.d.secrets.open(u.two_factor_secret!), c, this.now(), u.two_factor_last_step === null ? null : Number(u.two_factor_last_step));
      if (step === null) return null;
      await tx.query('UPDATE users SET two_factor_last_step = $2 WHERE id = $1', [u.id, step]);
      return 'totp';
    }
    if (!allowRecovery || c.length > 40) return null;
    const r = await tx.query('UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL', [u.id, hashRecoveryCode(c)]);
    return r.rowCount ? 'recovery' : null;
  }

  private async replaceRecoveryCodes(tx: Queryable, userId: string): Promise<string[]> {
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await tx.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
    await tx.query('INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::text[])', [userId, codes.map(hashRecoveryCode)]);
    return codes;
  }

  private async clearTwoFactor(tx: Queryable, userId: string) {
    await tx.query(`UPDATE users SET two_factor_secret = NULL, two_factor_pending = NULL, two_factor_enabled_at = NULL,
      two_factor_last_step = NULL, updated_at = now() WHERE id = $1`, [userId]);
    await tx.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
    await tx.query('DELETE FROM login_challenges WHERE user_id = $1', [userId]);
    await tx.query('UPDATE sessions SET two_factor_at = NULL WHERE user_id = $1', [userId]);
  }

  private async revokeSessions(tx: Queryable, userId: string, exceptSessionId?: string) {
    await tx.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2',
      [userId, exceptSessionId ?? null]);
  }

  private async issueOneTimeToken(tx: Queryable, userId: string, purpose: 'verify_email' | 'reset_password', ttl: string) {
    const token = newOpaqueToken();
    await tx.query(`INSERT INTO one_time_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + $4::interval)`,
      [hashToken(token), userId, purpose, ttl]);
    return token;
  }

  private async consumeOneTimeToken(tx: Queryable, token: string, purpose: string): Promise<string> {
    const r = await tx.query<{ user_id: string }>(
      `UPDATE one_time_tokens SET used_at = now()
       WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
      [hashToken(token), purpose]);
    if (!r.rowCount) throw badRequest('this link is invalid, already used or expired');
    return r.rows[0].user_id;
  }

  private securityEvent(tx: Queryable, userId: string, type: string, ctx: Ctx) {
    return tx.query('INSERT INTO security_events (user_id, type, user_agent) VALUES ($1, $2, $3)', [userId, type, ua(ctx)]);
  }

  private event<T extends Record<string, unknown>>(type: string, data: T, actorId: string) {
    return createEvent({ type, producer: 'identity-svc', correlationId: getCorrelationId() ?? randomUUID(), actor: { userId: actorId }, data });
  }

  /** Side effects never fail a user action (CLAUDE.md). */
  private async sendMail(mail: Mail) {
    try { await this.d.mailer.send(mail); }
    catch (err) { this.d.logger.warn({ err, subject: mail.subject }, 'email send failed'); }
  }
}

export interface AdminUserView {
  id: string; name: string; email: string; accountType: AccountType; roles: PlatformRole[]; emailVerified: boolean;
  status: 'active' | 'deactivated' | 'locked'; twoFactor: boolean; createdAt: string; lastActiveAt: string | null;
}
const isAdmin = (roles: PlatformRole[]) => roles.some(r => r !== 'user');
function toAdminView(u: UserRow & { last_active_at: Date | null }): AdminUserView {
  const status = u.deactivated_at ? 'deactivated' : u.locked_until && u.locked_until > new Date() ? 'locked' : 'active';
  return {
    id: u.id, name: u.name, email: u.email, accountType: u.account_type, roles: u.roles, emailVerified: !!u.email_verified_at,
    status, twoFactor: !!u.two_factor_enabled_at, createdAt: u.created_at.toISOString(), lastActiveAt: u.last_active_at?.toISOString() ?? null,
  };
}

function toView(u: UserRow): UserView {
  return {
    id: u.id, name: u.name, email: u.email, emailVerified: !!u.email_verified_at, phone: u.phone,
    accountType: u.account_type, roles: u.roles, createdAt: u.created_at.toISOString(),
  };
}
