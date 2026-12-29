import type { FastifyRequest } from 'fastify';
import { createHttpApp, requireAuth, badRequest, notFound, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import type { GenerationService } from './requests.js';
import type { DesignService } from './designs.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  generation: GenerationService;
  designs: DesignService;
  /** Guest view of share links (FR-EXP-01..09); without it the route answers 404. */
  shared?: (token: string) => Promise<unknown>;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/design-svc.yaml (NFR-SEC-06).
const uuid = z.string().uuid();
const S = {
  projectId: z.object({ projectId: uuid }),
  requestId: z.object({ designRequestId: uuid }),
  designId: z.object({ designId: uuid }),
  version: z.object({ designId: uuid, versionId: uuid }),
  page: z.object({ cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }),
  generate: z.object({ reqVersionId: uuid.optional(), seed: z.number().int().min(0).max(4294967295).optional() }).strict(),
  command: z.object({ baseRevision: z.number().int().min(0), command: z.unknown(), clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() }).strict(),
  saveVersion: z.object({ label: z.string().trim().min(1).max(120).optional() }).strict(),
  select: z.object({ designId: uuid }).strict(),
  shareToken: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }),
};

/** requireAuth has already checked the header; the same token is forwarded to project-svc and site-svc. */
const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);
function idempotencyKey(req: FastifyRequest) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !key || key.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
  return key;
}

export function buildApp({ config, logger, verify, generation, designs, shared, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    // ---- generation (FR-GEN-01..06, 20..24, 29..34)
    v1.get('/projects/:projectId/design-requests', auth, async req => {
      const p = S.page.parse(req.query);
      return generation.list(S.projectId.parse(req.params).projectId, bearer(req), p.cursor, p.limit);
    });
    v1.post('/projects/:projectId/design-requests', auth, async (req, reply) => {
      const key = idempotencyKey(req);
      const body = S.generate.parse(req.body ?? {});
      return reply.status(202).send(await generation.create(req.user!, bearer(req), S.projectId.parse(req.params).projectId, body, key));
    });
    v1.get('/design-requests/:designRequestId', auth, async req => generation.get(S.requestId.parse(req.params).designRequestId, bearer(req)));
    v1.post('/design-requests/:designRequestId/cancel', auth, async req =>
      generation.cancel(req.user!, bearer(req), S.requestId.parse(req.params).designRequestId));

    // ---- designs (FR-GEN-25..28, FR-EDT)
    v1.get('/projects/:projectId/designs', auth, async req => designs.listForProject(S.projectId.parse(req.params).projectId, bearer(req)));
    v1.put('/projects/:projectId/selected-design', auth, async req =>
      designs.select(req.user!, bearer(req), S.projectId.parse(req.params).projectId, S.select.parse(req.body).designId));
    v1.get('/designs/:designId', auth, async req => designs.get(S.designId.parse(req.params).designId, bearer(req)));
    v1.post('/designs/:designId/commands', auth, async req => {
      const b = S.command.parse(req.body);
      return designs.command(req.user!, bearer(req), S.designId.parse(req.params).designId, b.baseRevision, b.command, b.clientId);
    });
    v1.get('/designs/:designId/versions', auth, async req => {
      const p = S.page.parse(req.query);
      return designs.listVersions(S.designId.parse(req.params).designId, bearer(req), p.cursor, p.limit);
    });
    v1.post('/designs/:designId/versions', auth, async (req, reply) => {
      const key = idempotencyKey(req);
      const b = S.saveVersion.parse(req.body ?? {});
      return reply.status(201).send(await designs.saveVersion(req.user!, bearer(req), S.designId.parse(req.params).designId, b.label, key));
    });
    v1.get('/designs/:designId/versions/:versionId', auth, async req => {
      const p = S.version.parse(req.params);
      return designs.getVersion(p.designId, p.versionId, bearer(req));
    });

    // ---- guest view of a share link: no account; the token is the permission (FR-EXP-01..09)
    v1.get('/shared/:token/design', async (req, reply) => {
      reply.header('x-robots-tag', 'noindex, nofollow, noarchive'); // FR-EXP-09
      reply.header('cache-control', 'private, no-store');
      const p = S.shareToken.safeParse(req.params);
      if (!p.success || !shared) throw notFound('this link is invalid, expired or revoked');
      return shared(p.data.token);
    });
  }, { prefix: '/v1' });

  return app;
}
