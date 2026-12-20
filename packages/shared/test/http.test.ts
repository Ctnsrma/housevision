import { describe, it, expect, afterEach } from 'vitest';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { createHttpApp, createLogger, conflict, getCorrelationId } from '../src';

const lines: any[] = [];
const logger = createLogger({ service: 't', destination: new Writable({ write(c, _e, cb) { lines.push(JSON.parse(c.toString())); cb(); } }) });
const build = (healthChecks?: Record<string, () => Promise<boolean>>) => {
  const app = createHttpApp({ service: 'test-svc', logger, healthChecks });
  app.get('/corr', async () => ({ id: getCorrelationId() }));
  app.get('/conflict', async () => { throw conflict('version already approved'); });
  app.get('/boom', async () => { throw new Error('secret internals'); });
  app.post('/zod', async req => z.object({ n: z.number() }).parse(req.body));
  return app;
};
afterEach(() => { lines.length = 0; });

describe('createHttpApp', () => {
  it('GET /healthz', async () => {
    const r = await build().inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok', service: 'test-svc' });
  });
  it('/healthz is 503 when a check fails', async () => {
    const r = await build({ db: async () => true, mq: async () => { throw new Error('down'); } }).inject({ url: '/healthz' });
    expect(r.statusCode).toBe(503);
    expect(r.json().checks).toEqual({ db: 'ok', mq: 'fail' });
  });
  it('propagates an incoming correlation id to the handler, response and logs', async () => {
    const r = await build().inject({ url: '/corr', headers: { 'x-correlation-id': 'abc-123' } });
    expect(r.json()).toEqual({ id: 'abc-123' });
    expect(r.headers['x-correlation-id']).toBe('abc-123');
    expect(lines.find(l => l.msg === 'request')).toMatchObject({ correlationId: 'abc-123', status: 200, url: '/corr' });
  });
  it('generates a correlation id when missing or malformed', async () => {
    const r = await build().inject({ url: '/corr', headers: { 'x-correlation-id': 'bad id with spaces' } });
    expect(r.json().id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('maps ProblemError to problem+json', async () => {
    const r = await build().inject({ url: '/conflict' });
    expect(r.statusCode).toBe(409);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.json()).toMatchObject({ status: 409, detail: 'version already approved', instance: '/conflict' });
  });
  it('hides unknown errors as 500', async () => {
    const r = await build().inject({ url: '/boom' });
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('secret internals');
  });
  it('maps zod errors to 422 and unknown routes to 404 problems', async () => {
    const app = build();
    expect((await app.inject({ method: 'POST', url: '/zod', payload: { n: 'x' } })).json()).toMatchObject({ status: 422, errors: [{ path: '/n' }] });
    expect((await app.inject({ url: '/nope' })).json()).toMatchObject({ status: 404, title: 'Not found' });
  });
});
