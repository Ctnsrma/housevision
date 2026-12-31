import { createHash } from 'node:crypto';
import replyFrom from '@fastify/reply-from';
import cors from '@fastify/cors';
import type { FastifyReply } from 'fastify';
import {
  createHttpApp, notFound, badRequest, unauthorized, tooManyRequests, ProblemError, PROBLEM_CONTENT_TYPE, CORRELATION_HEADER,
  type AuthUser, type Logger,
} from '@housevision/shared';
import type { Config } from './config.js';
import { matchRoute, isPublic, isLogin, isRefresh, type Upstream } from './routes.js';
import type { RateLimiter } from './rate-limit.js';

export interface Deps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  limiter: RateLimiter;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// NFR-SEC-10. API responses only; the web app's CSP is set where it is served (NFR-SEC-07).
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-site',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32); // no raw emails in limiter keys

export function buildApp({ config, logger, verify, limiter, healthChecks }: Deps) {
  const app = createHttpApp({
    service: config.SERVICE_NAME, logger, healthChecks,
    fastifyOptions: { trustProxy: config.TRUST_PROXY, bodyLimit: config.BODY_LIMIT_BYTES },
  });
  const upstreams: Record<Upstream, string | undefined> = {
    identity: config.IDENTITY_URL, project: config.PROJECT_URL, site: config.SITE_URL, design: config.DESIGN_URL, estimation: config.ESTIMATION_URL, collab: config.COLLAB_URL, admin: config.ADMIN_URL,
    notification: config.NOTIFICATION_URL, billing: config.BILLING_URL, ai: config.AI_URL, export: config.EXPORT_URL,
  };

  app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', CORRELATION_HEADER],
    exposedHeaders: [CORRELATION_HEADER, 'retry-after', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset'],
    maxAge: 600,
  });
  // Mail clients send one-click unsubscribe as a form (RFC 8058); pass it through untouched.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
  // A payment webhook is signed over its exact bytes (FR-BIL-09): pass it on as received, never re-serialised.
  const json = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) =>
    req.url.startsWith('/v1/billing/webhooks/') ? done(null, body) : json(req, body as string, done));
  app.register(replyFrom, {
    undici: { headersTimeout: config.UPSTREAM_TIMEOUT_MS, bodyTimeout: config.UPSTREAM_TIMEOUT_MS },
  });

  app.addHook('onSend', async (req, reply) => {
    // A service that sets its own CSP (e.g. a printable invoice with inline styles) keeps it.
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (k !== 'content-security-policy' || !reply.hasHeader(k)) reply.header(k, v);
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    if (req.url.startsWith('/v1/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  /** Count one hit; 429 when over. Fails open if the counter store is down (availability over strictness). */
  async function limit(reply: FastifyReply, key: string, max: number) {
    let r;
    try { r = await limiter.hit(key, max, 60); }
    catch (err) { logger.warn({ err }, 'rate limiter unavailable; allowing request'); return; }
    reply.header('ratelimit-limit', max).header('ratelimit-remaining', r.remaining).header('ratelimit-reset', r.resetSec);
    if (!r.allowed) {
      reply.header('retry-after', r.resetSec);
      throw tooManyRequests('rate limit exceeded; retry later');
    }
  }

  app.all('/v1/*', async (req, reply) => {
    const path = req.url.split('?')[0];
    // Route on exactly what the upstream will see: refuse dot segments and empty segments (raw or %-encoded).
    if (/(^|\/)(\.|%2e){1,2}(\/|$)|\/\/|%2f|%5c|\\/i.test(path)) throw badRequest('invalid path');
    const upstream = matchRoute(path);
    if (!upstream) throw notFound(`no route ${req.method} ${path}`);

    if (isRefresh(req.method, path)) {
      await limit(reply, `refresh-ip:${req.ip}`, config.RATE_REFRESH_PER_IP_PER_MIN);
      const token = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
      if (typeof token === 'string') await limit(reply, `refresh:${sha(token)}`, config.RATE_REFRESH_PER_TOKEN_PER_MIN);
    } else if (isPublic(req.method, path)) {
      await limit(reply, `ip:${req.ip}`, config.RATE_AUTH_PER_IP_PER_MIN);
      const email = (req.body as { email?: unknown } | undefined)?.email;
      if (isLogin(req.method, path) && typeof email === 'string')
        await limit(reply, `login:${sha(email.trim().toLowerCase())}`, config.RATE_LOGIN_PER_ACCOUNT_PER_MIN);
    } else {
      const h = req.headers.authorization;
      if (!h?.startsWith('Bearer ')) throw unauthorized('missing bearer token');
      const user = await verify(h.slice(7)); // services verify again (defence in depth)
      await limit(reply, `user:${user.userId}`, config.RATE_API_PER_USER_PER_MIN);
    }

    const base = upstreams[upstream];
    if (!base) throw new ProblemError(503, 'unavailable', 'Service unavailable', `${upstream} service is not available`);

    const raw = typeof req.body === 'string' && req.url.startsWith('/v1/billing/webhooks/');
    return reply.from(base.replace(/\/$/, '') + req.url, {
      ...(raw ? { body: req.body, contentType: req.headers['content-type'] } : {}),
      rewriteRequestHeaders: (_r, headers) => ({
        ...headers,
        [CORRELATION_HEADER]: req.id,
        'x-forwarded-for': req.ip,
        'x-forwarded-proto': req.protocol,
      }),
      onError: (rep, { error }) => {
        const status = (error as { statusCode?: number }).statusCode === 504 ? 504 : 502;
        req.log.warn({ err: error, upstream }, 'upstream request failed');
        rep.status(status).type(PROBLEM_CONTENT_TYPE).send({
          type: 'https://housevision.dev/problems/upstream', title: status === 504 ? 'Upstream timeout' : 'Bad gateway',
          status, instance: req.url, correlationId: req.id,
        });
      },
    });
  });

  return app;
}
