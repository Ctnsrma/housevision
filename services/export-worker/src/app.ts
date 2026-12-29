import type { FastifyRequest } from 'fastify';
import { createHttpApp, requireAuth, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import type { ExportService } from './exports.js';
import { FORMATS } from './render/index.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  exports: ExportService;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/export-worker.yaml (NFR-SEC-06).
const S = {
  list: z.object({ projectId: z.string().uuid() }),
  id: z.object({ exportId: z.string().uuid() }),
  request: z.object({
    designId: z.string().uuid(),
    versionId: z.string().uuid(),
    format: z.enum(FORMATS),
    scale: z.union([z.literal(50), z.literal(100), z.literal(200)]).optional(),
    paper: z.enum(['A4', 'A3']).optional(),
  }).strict(),
  file: z.object({ expires: z.coerce.number().int().min(0), sig: z.string().min(1).max(100) }),
};

const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);

export function buildApp({ config, logger, verify, exports, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    v1.get('/exports', auth, async req => exports.list(req.user!, bearer(req), S.list.parse(req.query).projectId));
    v1.post('/exports', auth, async (req, reply) => reply.status(202).send(await exports.request(req.user!, bearer(req), S.request.parse(req.body))));
    v1.get('/exports/:exportId', auth, async req => exports.get(req.user!, bearer(req), S.id.parse(req.params).exportId));
    // The signed query is the permission (FR-EXP-21). Always a download, never shown inline: an SVG cannot run here.
    v1.get('/exports/:exportId/file', async (req, reply) => {
      const q = S.file.parse(req.query);
      const f = await exports.download(S.id.parse(req.params).exportId, q.expires, q.sig);
      return reply
        .header('content-type', f.contentType)
        .header('content-disposition', `attachment; filename="${f.fileName}"`)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-store')
        .header('x-robots-tag', 'noindex, nofollow')
        .send(f.data);
    });
  }, { prefix: '/v1' });

  return app;
}
