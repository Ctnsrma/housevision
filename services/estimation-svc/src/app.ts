import type { FastifyRequest } from 'fastify';
import { badRequest, createHttpApp, requireAuth, requireRole, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import { catalogInput, type Catalogs } from './catalogs.js';
import type { EstimateService } from './estimates.js';
import type { PriceService } from './prices.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  catalogs: Catalogs;
  estimates: EstimateService;
  prices: PriceService;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/estimation-svc.yaml (NFR-SEC-06).
const uuid = z.string().uuid();
const S = {
  projectId: z.object({ projectId: uuid }),
  estimateId: z.object({ estimateId: uuid }),
  price: z.object({ projectId: uuid, itemId: z.string().regex(/^[a-z0-9-]{1,64}$/) }),
  version: z.object({ catalogVersion: z.string().regex(/^[A-Z]{2}(-[A-Z0-9]+)*@[0-9]+$/, 'not a catalog version') }),
  region: z.object({ region: z.string().regex(/^[A-Za-z]{2}(-[A-Za-z0-9]+)*$/) }),
  optionalRegion: z.object({ region: z.string().regex(/^[A-Za-z]{2}(-[A-Za-z0-9]+)*$/).optional() }),
  context: z.object({ designId: uuid }),
  costModel: z.object({ reqVersionId: uuid, floors: z.coerce.number().int().min(1).max(4) }),
  list: z.object({ designId: uuid.optional(), cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }),
  create: z.object({ designId: uuid, versionId: uuid, contingencyPct: z.number().min(0).max(30).default(10) }).strict(),
  setPrice: z.object({ pricePaise: z.number().int().min(1).max(1e11), note: z.string().max(200).nullish() }).strict(),
};

/** requireAuth has already checked the header; the same token is forwarded to the services this one reads from. */
const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);

export function buildApp({ config, logger, verify, catalogs, estimates, prices, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };
  // Admin matrix (ROLES.md 7): regional rules, prices and factors belong to the Content Admin and Super Admin.
  const admin = { preHandler: [requireAuth(verify), requireRole('content_admin', 'super_admin')] };

  app.register(async v1 => {
    // ---- price catalogs
    v1.get('/price-catalogs', auth, async req => catalogs.list(S.optionalRegion.parse(req.query).region));
    v1.post('/price-catalogs', admin, async (req, reply) => reply.status(201).send(await catalogs.publish(req.user!, catalogInput.parse(req.body))));
    v1.get('/price-catalogs/current', auth, async req => catalogs.forRegion(S.region.parse(req.query).region));
    v1.get('/price-catalogs/:catalogVersion', auth, async (req, reply) => {
      reply.header('cache-control', 'private, max-age=86400, immutable');
      return catalogs.get(S.version.parse(req.params).catalogVersion);
    });

    // ---- estimates (FR-EST)
    v1.get('/projects/:projectId/estimates/context', auth, async req =>
      estimates.context(S.projectId.parse(req.params).projectId, S.context.parse(req.query).designId, bearer(req)));
    v1.get('/projects/:projectId/cost-model', auth, async req => {
      const q = S.costModel.parse(req.query);
      return estimates.costModel(S.projectId.parse(req.params).projectId, q.reqVersionId, q.floors, bearer(req));
    });
    v1.get('/projects/:projectId/estimates', auth, async req =>
      estimates.list(S.projectId.parse(req.params).projectId, bearer(req), S.list.parse(req.query)));
    v1.post('/projects/:projectId/estimates', auth, async (req, reply) => {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !key || key.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
      const projectId = S.projectId.parse(req.params).projectId;
      return reply.status(201).send(await estimates.create(req.user!, bearer(req), projectId, S.create.parse(req.body), key));
    });
    v1.get('/estimates/:estimateId', auth, async req => estimates.get(S.estimateId.parse(req.params).estimateId, bearer(req)));

    // ---- the project's own prices (FR-EST-10)
    v1.get('/projects/:projectId/prices', auth, async req => prices.list(S.projectId.parse(req.params).projectId, bearer(req)));
    v1.put('/projects/:projectId/prices/:itemId', auth, async req => {
      const p = S.price.parse(req.params);
      return prices.put(req.user!, bearer(req), p.projectId, p.itemId, S.setPrice.parse(req.body));
    });
    v1.delete('/projects/:projectId/prices/:itemId', auth, async (req, reply) => {
      const p = S.price.parse(req.params);
      await prices.remove(bearer(req), p.projectId, p.itemId);
      return reply.status(204).send();
    });
  }, { prefix: '/v1' });

  return app;
}
