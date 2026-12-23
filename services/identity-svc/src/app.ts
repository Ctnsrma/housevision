import { createHttpApp, requireAuth, requireRole, createTokenVerifier, ACCOUNT_TYPES, PLATFORM_ROLES, z, type Logger } from '@housevision/shared';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import { IdentityService, ACCEPTED_MESSAGE } from './identity.js';
import type { Signer } from './tokens.js';

export interface Deps {
  config: Config;
  logger: Logger;
  identity: IdentityService;
  signer: Signer;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Request schemas mirror packages/contracts/openapi/identity-svc.yaml (NFR-SEC-06: validate everything server-side).
const email = z.string().trim().email().max(254);
const password = z.string().min(10).max(128);
const schemas = {
  register: z.object({
    name: z.string().trim().min(1).max(120), email, password,
    accountType: z.enum(ACCOUNT_TYPES), acceptTerms: z.literal(true),
  }).strict(),
  token: z.object({ token: z.string().min(1).max(200) }).strict(),
  login: z.object({ email, password: z.string().min(1).max(128) }).strict(),
  twoFactorLogin: z.object({ challenge: z.string().min(1).max(200), code: z.string().trim().min(6).max(40) }).strict(),
  password: z.object({ password: z.string().min(1).max(128) }).strict(),
  code: z.object({ code: z.string().trim().min(6).max(40) }).strict(),
  disableTwoFactor: z.object({ password: z.string().min(1).max(128), code: z.string().trim().min(6).max(40) }).strict(),
  refresh: z.object({ refreshToken: z.string().min(1).max(200) }).strict(),
  resetRequest: z.object({ email }).strict(),
  resetConfirm: z.object({ token: z.string().min(1).max(200), newPassword: password }).strict(),
  changePassword: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict(),
  updateMe: z.object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().regex(/^\+?[0-9]{10,15}$/).nullable().optional(),
  }).strict().refine(o => Object.keys(o).length > 0, 'nothing to update'),
  id: z.object({ id: z.string().uuid() }),
  search: z.object({ q: z.string().trim().min(2).max(120), limit: z.coerce.number().int().min(1).max(50).default(20) }),
  reason: z.object({ reason: z.string().trim().max(500).optional() }).strict().nullish(),
  roles: z.object({ roles: z.array(z.enum(PLATFORM_ROLES)).max(PLATFORM_ROLES.length), reason: z.string().trim().max(500).optional() }).strict(),
};

const ctx = (req: FastifyRequest) => ({ userAgent: req.headers['user-agent'] });

export function buildApp({ config, logger, identity, signer, healthChecks }: Deps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = requireAuth(createTokenVerifier({ key: signer.publicKey }));
  const admin = [auth, requireRole('support', 'super_admin')]; // ROLES Matrix 4: search, deactivate/reactivate
  const superAdmin = [auth, requireRole('super_admin')]; // ROLES Matrix 4: admin accounts and roles

  app.get('/.well-known/jwks.json', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=300');
    return signer.jwks();
  });

  app.register(async v1 => {
    v1.post('/auth/register', async (req, reply) => {
      const { acceptTerms: _t, ...body } = schemas.register.parse(req.body);
      await identity.register(body, ctx(req));
      return reply.status(202).send({ message: ACCEPTED_MESSAGE });
    });
    v1.post('/auth/verify-email', async (req, reply) => {
      await identity.verifyEmail(schemas.token.parse(req.body).token);
      return reply.status(204).send();
    });
    v1.post('/auth/verify-email/resend', { preHandler: auth }, async (req, reply) => {
      await identity.resendVerification(req.user!);
      return reply.status(202).send({ message: ACCEPTED_MESSAGE });
    });
    v1.post('/auth/login', async req => identity.login(schemas.login.parse(req.body), ctx(req)));
    v1.post('/auth/login/two-factor', async req => {
      const b = schemas.twoFactorLogin.parse(req.body);
      return identity.completeTwoFactorLogin(b.challenge, b.code, ctx(req));
    });
    v1.post('/auth/refresh', async req => identity.refresh(schemas.refresh.parse(req.body).refreshToken, ctx(req)));
    v1.post('/auth/logout', { preHandler: auth }, async (req, reply) => {
      await identity.logout(req.user!, ctx(req));
      return reply.status(204).send();
    });
    v1.post('/auth/logout-all', { preHandler: auth }, async (req, reply) => {
      await identity.logoutAll(req.user!, ctx(req));
      return reply.status(204).send();
    });
    v1.post('/auth/password-reset', async (req, reply) => {
      await identity.requestPasswordReset(schemas.resetRequest.parse(req.body).email);
      return reply.status(202).send({ message: ACCEPTED_MESSAGE });
    });
    v1.post('/auth/password-reset/confirm', async (req, reply) => {
      const b = schemas.resetConfirm.parse(req.body);
      await identity.confirmPasswordReset(b.token, b.newPassword);
      return reply.status(204).send();
    });

    v1.get('/users/me', { preHandler: auth }, async req => identity.me(req.user!));
    // Two-factor sign-in (FR-IDN-21, FR-ADM-02; ADR-024)
    v1.post('/users/me/two-factor/setup', { preHandler: auth }, async req => identity.setupTwoFactor(req.user!, schemas.password.parse(req.body).password));
    v1.post('/users/me/two-factor/enable', { preHandler: auth }, async req => identity.enableTwoFactor(req.user!, schemas.code.parse(req.body).code, ctx(req)));
    v1.post('/users/me/two-factor/recovery-codes', { preHandler: auth }, async req =>
      identity.regenerateRecoveryCodes(req.user!, schemas.code.parse(req.body).code, ctx(req)));
    v1.post('/users/me/two-factor/disable', { preHandler: auth }, async (req, reply) => {
      const b = schemas.disableTwoFactor.parse(req.body);
      await identity.disableTwoFactor(req.user!, b.password, b.code, ctx(req));
      return reply.status(204).send();
    });
    v1.patch('/users/me', { preHandler: auth }, async req => identity.updateMe(req.user!, schemas.updateMe.parse(req.body)));
    v1.post('/users/me/password', { preHandler: auth }, async (req, reply) => {
      const b = schemas.changePassword.parse(req.body);
      await identity.changePassword(req.user!, b.currentPassword, b.newPassword, ctx(req));
      return reply.status(204).send();
    });
    v1.get('/users/me/sessions', { preHandler: auth }, async req => ({ items: await identity.listSessions(req.user!) }));
    v1.delete('/users/me/sessions/:id', { preHandler: auth }, async (req, reply) => {
      await identity.revokeSession(req.user!, schemas.id.parse(req.params).id, ctx(req));
      return reply.status(204).send();
    });
    v1.get('/users/me/security-events', { preHandler: auth }, async req => ({ items: await identity.securityEvents(req.user!) }));

    v1.get('/admin/users', { preHandler: admin }, async req => {
      const q = schemas.search.parse(req.query);
      return { items: await identity.searchUsers(q.q, q.limit) };
    });
    v1.post('/admin/users/:id/deactivate', { preHandler: admin }, async (req, reply) => {
      await identity.setActive(req.user!, schemas.id.parse(req.params).id, false, schemas.reason.parse(req.body)?.reason);
      return reply.status(204).send();
    });
    v1.post('/admin/users/:id/reactivate', { preHandler: admin }, async (req, reply) => {
      await identity.setActive(req.user!, schemas.id.parse(req.params).id, true, schemas.reason.parse(req.body)?.reason);
      return reply.status(204).send();
    });
    v1.post('/admin/users/:id/two-factor/reset', { preHandler: superAdmin }, async (req, reply) => {
      await identity.resetTwoFactor(req.user!, schemas.id.parse(req.params).id, schemas.reason.parse(req.body)?.reason);
      return reply.status(204).send();
    });
    v1.put('/admin/users/:id/roles', { preHandler: superAdmin }, async req => {
      const b = schemas.roles.parse(req.body);
      return identity.setRoles(req.user!, schemas.id.parse(req.params).id, b.roles, b.reason);
    });
  }, { prefix: '/v1' });

  return app;
}
