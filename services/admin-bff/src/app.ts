import type { FastifyRequest } from 'fastify';
import { createHttpApp, requireAuth, requireRole, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import { ADMIN_ROLES, areasFor, type AuditLog } from './audit.js';
import { latestPerRegion, type Upstream } from './upstream.js';

export interface Deps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  audit: AuditLog;
  upstream: Upstream;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/admin-bff.yaml (NFR-SEC-06).
const S = {
  audit: z.object({
    area: z.enum(['content', 'users', 'billing']).optional(),
    targetId: z.string().min(1).max(200).optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
};

const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);

/**
 * The admin console's backend (HLD 2 edge). It owns what no other service does: the permanent audit log and the
 * names that go with it. Changes themselves go to the owning services through the gateway; this service never
 * writes to them and never reads their databases.
 */
export function buildApp({ config, logger, verify, audit, upstream, healthChecks }: Deps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const admin = { preHandler: [requireAuth(verify), requireRole(...ADMIN_ROLES)] };

  app.register(async v1 => {
    v1.get('/admin/audit', admin, async req => audit.list(req.user!, S.audit.parse(req.query)));

    /** The console's home: what this admin can act on, in one call. A section whose service is down says so; the rest still loads. */
    v1.get('/admin/overview', admin, async req => {
      const u = req.user!;
      const areas = areasFor(u);
      const content = areas.includes('content');
      const section = async <T>(on: boolean, load: () => Promise<T>) => {
        if (!on) return undefined;
        try { return { items: await load() }; }
        catch (err) { req.log.warn({ err }, 'overview section unavailable'); return { unavailable: true as const }; }
      };
      const [ruleSets, catalogs, recent] = await Promise.all([
        section(content, async () => latestPerRegion(await upstream.ruleSets(bearer(req)))),
        section(content, async () => latestPerRegion(await upstream.catalogs(bearer(req)))),
        section(areas.length > 0, async () => (await audit.list(u, { limit: 5 })).items),
      ]);
      return { roles: u.roles, areas, ruleSets, catalogs, recent };
    });
  }, { prefix: '/v1' });

  return app;
}
