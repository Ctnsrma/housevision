import { createHttpApp, requireAuth, badRequest, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import { ROLES, INVITABLE_ROLES, STATUSES } from './core.js';
import type { ProjectsService } from './projects.js';
import type { MembersService } from './members.js';
import type { ShareLinksService } from './shares.js';

export interface Deps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  projects: ProjectsService;
  members: MembersService;
  shares: ShareLinksService;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/project-svc.yaml (NFR-SEC-06).
const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict();
const S = {
  projectId: z.object({ projectId: z.string().uuid() }),
  member: z.object({ projectId: z.string().uuid(), userId: z.string().uuid() }),
  invitation: z.object({ projectId: z.string().uuid(), invitationId: z.string().uuid() }),
  token: z.object({ token: z.string().min(1).max(200) }),
  linkId: z.object({ linkId: z.string().uuid() }),
  create: z.object({
    name: z.string().trim().min(1).max(120),
    region: z.string().trim().min(2).max(64),
    description: z.string().max(2000).nullable().optional(),
    location: location.nullable().optional(),
  }).strict(),
  update: z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(2000).nullable().optional(),
    location: location.nullable().optional(),
  }).strict().refine(o => Object.keys(o).length > 0, 'nothing to update'),
  list: z.object({
    q: z.string().max(100).optional(),
    status: z.enum(STATUSES).optional(),
    role: z.enum(ROLES).optional(),
    state: z.enum(['active', 'archived', 'trashed']).default('active'),
    sort: z.enum(['updated', 'created', 'name']).default('updated'),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
  page: z.object({ cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }),
  confirm: z.object({ confirmName: z.string() }).strict(),
  invite: z.object({ email: z.string().trim().email().max(254), role: z.enum(INVITABLE_ROLES) }).strict(),
  role: z.object({ role: z.enum(INVITABLE_ROLES) }).strict(),
  offer: z.object({ userId: z.string().uuid() }).strict(),
  share: z.object({
    versionMode: z.enum(['latest_approved', 'fixed']).default('latest_approved'),
    versionId: z.string().uuid().optional(),
    shows: z.object({
      model3d: z.boolean().default(true), plans2d: z.boolean().default(true),
      estimate: z.boolean().default(false), siteAnalysis: z.boolean().default(false),
    }).strict().prefault({}),
    expiresAt: z.string().datetime().nullable().optional(),
  }).strict(),
};

export function buildApp({ config, logger, verify, projects, members, shares, healthChecks }: Deps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    // ---- projects
    v1.get('/projects', auth, async req => projects.list(req.user!, S.list.parse(req.query)));
    v1.post('/projects', auth, async (req, reply) => {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !key || key.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
      return reply.status(201).send(await projects.create(req.user!, S.create.parse(req.body), key));
    });
    v1.get('/projects/:projectId', auth, async req => projects.get(req.user!, S.projectId.parse(req.params).projectId));
    v1.patch('/projects/:projectId', auth, async req => projects.update(req.user!, S.projectId.parse(req.params).projectId, S.update.parse(req.body)));
    v1.delete('/projects/:projectId', auth, async (req, reply) => {
      await projects.trash(req.user!, S.projectId.parse(req.params).projectId, S.confirm.parse(req.body).confirmName);
      return reply.status(204).send();
    });
    for (const action of ['archive', 'restore', 'reopen'] as const) {
      v1.post(`/projects/:projectId/${action}`, auth, async (req, reply) => {
        await projects[action](req.user!, S.projectId.parse(req.params).projectId);
        return reply.status(204).send();
      });
    }
    v1.get('/projects/:projectId/membership', auth, async req => projects.membership(req.user!, S.projectId.parse(req.params).projectId));
    v1.get('/projects/:projectId/activity', auth, async req => {
      const p = S.page.parse(req.query);
      return projects.activity(req.user!, S.projectId.parse(req.params).projectId, p.cursor, p.limit);
    });

    // ---- members & invitations
    v1.get('/projects/:projectId/members', auth, async req => ({ items: await members.list(req.user!, S.projectId.parse(req.params).projectId) }));
    v1.patch('/projects/:projectId/members/:userId', auth, async req => {
      const p = S.member.parse(req.params);
      return members.changeRole(req.user!, p.projectId, p.userId, S.role.parse(req.body).role);
    });
    v1.delete('/projects/:projectId/members/:userId', auth, async (req, reply) => {
      const p = S.member.parse(req.params);
      await members.remove(req.user!, p.projectId, p.userId);
      return reply.status(204).send();
    });
    v1.get('/projects/:projectId/invitations', auth, async req => ({ items: await members.listInvitations(req.user!, S.projectId.parse(req.params).projectId) }));
    v1.post('/projects/:projectId/invitations', auth, async (req, reply) => {
      const b = S.invite.parse(req.body);
      return reply.status(201).send(await members.invite(req.user!, S.projectId.parse(req.params).projectId, b.email, b.role));
    });
    v1.delete('/projects/:projectId/invitations/:invitationId', auth, async (req, reply) => {
      const p = S.invitation.parse(req.params);
      await members.cancelInvitation(req.user!, p.projectId, p.invitationId);
      return reply.status(204).send();
    });
    v1.get('/invitations/:token', async req => members.preview(S.token.parse(req.params).token));
    v1.post('/invitations/:token/accept', auth, async req => members.accept(req.user!, S.token.parse(req.params).token));
    v1.post('/invitations/:token/decline', async (req, reply) => {
      await members.decline(S.token.parse(req.params).token);
      return reply.status(204).send();
    });
    v1.post('/projects/:projectId/ownership-transfer', auth, async (req, reply) => {
      await members.offerOwnership(req.user!, S.projectId.parse(req.params).projectId, S.offer.parse(req.body).userId);
      return reply.status(202).send();
    });
    v1.delete('/projects/:projectId/ownership-transfer', auth, async (req, reply) => {
      await members.withdrawOwnershipOffer(req.user!, S.projectId.parse(req.params).projectId);
      return reply.status(204).send();
    });
    v1.post('/projects/:projectId/ownership-transfer/accept', auth, async (req, reply) => {
      await members.acceptOwnership(req.user!, S.projectId.parse(req.params).projectId);
      return reply.status(204).send();
    });

    // ---- share links
    v1.get('/projects/:projectId/share-links', auth, async req => ({ items: await shares.list(req.user!, S.projectId.parse(req.params).projectId) }));
    v1.post('/projects/:projectId/share-links', auth, async (req, reply) =>
      reply.status(201).send(await shares.create(req.user!, S.projectId.parse(req.params).projectId, S.share.parse(req.body))));
    v1.delete('/share-links/:linkId', auth, async (req, reply) => {
      await shares.revoke(req.user!, S.linkId.parse(req.params).linkId);
      return reply.status(204).send();
    });
    v1.get('/shared/:token', async (req, reply) => {
      reply.header('x-robots-tag', 'noindex, nofollow, noarchive'); // FR-EXP-09
      return shares.resolve(S.token.parse(req.params).token);
    });
  }, { prefix: '/v1' });

  return app;
}
