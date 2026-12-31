import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { createLogger, runMigrations, validateEventLike } from './helpers.js';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { IdentityService, LOGIN_FAILED, TWO_FACTOR_FAILED } from '../src/identity.js';
import { base32Decode, createSecretBox, DEV_TWO_FACTOR_KEY, totp } from '../src/totp.js';
import { createSigner } from '../src/tokens.js';
import { MemoryMailer } from '@housevision/shared';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'identity_svc_test';
/** The clock the service sees; tests step it 30 s to get the next authenticator code. */
let clock = Date.UTC(2026, 11, 23, 10, 0, 0);
const nextCode = (secret: string) => { clock += 30_000; return totp(base32Decode(secret), clock); };

describe.skipIf(!url)('identity-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let mailer: MemoryMailer;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const config = readConfig({ DATABASE_URL: url, SCRYPT_N: '1024', NODE_ENV: 'test' });
    const signer = await createSigner({ keyId: 'test', ttlSec: config.ACCESS_TOKEN_TTL_SEC });
    mailer = new MemoryMailer();
    const logger = createLogger({ service: 'identity-svc', level: 'silent' });
    const identity = new IdentityService({ pool, signer, mailer, logger, scryptN: 1024, refreshTtlDays: 30, appBaseUrl: 'http://app.test',
      secrets: createSecretBox(DEV_TWO_FACTOR_KEY), clock: () => clock });
    app = buildApp({ config, logger, identity, signer });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    mailer.sent = [];
    await pool.query('TRUNCATE users, outbox CASCADE');
  });

  const post = (path: string, payload?: object, token?: string) =>
    app.inject({ method: 'POST', url: `/v1${path}`, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const get = (path: string, token: string) => app.inject({ url: `/v1${path}`, headers: { authorization: `Bearer ${token}` } });
  const reg = (email = 'asha@example.com', password = 'correct horse battery') =>
    post('/auth/register', { name: 'Asha', email, password, accountType: 'homeowner', acceptTerms: true });
  const login = (email = 'asha@example.com', password = 'correct horse battery') => post('/auth/login', { email, password });
  const registerAndLogin = async () => { await reg(); return (await login()).json(); };
  /** Set up and confirm two-factor for the signed-in user; returns the secret, recovery codes and the new tokens. */
  const enableTwoFactor = async (accessToken: string, password = 'correct horse battery') => {
    const setup = (await post('/users/me/two-factor/setup', { password }, accessToken)).json();
    const r = await post('/users/me/two-factor/enable', { code: nextCode(setup.secret) }, accessToken);
    if (r.statusCode !== 200) throw new Error(r.body);
    return { secret: setup.secret as string, ...r.json() as { recoveryCodes: string[]; tokens: { accessToken: string; refreshToken: string } } };
  };
  /** Register, give roles in the database, and log in; admins turn on two-factor, without which their roles are dormant. */
  const account = async (email: string, roles: string[] = ['user']) => {
    await reg(email);
    await pool.query('UPDATE users SET roles = $2 WHERE email = $1', [email, roles]);
    let t = (await login(email)).json();
    if (roles.some(r => r !== 'user')) t = (await enableTwoFactor(t.accessToken)).tokens;
    return { ...t, id: decodeJwt(t.accessToken).sub! };
  };

  it('serves JWKS', async () => {
    const r = await app.inject({ url: '/.well-known/jwks.json' });
    expect(r.json().keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', kid: expect.stringMatching(/^test-[0-9a-f]{8}$/) });
  });

  it('a throwaway key gets a key id of its own, so verifiers holding the last one fetch the new one; a configured key keeps its id', async () => {
    const a = await createSigner({ keyId: 'identity-1', ttlSec: 60 }), b = await createSigner({ keyId: 'identity-1', ttlSec: 60 });
    const kidA = a.jwks().keys[0].kid!, kidB = b.jwks().keys[0].kid!;
    expect(kidA).not.toBe(kidB);
    const token = await a.sign({ userId: crypto.randomUUID(), sessionId: 's', roles: ['user'], accountType: 'homeowner', emailVerified: true });
    expect(decodeProtectedHeader(token).kid).toBe(kidA);
    const { privateKey } = generateKeyPairSync('ed25519');
    const fixed = await createSigner({ keyId: 'identity-1', ttlSec: 60, privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });
    expect(fixed.jwks().keys[0].kid).toBe('identity-1');
  });

  describe('registration (FR-IDN-01..08)', () => {
    it('registers, emails a verification link and records user.registered in the outbox', async () => {
      const r = await reg('Asha@Example.com ');
      expect(r.statusCode).toBe(202);
      expect(mailer.last('asha@example.com')?.subject).toMatch(/Verify/);
      const { rows } = await pool.query('SELECT envelope FROM outbox');
      expect(rows).toHaveLength(1);
      expect(rows[0].envelope).toMatchObject({ type: 'user.registered', producer: 'identity-svc', data: { email: 'asha@example.com' } });
      expect(validateEventLike(rows[0].envelope)).toEqual({ ok: true });
      const u = (await pool.query('SELECT password_hash, terms_accepted_at FROM users')).rows[0];
      expect(u.password_hash).toMatch(/^scrypt\$/);
      expect(u.password_hash).not.toContain('correct horse');
      expect(u.terms_accepted_at).toBeInstanceOf(Date);
    });
    it('answers identically for an existing email and warns the owner instead (FR-IDN-05)', async () => {
      const first = await reg();
      mailer.sent = [];
      const second = await reg();
      expect(second.statusCode).toBe(first.statusCode);
      expect(second.json()).toEqual(first.json());
      expect(mailer.last()?.subject).toMatch(/tried to sign up/);
      expect((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(1);
    });
    it('validates input: short or common password, missing terms, bad account type', async () => {
      const base = { name: 'A', email: 'a@b.co', password: 'long enough pw', accountType: 'architect', acceptTerms: true };
      expect((await post('/auth/register', { ...base, password: 'short' })).statusCode).toBe(422);
      expect((await post('/auth/register', { ...base, password: 'Password123' })).json()).toMatchObject({ status: 422, errors: [{ path: '/password' }] });
      expect((await post('/auth/register', { ...base, acceptTerms: false })).statusCode).toBe(422);
      expect((await post('/auth/register', { ...base, accountType: 'admin' })).statusCode).toBe(422);
      expect((await post('/auth/register', base)).statusCode).toBe(202);
    });
  });

  describe('email verification (FR-IDN-02..04)', () => {
    it('verifies once with the emailed token', async () => {
      await reg();
      const token = mailer.tokenFrom()!;
      expect((await post('/auth/verify-email', { token })).statusCode).toBe(204);
      expect((await post('/auth/verify-email', { token })).statusCode).toBe(400);
      const { accessToken } = (await login()).json();
      expect(decodeJwt(accessToken).ev).toBe(true);
      expect((await get('/users/me', accessToken)).json().emailVerified).toBe(true);
    });
    it('rejects expired links', async () => {
      await reg();
      await pool.query(`UPDATE one_time_tokens SET expires_at = now() - interval '1 second'`);
      expect((await post('/auth/verify-email', { token: mailer.tokenFrom()! })).statusCode).toBe(400);
    });
    it('allows 3 resends per hour', async () => {
      const { accessToken } = await registerAndLogin(); // registration already issued 1
      expect((await post('/auth/verify-email/resend', {}, accessToken)).statusCode).toBe(202);
      expect((await post('/auth/verify-email/resend', {}, accessToken)).statusCode).toBe(202);
      expect((await post('/auth/verify-email/resend', {}, accessToken)).statusCode).toBe(429);
    });
  });

  describe('login (FR-IDN-10,12,13)', () => {
    it('returns tokens with the expected claims', async () => {
      const t = await registerAndLogin();
      expect(t).toMatchObject({ tokenType: 'Bearer', expiresIn: 300 });
      const claims = decodeJwt(t.accessToken);
      expect(claims).toMatchObject({ iss: 'housevision-identity', aud: 'housevision', roles: ['user'], acct: 'homeowner', ev: false });
      expect((claims.exp as number) - (claims.iat as number)).toBe(300);
    });
    it('gives the same error for unknown email and wrong password', async () => {
      await reg();
      const a = await login('nobody@example.com');
      const b = await login('asha@example.com', 'wrong password!!');
      expect(a.statusCode).toBe(401);
      expect(b.statusCode).toBe(401);
      expect(a.json().detail).toBe(LOGIN_FAILED);
      expect(b.json().detail).toBe(LOGIN_FAILED);
    });
    it('locks for 15 minutes after 5 failures, even for the right password', async () => {
      await reg();
      for (let i = 0; i < 5; i++) await login('asha@example.com', 'wrong password!!');
      expect((await login()).statusCode).toBe(401);
      const u = (await pool.query(`SELECT locked_until > now() + interval '14 minutes' AS locked FROM users`)).rows[0];
      expect(u.locked).toBe(true);
      await pool.query('UPDATE users SET locked_until = now() - interval \'1 second\'');
      expect((await login()).statusCode).toBe(200);
    });
  });

  describe('sessions (FR-IDN-14..17, NFR-SEC-05)', () => {
    it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
      const t1 = await registerAndLogin();
      const r2 = await post('/auth/refresh', { refreshToken: t1.refreshToken });
      expect(r2.statusCode).toBe(200);
      const t2 = r2.json();
      expect(t2.refreshToken).not.toBe(t1.refreshToken);
      expect(decodeJwt(t2.accessToken).sid).toBe(decodeJwt(t1.accessToken).sid);
      expect((await post('/auth/refresh', { refreshToken: t1.refreshToken })).statusCode).toBe(401); // replay
      expect((await post('/auth/refresh', { refreshToken: t2.refreshToken })).statusCode).toBe(401); // whole session dead
      const types = (await get('/users/me/security-events', t2.accessToken)).json().items.map((e: any) => e.type);
      expect(types).toContain('refresh_reuse_detected');
    });
    it('security events cannot be edited or deleted, except by the cascade from their user (NFR-SEC-16)', async () => {
      await registerAndLogin();
      await expect(pool.query(`UPDATE security_events SET type = 'nothing'`)).rejects.toThrow(/append-only/);
      await expect(pool.query('DELETE FROM security_events')).rejects.toThrow(/append-only/);
      expect((await pool.query('SELECT count(*)::int AS n FROM security_events')).rows[0].n).toBeGreaterThan(0);
      await pool.query('DELETE FROM users');
      expect((await pool.query('SELECT count(*)::int AS n FROM security_events')).rows[0].n).toBe(0);
    });
    it('logout ends the current session only; logout-all ends every one', async () => {
      const a = await registerAndLogin();
      const b = (await login()).json();
      expect((await get('/users/me/sessions', a.accessToken)).json().items).toHaveLength(2);
      expect((await post('/auth/logout', undefined, a.accessToken)).statusCode).toBe(204);
      expect((await post('/auth/refresh', { refreshToken: a.refreshToken })).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: b.refreshToken })).statusCode).toBe(200);
      const c = (await login()).json();
      await post('/auth/logout-all', undefined, c.accessToken);
      expect((await post('/auth/refresh', { refreshToken: c.refreshToken })).statusCode).toBe(401);
    });
    it('lists sessions with the current one marked and revokes one by id; not other users\' sessions', async () => {
      const a = await registerAndLogin();
      const b = (await login()).json();
      const items = (await get('/users/me/sessions', a.accessToken)).json().items;
      expect(items.filter((s: any) => s.current)).toHaveLength(1);
      const other = items.find((s: any) => !s.current);
      expect((await app.inject({ method: 'DELETE', url: `/v1/users/me/sessions/${other.id}`, headers: { authorization: `Bearer ${a.accessToken}` } })).statusCode).toBe(204);
      expect((await post('/auth/refresh', { refreshToken: b.refreshToken })).statusCode).toBe(401);
      await reg('eve@example.com');
      const eve = (await login('eve@example.com')).json();
      const mine = (await get('/users/me/sessions', a.accessToken)).json().items[0];
      expect((await app.inject({ method: 'DELETE', url: `/v1/users/me/sessions/${mine.id}`, headers: { authorization: `Bearer ${eve.accessToken}` } })).statusCode).toBe(404);
    });
    it('rejects requests without a valid access token', async () => {
      expect((await app.inject({ url: '/v1/users/me' })).statusCode).toBe(401);
      expect((await get('/users/me', 'garbage')).statusCode).toBe(401);
    });
  });

  describe('passwords (FR-IDN-17..20)', () => {
    it('reset: same response for unknown email; link works once; all sessions end', async () => {
      const t = await registerAndLogin();
      const unknown = await post('/auth/password-reset', { email: 'nobody@example.com' });
      expect(mailer.sent.some(m => m.to === 'nobody@example.com')).toBe(false);
      const known = await post('/auth/password-reset', { email: 'asha@example.com' });
      expect(known.json()).toEqual(unknown.json());
      const token = mailer.tokenFrom('asha@example.com')!;
      expect((await post('/auth/password-reset/confirm', { token, newPassword: 'a brand new password' })).statusCode).toBe(204);
      expect((await post('/auth/password-reset/confirm', { token, newPassword: 'another new password' })).statusCode).toBe(400);
      expect((await post('/auth/refresh', { refreshToken: t.refreshToken })).statusCode).toBe(401);
      expect((await login()).statusCode).toBe(401);
      expect((await login('asha@example.com', 'a brand new password')).statusCode).toBe(200);
    });
    it('reset links expire after 30 minutes', async () => {
      await reg();
      await post('/auth/password-reset', { email: 'asha@example.com' });
      await pool.query(`UPDATE one_time_tokens SET expires_at = now() - interval '1 second' WHERE purpose = 'reset_password'`);
      expect((await post('/auth/password-reset/confirm', { token: mailer.tokenFrom()!, newPassword: 'a brand new password' })).statusCode).toBe(400);
    });
    it('change needs the current password and ends the other sessions only', async () => {
      const a = await registerAndLogin();
      const b = (await login()).json();
      expect((await post('/users/me/password', { currentPassword: 'wrong one', newPassword: 'a brand new password' }, a.accessToken)).statusCode).toBe(400);
      expect((await post('/users/me/password', { currentPassword: 'correct horse battery', newPassword: 'a brand new password' }, a.accessToken)).statusCode).toBe(204);
      expect((await post('/auth/refresh', { refreshToken: b.refreshToken })).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: a.refreshToken })).statusCode).toBe(200);
      expect(mailer.last()?.subject).toMatch(/password was changed/);
    });
  });

  describe('profile (FR-IDN-22, 30)', () => {
    it('updates name/phone and emits user.updated only when the name changes', async () => {
      const t = await registerAndLogin();
      const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/v1/users/me', payload, headers: { authorization: `Bearer ${t.accessToken}` } });
      expect((await patch({ phone: '+919876543210' })).json()).toMatchObject({ phone: '+919876543210', name: 'Asha' });
      expect((await patch({ name: 'Asha K' })).json().name).toBe('Asha K');
      expect((await patch({})).statusCode).toBe(422);
      expect((await patch({ email: 'x@y.z' })).statusCode).toBe(422);
      const types = (await pool.query('SELECT type FROM outbox ORDER BY seq')).rows.map(r => r.type);
      expect(types).toEqual(['user.registered', 'user.updated']);
    });
    it('records security events', async () => {
      await reg();
      await login('asha@example.com', 'wrong password!!');
      const t = (await login()).json();
      const types = (await get('/users/me/security-events', t.accessToken)).json().items.map((e: any) => e.type);
      expect(types).toEqual(['login', 'login_failed', 'registered']);
    });
  });

  describe('admin (FR-IDN-29, ROLES matrix)', () => {
    it('only support/super_admin can deactivate; deactivation blocks login and ends sessions', async () => {
      const victim = await registerAndLogin();
      const victimId = decodeJwt(victim.accessToken).sub!;
      await reg('ops@example.com');
      const user = (await login('ops@example.com')).json();
      expect((await post(`/admin/users/${victimId}/deactivate`, undefined, user.accessToken)).statusCode).toBe(403);
      await pool.query(`UPDATE users SET roles = '{user,support}' WHERE email = 'ops@example.com'`);
      const support = (await enableTwoFactor((await login('ops@example.com')).json().accessToken)).tokens;
      expect((await post(`/admin/users/${victimId}/deactivate`, undefined, support.accessToken)).statusCode).toBe(204);
      expect((await post('/auth/refresh', { refreshToken: victim.refreshToken })).statusCode).toBe(401);
      expect((await login()).json().detail).toBe(LOGIN_FAILED);
      expect((await post(`/admin/users/${victimId}/reactivate`, undefined, support.accessToken)).statusCode).toBe(204);
      expect((await login()).statusCode).toBe(200);
      expect((await post(`/admin/users/${crypto.randomUUID()}/deactivate`, undefined, support.accessToken)).statusCode).toBe(404);
    });

    const put = (path: string, payload: object, token: string) =>
      app.inject({ method: 'PUT', url: `/v1${path}`, payload, headers: { authorization: `Bearer ${token}` } });
    const audit = async () => (await pool.query(`SELECT envelope FROM outbox WHERE type = 'admin.action' ORDER BY seq`)).rows.map(r => r.envelope);

    it('finds users by name or email for Support, showing account facts only (FR-ADM-19)', async () => {
      const support = await account('ops@example.com', ['user', 'support']);
      const plain = await account('bina@example.com');
      await account('chirag_x@example.com');
      expect((await get('/admin/users?q=example', plain.accessToken)).statusCode).toBe(403);
      const r = (await get('/admin/users?q=BINA', support.accessToken)).json();
      expect(r.items).toHaveLength(1);
      expect(r.items[0]).toMatchObject({ email: 'bina@example.com', status: 'active', roles: ['user'], accountType: 'homeowner' });
      expect(r.items[0].lastActiveAt).toEqual(expect.any(String));
      expect(Object.keys(r.items[0])).not.toContain('phone');
      // % and _ are matched literally.
      expect((await get('/admin/users?q=o_x', support.accessToken)).json().items).toHaveLength(0);
      expect((await get('/admin/users?q=o%25', support.accessToken)).json().items).toHaveLength(0);
      expect((await get('/admin/users?q=x', support.accessToken)).statusCode).toBe(422);
    });

    it('logs deactivation with before and after; Support cannot switch off an admin or themselves (FR-ADM-03, 20)', async () => {
      const support = await account('ops@example.com', ['user', 'support']);
      const editor = await account('content@example.com', ['user', 'content_admin']);
      const victim = await account('bina@example.com');
      expect((await post(`/admin/users/${victim.id}/deactivate`, { reason: 'Spam reports' }, support.accessToken)).statusCode).toBe(204);
      expect((await post(`/admin/users/${editor.id}/deactivate`, undefined, support.accessToken)).statusCode).toBe(403);
      expect((await post(`/admin/users/${support.id}/deactivate`, undefined, support.accessToken)).statusCode).toBe(409);
      expect((await get('/admin/users?q=bina', support.accessToken)).json().items[0].status).toBe('deactivated');
      const [e] = await audit();
      expect(e).toMatchObject({
        producer: 'identity-svc', actor: { userId: support.id },
        data: { action: 'user.deactivated', target: { type: 'user', id: victim.id, label: 'bina@example.com' }, reason: 'Spam reports', before: { active: true }, after: { active: false } },
      });
      expect(await audit()).toHaveLength(1);
    });

    it('lets only a Super Admin change roles; taking one away ends sessions; nobody removes their own Super Admin', async () => {
      const root = await account('root@example.com', ['user', 'super_admin']);
      const support = await account('ops@example.com', ['user', 'support']);
      const bina = await account('bina@example.com');
      expect((await put(`/admin/users/${bina.id}/roles`, { roles: ['content_admin'] }, support.accessToken)).statusCode).toBe(403);
      const r = await put(`/admin/users/${bina.id}/roles`, { roles: ['content_admin'], reason: 'Joins the content team' }, root.accessToken);
      expect(r.statusCode).toBe(200);
      expect(r.json().roles).toEqual(['content_admin', 'user']);
      expect((await post('/auth/refresh', { refreshToken: bina.refreshToken })).statusCode).toBe(200); // gaining a role keeps sessions
      const again = (await login('bina@example.com')).json();
      expect(decodeJwt(again.accessToken).roles).toEqual(['user']); // dormant until Bina turns on two-factor (FR-ADM-02)
      expect((await put(`/admin/users/${bina.id}/roles`, { roles: [] }, root.accessToken)).json().roles).toEqual(['user']);
      expect((await post('/auth/refresh', { refreshToken: again.refreshToken })).statusCode).toBe(401);
      expect((await put(`/admin/users/${root.id}/roles`, { roles: ['support'] }, root.accessToken)).statusCode).toBe(409);
      expect((await put(`/admin/users/${bina.id}/roles`, { roles: ['owner'] }, root.accessToken)).statusCode).toBe(422);
      // Root can manage an admin account that Support cannot.
      expect((await post(`/admin/users/${support.id}/deactivate`, undefined, root.accessToken)).statusCode).toBe(204);
      const log = await audit();
      expect(log.map(e => e.data.action)).toEqual(['user.roles_changed', 'user.roles_changed', 'user.deactivated']);
      expect(log[0].data).toMatchObject({ reason: 'Joins the content team', before: { roles: ['user'] }, after: { roles: ['content_admin', 'user'] } });
    });
  });

  describe('two-factor sign-in (FR-IDN-21, FR-ADM-02)', () => {
    const roles = (t: string) => decodeJwt(t).roles;
    const events = async (t: string) => (await get('/users/me/security-events', t)).json().items.map((e: { type: string }) => e.type);

    it('sets up with the password and the first code, and gives ten recovery codes once', async () => {
      const t = await registerAndLogin();
      expect((await post('/users/me/two-factor/setup', { password: 'wrong password!' }, t.accessToken)).statusCode).toBe(422);
      const setup = (await post('/users/me/two-factor/setup', { password: 'correct horse battery' }, t.accessToken)).json();
      expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(setup.otpauthUrl).toBe(`otpauth://totp/HouseVision%3Aasha%40example.com?secret=${setup.secret}&issuer=HouseVision&algorithm=SHA1&digits=6&period=30`);
      const { rows: [row] } = await pool.query(`SELECT two_factor_pending FROM users WHERE email = 'asha@example.com'`);
      expect(row.two_factor_pending).toMatch(/^v1:/); // sealed, not the secret
      expect(row.two_factor_pending).not.toContain(setup.secret);
      const wrong = await post('/users/me/two-factor/enable', { code: '000000' }, t.accessToken);
      expect(wrong.statusCode).toBe(422);
      expect(wrong.json().errors[0].path).toBe('/code');
      const ok = await post('/users/me/two-factor/enable', { code: nextCode(setup.secret) }, t.accessToken);
      expect(ok.statusCode).toBe(200);
      expect(ok.json().recoveryCodes).toHaveLength(10);
      const me = (await get('/users/me', ok.json().tokens.accessToken)).json();
      expect(me.twoFactor).toEqual({ enabled: true, required: false, sessionVerified: true, recoveryCodesLeft: 10 });
      expect((await post('/users/me/two-factor/setup', { password: 'correct horse battery' }, ok.json().tokens.accessToken)).statusCode).toBe(409);
      // The old refresh token was replaced; the new one works.
      expect((await post('/auth/refresh', { refreshToken: ok.json().tokens.refreshToken })).statusCode).toBe(200);
      expect(await events(ok.json().tokens.accessToken)).toContain('two_factor_enabled');
    });

    it('asks for a code after the password; a code works once, a recovery code once, and wrong codes lock the account', async () => {
      const t = await registerAndLogin();
      const { secret, recoveryCodes } = await enableTwoFactor(t.accessToken);
      const step1 = (await login()).json();
      expect(step1).toEqual({ twoFactorRequired: true, challenge: expect.any(String), expiresIn: 300 });
      expect(step1.accessToken).toBeUndefined();
      const bad = await post('/auth/login/two-factor', { challenge: step1.challenge, code: '123456' });
      expect(bad.statusCode).toBe(401);
      expect(bad.json().detail).toBe(TWO_FACTOR_FAILED);
      const code = nextCode(secret);
      const ok = await post('/auth/login/two-factor', { challenge: step1.challenge, code });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().accessToken).toEqual(expect.any(String));
      // The challenge is spent, and the same code is refused on a new challenge (RFC 6238 §5.2).
      expect((await post('/auth/login/two-factor', { challenge: step1.challenge, code })).statusCode).toBe(401);
      const again = (await login()).json();
      expect((await post('/auth/login/two-factor', { challenge: again.challenge, code })).statusCode).toBe(401);
      // A recovery code, typed loosely, works once.
      const loose = recoveryCodes[0].toUpperCase().replace('-', ' ');
      expect((await post('/auth/login/two-factor', { challenge: again.challenge, code: loose })).statusCode).toBe(200);
      const third = (await login()).json();
      expect((await post('/auth/login/two-factor', { challenge: third.challenge, code: recoveryCodes[0] })).statusCode).toBe(401);
      // Wrong codes count with wrong passwords: the fifth failure locks the account (FR-IDN-13).
      const fourth = (await login()).json(); // one failure so far, since the recovery sign-in reset the count
      for (const wrong of ['111111', '222222', '333333', '444444'])
        expect((await post('/auth/login/two-factor', { challenge: fourth.challenge, code: wrong })).statusCode).toBe(401);
      expect((await post('/auth/login/two-factor', { challenge: fourth.challenge, code: nextCode(secret) })).statusCode).toBe(401); // locked
      expect((await login()).statusCode).toBe(401);
      expect((await post('/auth/login/two-factor', { challenge: 'nope', code: '123456' })).statusCode).toBe(401);
    });

    it('gives a challenge only five tries', async () => {
      const t = await registerAndLogin();
      const { secret } = await enableTwoFactor(t.accessToken);
      const c = (await login()).json().challenge;
      await pool.query(`UPDATE login_challenges SET attempts = 5 WHERE user_id = (SELECT id FROM users WHERE email = 'asha@example.com')`);
      expect((await post('/auth/login/two-factor', { challenge: c, code: nextCode(secret) })).statusCode).toBe(401);
    });

    it('keeps admin roles out of tokens until the session has passed two-factor (FR-ADM-02)', async () => {
      await reg();
      await pool.query(`UPDATE users SET roles = '{user,super_admin}' WHERE email = 'asha@example.com'`);
      const plain = (await login()).json();
      expect(roles(plain.accessToken)).toEqual(['user']);
      expect((await get('/admin/users?q=asha', plain.accessToken)).statusCode).toBe(403);
      expect((await get('/users/me', plain.accessToken)).json()).toMatchObject({ roles: ['user', 'super_admin'], twoFactor: { enabled: false, required: true, sessionVerified: false } });
      const { secret, tokens } = await enableTwoFactor(plain.accessToken);
      expect(roles(tokens.accessToken)).toEqual(['user', 'super_admin']);
      expect((await get('/admin/users?q=asha', tokens.accessToken)).statusCode).toBe(200);
      expect(roles((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).json().accessToken)).toEqual(['user', 'super_admin']);
      const c = (await login()).json().challenge;
      const signedIn = (await post('/auth/login/two-factor', { challenge: c, code: nextCode(secret) })).json();
      expect(roles(signedIn.accessToken)).toEqual(['user', 'super_admin']);
    });

    it('turns off with the password and a code; every session loses its two-factor standing and an email says so', async () => {
      await reg();
      await pool.query(`UPDATE users SET roles = '{user,content_admin}' WHERE email = 'asha@example.com'`);
      const { secret, tokens } = await enableTwoFactor((await login()).json().accessToken);
      expect((await post('/users/me/two-factor/disable', { password: 'correct horse battery', code: '000000' }, tokens.accessToken)).statusCode).toBe(422);
      expect((await post('/users/me/two-factor/disable', { password: 'nope nope nope', code: nextCode(secret) }, tokens.accessToken)).statusCode).toBe(422);
      expect((await post('/users/me/two-factor/disable', { password: 'correct horse battery', code: nextCode(secret) }, tokens.accessToken)).statusCode).toBe(204);
      expect(mailer.last('asha@example.com')?.subject).toBe('Two-factor sign-in was turned off');
      expect(roles((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).json().accessToken)).toEqual(['user']);
      expect((await login()).json().accessToken).toEqual(expect.any(String)); // one step again
    });

    it('replaces recovery codes with a current app code only', async () => {
      const t = await registerAndLogin();
      const { secret, recoveryCodes, tokens } = await enableTwoFactor(t.accessToken);
      expect((await post('/users/me/two-factor/recovery-codes', { code: recoveryCodes[1] }, tokens.accessToken)).statusCode).toBe(422);
      const fresh = (await post('/users/me/two-factor/recovery-codes', { code: nextCode(secret) }, tokens.accessToken)).json().recoveryCodes;
      expect(fresh).toHaveLength(10);
      const c = (await login()).json().challenge;
      expect((await post('/auth/login/two-factor', { challenge: c, code: recoveryCodes[2] })).statusCode).toBe(401);
      expect((await post('/auth/login/two-factor', { challenge: c, code: fresh[0] })).statusCode).toBe(200);
    });

    it('lets a Super Admin reset it for someone who lost their phone, ending their sessions and logging it (FR-ADM-03)', async () => {
      const root = await account('root@example.com', ['user', 'super_admin']);
      const support = await account('ops@example.com', ['user', 'support']);
      await reg('bina@example.com');
      const bina = (await login('bina@example.com')).json();
      const binaId = decodeJwt(bina.accessToken).sub!;
      const { tokens } = await enableTwoFactor(bina.accessToken);
      expect((await get('/admin/users?q=bina', root.accessToken)).json().items[0].twoFactor).toBe(true);
      expect((await post(`/admin/users/${binaId}/two-factor/reset`, {}, support.accessToken)).statusCode).toBe(403);
      expect((await post(`/admin/users/${root.id}/two-factor/reset`, {}, root.accessToken)).statusCode).toBe(409);
      expect((await post(`/admin/users/${binaId}/two-factor/reset`, { reason: 'Lost phone, identity checked by call' }, root.accessToken)).statusCode).toBe(204);
      expect((await post(`/admin/users/${binaId}/two-factor/reset`, {}, root.accessToken)).statusCode).toBe(409);
      expect((await post('/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401);
      expect((await login('bina@example.com')).json().accessToken).toEqual(expect.any(String));
      expect(mailer.last('bina@example.com')?.subject).toBe('Two-factor sign-in was turned off');
      const { rows } = await pool.query(`SELECT envelope FROM outbox WHERE type = 'admin.action' ORDER BY seq`);
      expect(rows.at(-1).envelope).toMatchObject({ actor: { userId: root.id }, data: { action: 'user.two_factor_reset', reason: 'Lost phone, identity checked by call', before: { twoFactor: true }, after: { twoFactor: false } } });
    });
  });
});
