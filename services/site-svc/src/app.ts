import type { FastifyRequest } from 'fastify';
import { createHttpApp, requireAuth, requireRole, badRequest, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import { requirementDocument, type RequirementsService } from './requirements.js';
import { siteInput, foundationQuery, type SiteService } from './site.js';
import type { RuleSets } from './rules.js';
import { ruleSetInput } from './rule-input.js';

export interface Deps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  requirements: RequirementsService;
  site: SiteService;
  rules: RuleSets;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/site-svc.yaml (NFR-SEC-06).
const S = {
  projectId: z.object({ projectId: z.string().uuid() }),
  version: z.object({ projectId: z.string().uuid(), versionId: z.string().uuid() }),
  ruleSet: z.object({ ruleSetVersion: z.string().regex(/^[A-Z]{2}(-[A-Z0-9]+)*@[0-9]+$/, 'not a rule-set version') }),
  page: z.object({ cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }),
  region: z.object({ region: z.string().regex(/^[A-Za-z]{2}(-[A-Za-z0-9]+)*$/).optional() }),
  latest: z.object({ complete: z.enum(['true', 'false']).optional() }),
  save: z.object({ document: requirementDocument, complete: z.boolean().default(false) }).strict(),
  draft: z.object({ document: z.unknown() }).strict(),
};

/** requireAuth has already checked the header; the same token is forwarded to project-svc for membership. */
const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);

export function buildApp({ config, logger, verify, requirements, site, rules, healthChecks }: Deps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    // ---- requirements (FR-REQ)
    v1.get('/projects/:projectId/requirements', auth, async req => {
      const p = S.page.parse(req.query);
      return requirements.list(S.projectId.parse(req.params).projectId, bearer(req), p.cursor, p.limit);
    });
    v1.post('/projects/:projectId/requirements', auth, async (req, reply) => {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !key || key.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
      const projectId = S.projectId.parse(req.params).projectId;
      const b = S.save.parse(req.body);
      return reply.status(201).send(await requirements.save(req.user!, bearer(req), projectId, b.document, b.complete, key));
    });
    v1.get('/projects/:projectId/requirements/draft', auth, async req => requirements.getDraft(S.projectId.parse(req.params).projectId, bearer(req)));
    v1.put('/projects/:projectId/requirements/draft', auth, async req =>
      requirements.putDraft(req.user!, bearer(req), S.projectId.parse(req.params).projectId, S.draft.parse(req.body).document));
    v1.get('/projects/:projectId/requirements/latest', auth, async req =>
      requirements.latest(S.projectId.parse(req.params).projectId, bearer(req), S.latest.parse(req.query).complete === 'true'));
    v1.get('/projects/:projectId/requirements/:versionId', auth, async req => {
      const p = S.version.parse(req.params);
      return requirements.get(p.projectId, bearer(req), p.versionId);
    });

    // ---- site (FR-SITE), advisory
    v1.get('/projects/:projectId/site', auth, async req => site.get(S.projectId.parse(req.params).projectId, bearer(req)));
    v1.put('/projects/:projectId/site', auth, async req =>
      site.put(req.user!, bearer(req), S.projectId.parse(req.params).projectId, siteInput.parse(req.body)));
    v1.get('/projects/:projectId/site/foundation-suggestion', auth, async req =>
      site.foundation(S.projectId.parse(req.params).projectId, bearer(req), foundationQuery.parse(req.query)));
    v1.get('/projects/:projectId/site/rules', auth, async req => requirements.rulesFor(S.projectId.parse(req.params).projectId, bearer(req)));

    // ---- rule sets (any signed-in caller reads; immutable per version). Content Admin publishes (ROLES Matrix 4).
    v1.get('/rule-sets', auth, async req => ({ items: await rules.list(S.region.parse(req.query).region) }));
    v1.post('/rule-sets', { preHandler: [requireAuth(verify), requireRole('content_admin', 'super_admin')] }, async (req, reply) =>
      reply.status(201).send(await rules.publish(req.user!, ruleSetInput.parse(req.body))));
    v1.get('/rule-sets/:ruleSetVersion', auth, async (req, reply) => {
      reply.header('cache-control', 'private, max-age=86400, immutable');
      return rules.get(S.ruleSet.parse(req.params).ruleSetVersion);
    });
  }, { prefix: '/v1' });

  return app;
}
