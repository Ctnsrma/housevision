import { createHash } from 'node:crypto';
import http from 'node:http';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { Logger } from './logger.js';

/**
 * RED metrics, event and job metrics, and error counts for one service process (NFR-OBS-02, 06; ADR-034).
 * One registry per process: a process is one service. Served on an internal port by startMetricsServer, never on the
 * public port, so the gateway does not expose it.
 */
export const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry, prefix: 'hv_' });

let serviceLabelSet = false;
/** Label every series with the service name (first call wins; one process is one service). */
export function setMetricsService(service: string): void {
  if (serviceLabelSet) return;
  metricsRegistry.setDefaultLabels({ service });
  serviceLabelSet = true;
}

export const httpRequests = new Counter({
  name: 'hv_http_requests_total', help: 'HTTP requests handled, by route template and status code.',
  labelNames: ['method', 'route', 'status'] as const, registers: [metricsRegistry],
});
export const httpDuration = new Histogram({
  name: 'hv_http_request_duration_seconds', help: 'HTTP request latency, by route template.',
  labelNames: ['method', 'route'] as const, registers: [metricsRegistry],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 90],
});
export const eventsHandled = new Counter({
  name: 'hv_events_handled_total', help: 'Events taken from a queue, by type and outcome (processed, duplicate, retry, dead).',
  labelNames: ['queue', 'type', 'outcome'] as const, registers: [metricsRegistry],
});
/** For job queues (generation.requested, export.requested) this is the job duration. */
export const eventDuration = new Histogram({
  name: 'hv_event_handling_duration_seconds', help: 'Time to handle one event or job, by type.',
  labelNames: ['queue', 'type'] as const, registers: [metricsRegistry],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300],
});
export const errorsTotal = new Counter({
  name: 'hv_errors_total', help: 'Unexpected errors (not deliberate problem responses), by error type and where they happened.',
  labelNames: ['type', 'where'] as const, registers: [metricsRegistry],
});

const outboxSources = new Set<() => Promise<number>>();
new Gauge({
  name: 'hv_outbox_pending', help: 'Events written to the outbox and not yet published to the broker.',
  registers: [metricsRegistry],
  async collect() {
    let total = 0;
    for (const count of outboxSources) total += await count().catch(() => 0);
    this.set(total);
  },
});
/** Count unpublished outbox rows at scrape time. Returns a function that stops counting. */
export function trackOutbox(count: () => Promise<number>): () => void {
  outboxSources.add(count);
  return () => { outboxSources.delete(count); };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A low-cardinality route label: the route template when the framework matched one, otherwise the path with ids,
 * numbers and tokens replaced by :id (the gateway's catch-all proxy route), and 'unmatched' for 404s.
 */
export function routeLabel(template: string | undefined, url: string, status: number): string {
  if (template && !template.includes('*')) return template;
  if (!template && status === 404) return 'unmatched';
  const path = url.split('?')[0];
  return path.split('/').map(s => (UUID.test(s) || /^\d+$/.test(s) || /^[A-Za-z0-9_-]{20,}$/.test(s) ? ':id' : s)).join('/').slice(0, 120);
}

/**
 * Group errors by cause (NFR-OBS-06): the error type plus the first stack frame in our own code, without line and
 * column, so the same bug gives the same fingerprint across deploys that only move lines.
 */
export function errorFingerprint(err: unknown): string {
  const e = err instanceof Error ? err : new Error(String(err));
  const frame = (e.stack ?? '').split('\n').slice(1).map(l => l.trim())
    .find(l => l.startsWith('at ') && !l.includes('node_modules') && !l.includes('node:')) ?? '';
  const where = frame.replace(/:\d+:\d+\)?$/, '').replace(/^at /, '').replace(/\(?(file:\/\/\/)?.*[\\/](services|packages|apps)[\\/]/, '$2/');
  return createHash('sha256').update(`${e.name}|${where}`).digest('hex').slice(0, 12);
}

/** Log an unexpected error once, with stack and fingerprint, and count it. */
export function captureError(logger: Pick<Logger, 'error'>, err: unknown, where: string, extra: Record<string, unknown> = {}): string {
  const fingerprint = errorFingerprint(err);
  errorsTotal.inc({ type: err instanceof Error ? err.name : typeof err, where });
  logger.error({ ...extra, err, fingerprint, where }, 'unexpected error');
  return fingerprint;
}

/**
 * Serve GET /metrics (Prometheus text format) on its own port. Port 0 picks a free one (tests); returns the server.
 * Bound to all interfaces inside the container network; compose does not publish the port.
 */
export function startMetricsServer(port: number, logger?: Logger): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url?.split('?')[0] === '/metrics') {
      metricsRegistry.metrics().then(body => {
        res.writeHead(200, { 'content-type': metricsRegistry.contentType, 'cache-control': 'no-store' }).end(body);
      }, err => { res.writeHead(500).end(); logger?.warn({ err }, 'metrics collection failed'); });
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(server); });
  });
}
