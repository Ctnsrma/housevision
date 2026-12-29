import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import { createHttpApp, createLogger, captureError, conflict, errorFingerprint, metricsRegistry, routeLabel, startMetricsServer, trackOutbox } from '../src';

const lines: any[] = [];
const logger = createLogger({ service: 't', destination: new Writable({ write(c, _e, cb) { lines.push(JSON.parse(c.toString())); cb(); } }) });

async function value(name: string, labels: Record<string, string>): Promise<number> {
  const m = (await metricsRegistry.getMetricsAsJSON()).find(x => x.name === name);
  const v = m?.values.find(x => Object.entries(labels).every(([k, l]) => String(x.labels[k]) === l));
  return v ? Number(v.value) : 0;
}

describe('routeLabel', () => {
  it('uses the route template when there is one', () => {
    expect(routeLabel('/v1/projects/:id', '/v1/projects/7d8f', 200)).toBe('/v1/projects/:id');
  });
  it('replaces ids, numbers and tokens in catch-all routes', () => {
    expect(routeLabel('/v1/*', '/v1/projects/0b9a6f3e-8a3c-4c1e-9d0e-2f5a7b8c9d0e/designs?x=1', 200)).toBe('/v1/projects/:id/designs');
    expect(routeLabel('/*', '/v1/shared/AbCdEfGhIjKlMnOpQrStUv_12/design', 200)).toBe('/v1/shared/:id/design');
    expect(routeLabel('/*', '/v1/notifications/42', 200)).toBe('/v1/notifications/:id');
  });
  it('puts 404s without a route under one label', () => {
    expect(routeLabel(undefined, '/wp-admin/x', 404)).toBe('unmatched');
  });
});

describe('errorFingerprint', () => {
  const make = (msg: string) => new TypeError(msg);
  it('is the same for the same error type and place, whatever the message', () => {
    const a = make('x of undefined'), b = make('y of null');
    expect(errorFingerprint(a)).toBe(errorFingerprint(b));
    expect(errorFingerprint(a)).toMatch(/^[0-9a-f]{12}$/);
  });
  it('differs by error type', () => {
    expect(errorFingerprint(new TypeError('a'))).not.toBe(errorFingerprint(new RangeError('a')));
  });
  it('captureError logs the stack and fingerprint and counts the error', async () => {
    const before = await value('hv_errors_total', { type: 'RangeError', where: 'test' });
    const fp = captureError(logger, new RangeError('bad'), 'test', { job: 'j1' });
    const line = lines.at(-1);
    expect(line).toMatchObject({ level: 'error', fingerprint: fp, where: 'test', job: 'j1', err: { type: 'RangeError', message: 'bad' } });
    expect(line.err.stack).toContain('RangeError');
    expect(await value('hv_errors_total', { type: 'RangeError', where: 'test' })).toBe(before + 1);
  });
});

describe('HTTP metrics', () => {
  const app = createHttpApp({ service: 'metrics-test', logger });
  app.get('/things/:id', async () => ({ ok: true }));
  app.get('/clash', async () => { throw conflict('no'); });
  app.get('/crash', async () => { throw new Error('internal'); });

  it('/livez answers without running the readiness checks', async () => {
    const a = createHttpApp({ service: 'metrics-test', logger, healthChecks: { db: async () => false } });
    expect((await a.inject({ url: '/livez' })).statusCode).toBe(200);
    expect((await a.inject({ url: '/healthz' })).statusCode).toBe(503);
  });
  it('counts requests by route template and status, and times them', async () => {
    const before = await value('hv_http_requests_total', { route: '/things/:id', status: '200' });
    await app.inject({ url: '/things/1' }); await app.inject({ url: '/things/2' });
    await app.inject({ url: '/clash' });
    await app.inject({ url: '/nowhere/123' });
    expect(await value('hv_http_requests_total', { route: '/things/:id', status: '200', service: 'metrics-test' })).toBe(before + 2);
    expect(await value('hv_http_requests_total', { route: '/clash', status: '409' })).toBe(1);
    expect(await value('hv_http_requests_total', { route: 'unmatched', status: '404' })).toBeGreaterThanOrEqual(1);
    expect(await value('hv_http_request_duration_seconds', { route: '/things/:id', le: '+Inf' })).toBeGreaterThanOrEqual(2);
  });
  it('a crash is a 500 with a fingerprinted log line; a deliberate problem is not an error', async () => {
    lines.length = 0;
    expect((await app.inject({ url: '/crash' })).statusCode).toBe(500);
    expect(lines.find(l => l.msg === 'unexpected error')).toMatchObject({ where: 'http', route: '/crash', fingerprint: expect.stringMatching(/^[0-9a-f]{12}$/) });
    lines.length = 0;
    await app.inject({ url: '/clash' });
    expect(lines.some(l => l.level === 'error')).toBe(false);
  });
});

describe('metrics server', () => {
  it('serves the Prometheus text format, including the outbox backlog, on its own port', async () => {
    const stop = trackOutbox(async () => 7);
    const server = await startMetricsServer(0);
    try {
      const port = (server.address() as AddressInfo).port;
      const r = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('text/plain');
      const body = await r.text();
      expect(body).toMatch(/hv_outbox_pending\{[^}]*\} 7/);
      expect(body).toContain('hv_process_cpu_seconds_total');
      expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
    } finally { stop(); server.close(); }
  });
});

describe('watchPool', () => {
  it('logs a lost idle connection instead of letting it crash the process', async () => {
    const { EventEmitter } = await import('node:events');
    const { watchPool } = await import('../src');
    const pool = new EventEmitter();
    lines.length = 0;
    expect(watchPool(pool, logger)).toBe(pool);
    expect(() => pool.emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();
    expect(lines.at(-1)).toMatchObject({ level: 'warn', msg: 'database connection lost; the pool reconnects on the next query', err: { type: 'Error' } });
  });
});
