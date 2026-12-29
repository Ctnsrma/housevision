import Fastify, { LogController, type FastifyInstance, type FastifyError, type FastifyBaseLogger, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { CORRELATION_HEADER, enterCorrelation } from './correlation.js';
import { toProblem, fromZod, PROBLEM_CONTENT_TYPE, ProblemError, notFound } from './errors.js';
import type { Logger } from './logger.js';
import { captureError, httpDuration, httpRequests, routeLabel, setMetricsService, startMetricsServer } from './metrics.js';

export interface HttpAppOptions {
  service: string;
  logger: Logger;
  /** Extra readiness checks for /healthz (db ping etc.). Each returns true when healthy. */
  healthChecks?: Record<string, () => Promise<boolean>>;
  /** Extra Fastify options (trustProxy, bodyLimit...). */
  fastifyOptions?: Omit<FastifyServerOptions, 'loggerInstance' | 'logger' | 'genReqId'>;
}

/**
 * Fastify app with the HouseVision HTTP basics: correlation id (in/out header + logs),
 * RFC 7807 errors for every failure, problem 404s, GET /livez (the process answers) and GET /healthz (ready: its
 * dependencies answer too), and RED metrics for every request (NFR-OBS-01, 02, 04).
 */
export function createHttpApp(opts: HttpAppOptions): FastifyInstance {
  setMetricsService(opts.service);
  const app = Fastify({
    ...opts.fastifyOptions,
    loggerInstance: opts.logger as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }), // we log one line per request in onResponse
    genReqId: req => {
      const h = req.headers[CORRELATION_HEADER];
      const v = Array.isArray(h) ? h[0] : h;
      return v && /^[\w.-]{1,128}$/.test(v) ? v : crypto.randomUUID();
    },
  });

  app.addHook('onRequest', async (req, reply) => {
    enterCorrelation(req.id);
    reply.header(CORRELATION_HEADER, req.id);
  });
  app.addHook('onResponse', async (req, reply) => {
    const route = routeLabel(req.routeOptions.url, req.url, reply.statusCode);
    httpRequests.inc({ method: req.method, route, status: String(reply.statusCode) });
    httpDuration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
    req.log.info({ method: req.method, url: route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, 'request');
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    let mapped: unknown = err;
    if (err instanceof ZodError) mapped = fromZod(err);
    else if ('validation' in err && err.validation) mapped = new ProblemError(400, 'bad-request', 'Bad request', err.message);
    else if ('statusCode' in err && err.statusCode && err.statusCode < 500 && !(err instanceof ProblemError))
      mapped = new ProblemError(err.statusCode, 'bad-request', 'Bad request', err.message);
    const problem = toProblem(mapped, { instance: req.url, correlationId: req.id });
    if (!(mapped instanceof ProblemError)) captureError(req.log, err, 'http', { route: req.routeOptions.url ?? 'unmatched' }); // deliberate ProblemErrors are not crashes
    reply.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(problem);
  });
  app.setNotFoundHandler((req, reply) => {
    reply.status(404).type(PROBLEM_CONTENT_TYPE).send(notFound(`no route ${req.method} ${req.url}`).toProblem({ instance: req.url, correlationId: req.id }));
  });

  app.get('/livez', async () => ({ status: 'ok', service: opts.service }));
  app.get('/healthz', async (_req, reply) => {
    const checks: Record<string, 'ok' | 'fail'> = {};
    for (const [name, check] of Object.entries(opts.healthChecks ?? {}))
      checks[name] = await check().then(ok => (ok ? 'ok' : 'fail'), () => 'fail' as const);
    const healthy = Object.values(checks).every(c => c === 'ok');
    reply.status(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'fail', service: opts.service, ...(Object.keys(checks).length ? { checks } : {}) });
  });

  return app;
}

/**
 * Listen and close cleanly on SIGTERM/SIGINT (containers). onClose runs after the server stops accepting requests.
 * Also serves /metrics on METRICS_PORT (default 9464; "off" turns it off) and logs crashes with a fingerprint.
 */
export async function startHttpApp(app: FastifyInstance, port: number, onClose: () => Promise<void> = async () => {}): Promise<void> {
  const metricsPort = process.env.METRICS_PORT ?? '9464';
  // Several services run straight on one host in development share the default port: the first gets it, the rest
  // warn and run without metrics instead of failing to start (containers each have their own).
  const metrics = metricsPort === 'off' ? undefined : await startMetricsServer(Number(metricsPort), app.log as Logger)
    .catch((err: NodeJS.ErrnoException) => { app.log.warn({ err, port: metricsPort }, 'metrics port unavailable; running without /metrics'); return undefined; });
  app.addHook('onClose', async () => { metrics?.close(); });
  // Log the cause with a fingerprint, then exit as Node would: the process may be in an unknown state, and the
  // container's restart policy starts a clean one (crash-only, NFR-REL-01).
  process.once('unhandledRejection', err => { captureError(app.log, err, 'unhandledRejection'); process.exit(1); });
  process.once('uncaughtException', err => { captureError(app.log, err, 'uncaughtException'); process.exit(1); });
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try { await app.close(); await onClose(); process.exit(0); }
    catch (err) { app.log.error({ err }, 'shutdown failed'); process.exit(1); }
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
  await app.listen({ port, host: '0.0.0.0' });
}
