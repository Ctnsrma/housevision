import { describe, it, expect } from 'vitest';
import { createLogger } from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';

const app = buildApp({ config: readConfig({}), logger: createLogger({ service: '__NAME__', level: 'silent' }) });

describe('__NAME__', () => {
  it('GET /healthz', async () => {
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: 'ok', service: '__NAME__' });
  });
  it('unknown routes return a problem+json 404', async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toContain('application/problem+json');
  });
});
