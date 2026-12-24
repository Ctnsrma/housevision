import type { FastifyRequest } from 'fastify';
import { badRequest, createHttpApp, requireAuth, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import type { ThreadService } from './threads.js';
import type { ReviewService } from './reviews.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  threads: ThreadService;
  reviews: ReviewService;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/collab-svc.yaml (NFR-SEC-06).
const uuid = z.string().uuid();
const body = z.string().trim().min(1).max(4000);
const mentions = z.array(uuid).max(20).optional();
const anchor = z.object({
  floor: z.number().int().min(0).max(3), x: z.number().min(-1000).max(10000), y: z.number().min(-1000).max(10000),
  elementId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(), view: z.enum(['plan', '3d']).default('plan'),
}).strict();
const S = {
  projectId: z.object({ projectId: uuid }),
  threadId: z.object({ threadId: uuid }),
  reviewId: z.object({ reviewId: uuid }),
  threadQuery: z.object({ designId: uuid.optional(), status: z.enum(['open', 'resolved']).optional(), author: uuid.optional(), floor: z.coerce.number().int().min(0).max(3).optional() }),
  newThread: z.object({ designId: uuid, anchor, body, mentions }).strict(),
  reply: z.object({ body, mentions }).strict(),
  reviewQuery: z.object({ designId: uuid.optional() }),
  submit: z.object({ designId: uuid, versionId: uuid, reviewers: z.array(uuid).max(20) }).strict(),
  decide: z.object({ decision: z.enum(['approve', 'request_changes']), comment: z.string().max(4000).optional() }).strict(),
};

/** requireAuth has already checked the header; the same token is forwarded to the services this one reads from. */
const bearer = (req: FastifyRequest) => req.headers.authorization!.slice(7);
const key = (req: FastifyRequest) => {
  const k = req.headers['idempotency-key'];
  if (typeof k !== 'string' || !k || k.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
  return k;
};

export function buildApp({ config, logger, verify, threads, reviews, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    // ---- comments (FR-COL-21..25, 27)
    v1.get('/projects/:projectId/threads', auth, async req =>
      threads.list(S.projectId.parse(req.params).projectId, bearer(req), S.threadQuery.parse(req.query)));
    v1.post('/projects/:projectId/threads', auth, async (req, reply) =>
      reply.status(201).send(await threads.create(req.user!, bearer(req), S.projectId.parse(req.params).projectId, S.newThread.parse(req.body), key(req))));
    v1.post('/threads/:threadId/comments', auth, async (req, reply) =>
      reply.status(201).send(await threads.reply(req.user!, bearer(req), S.threadId.parse(req.params).threadId, S.reply.parse(req.body))));
    v1.post('/threads/:threadId/resolve', auth, async req => threads.setStatus(req.user!, bearer(req), S.threadId.parse(req.params).threadId, 'resolved'));
    v1.post('/threads/:threadId/reopen', auth, async req => threads.setStatus(req.user!, bearer(req), S.threadId.parse(req.params).threadId, 'open'));

    // ---- reviews (FR-COL-28..32)
    v1.get('/projects/:projectId/reviews', auth, async req =>
      reviews.list(S.projectId.parse(req.params).projectId, bearer(req), S.reviewQuery.parse(req.query).designId));
    v1.post('/projects/:projectId/reviews', auth, async (req, reply) =>
      reply.status(201).send(await reviews.submit(req.user!, bearer(req), S.projectId.parse(req.params).projectId, S.submit.parse(req.body), key(req))));
    v1.get('/reviews/:reviewId', auth, async req => reviews.get(S.reviewId.parse(req.params).reviewId, bearer(req)));
    v1.post('/reviews/:reviewId/decisions', auth, async (req, reply) =>
      reply.status(201).send(await reviews.decide(req.user!, bearer(req), S.reviewId.parse(req.params).reviewId, S.decide.parse(req.body))));
    v1.post('/reviews/:reviewId/cancel', auth, async req => reviews.cancel(req.user!, bearer(req), S.reviewId.parse(req.params).reviewId));
  }, { prefix: '/v1' });

  return app;
}
