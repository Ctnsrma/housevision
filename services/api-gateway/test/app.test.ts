import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createLogger, createTokenVerifier, TOKEN_AUDIENCE, TOKEN_ISSUER } from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { MemoryRateLimiter, type RateLimiter } from '../src/rate-limit.js';

const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
const token = (userId = crypto.randomUUID()) =>
  new SignJWT({ sid: 's', roles: ['user'], acct: 'homeowner', ev: true }).setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
    .setSubject(userId).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE).setIssuedAt().setExpirationTime('5m').sign(privateKey);

// Fake upstream: JWKS + echo of whatever it receives.
let upstream: FastifyInstance;
let upstreamUrl: string;
let hits = 0;
beforeAll(async () => {
  upstream = Fastify();
  upstream.get('/.well-known/jwks.json', async () => ({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'EdDSA' }] }));
  upstream.get('/v1/projects/slow', async () => { await new Promise(r => setTimeout(r, 2500)); return {}; });
  upstream.register(async raw => { // what a billing webhook looks like on arrival, byte for byte
    raw.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    raw.post('/v1/billing/webhooks/provider', async req => ({ raw: req.body, signature: req.headers['x-razorpay-signature'] ?? null }));
  });
  upstream.all('/v1/*', async (req, reply) => {
    hits++;
    reply.status(req.url.includes('created') ? 201 : 200).header('x-upstream', 'yes');
    return { method: req.method, url: req.url, headers: req.headers, body: req.body ?? null };
  });
  upstreamUrl = await upstream.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => { await upstream?.close(); });

function gateway(env: Record<string, string> = {}, limiter: RateLimiter = new MemoryRateLimiter()) {
  const config = readConfig({ IDENTITY_URL: upstreamUrl, PROJECT_URL: upstreamUrl, CORS_ORIGINS: 'http://localhost:5173', ...env });
  const verify = createTokenVerifier({ jwksUrl: `${upstreamUrl}/.well-known/jwks.json` });
  return buildApp({ config, logger: createLogger({ service: 'api-gateway', level: 'silent' }), verify, limiter });
}

describe('api-gateway', () => {
  it('GET /healthz', async () => {
    expect((await gateway().inject({ url: '/healthz' })).json()).toEqual({ status: 'ok', service: 'api-gateway' });
  });

  it('proxies public auth calls with body, correlation id and forwarding headers', async () => {
    const r = await gateway().inject({
      method: 'POST', url: '/v1/auth/login?x=1', payload: { email: 'a@b.co', password: 'p' },
      headers: { 'x-correlation-id': 'corr-42' },
    });
    expect(r.statusCode).toBe(200);
    const echo = r.json();
    expect(echo).toMatchObject({ method: 'POST', url: '/v1/auth/login?x=1', body: { email: 'a@b.co', password: 'p' } });
    expect(echo.headers['x-correlation-id']).toBe('corr-42');
    expect(echo.headers['x-forwarded-for']).toBeDefined();
    expect(r.headers['x-correlation-id']).toBe('corr-42');
    expect(r.headers['x-upstream']).toBe('yes');
  });

  it('lets the second sign-in step through without an access token (ADR-024)', async () => {
    const r = await gateway().inject({ method: 'POST', url: '/v1/auth/login/two-factor', payload: { challenge: 'c', code: '123456' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ url: '/v1/auth/login/two-factor' });
  });

  it('rejects protected routes without a valid token before reaching the service', async () => {
    const before = hits;
    const g = gateway();
    expect((await g.inject({ url: '/v1/users/me' })).statusCode).toBe(401);
    expect((await g.inject({ url: '/v1/users/me', headers: { authorization: 'Bearer nope' } })).statusCode).toBe(401);
    const r = await g.inject({ method: 'POST', url: '/v1/auth/logout' });
    expect(r.statusCode).toBe(401);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(hits).toBe(before);
  });

  it('forwards authenticated requests with the original Authorization and upstream status', async () => {
    const t = await token();
    const r = await gateway().inject({ method: 'POST', url: '/v1/projects/created', payload: { name: 'House' }, headers: { authorization: `Bearer ${t}` } });
    expect(r.statusCode).toBe(201);
    expect(r.json().headers.authorization).toBe(`Bearer ${t}`);
    expect(r.json().body).toEqual({ name: 'House' });
  });

  it('routes by owning service and answers 503 for services not deployed yet', async () => {
    const auth = { authorization: `Bearer ${await token()}` };
    const g = gateway();
    expect((await g.inject({ url: '/v1/projects/p1', headers: auth })).statusCode).toBe(200); // project
    const site = await g.inject({ url: '/v1/projects/p1/requirements', headers: auth }); // site: no SITE_URL
    expect(site.statusCode).toBe(503);
    expect(site.json()).toMatchObject({ title: 'Service unavailable', detail: 'site service is not available' });
    expect((await g.inject({ url: '/v1/designs/d1', headers: auth })).statusCode).toBe(503); // design
    expect((await g.inject({ url: '/v1/projects/p1/designs', headers: auth })).json().detail).toBe('design service is not available');
    expect((await g.inject({ method: 'PUT', url: '/v1/projects/p1/selected-design', headers: auth })).json().detail).toBe('design service is not available');
    for (const url of ['/v1/projects/p1/estimates', '/v1/projects/p1/estimates/context', '/v1/projects/p1/prices/cement', '/v1/estimates/e1', '/v1/price-catalogs/current'])
      expect((await g.inject({ url, headers: auth })).json().detail, url).toBe('estimation service is not available');
    for (const url of ['/v1/projects/p1/threads', '/v1/projects/p1/reviews', '/v1/threads/t1/comments', '/v1/reviews/r1/decisions'])
      expect((await g.inject({ url, headers: auth })).json().detail, url).toBe('collab service is not available');
    for (const url of ['/v1/notifications', '/v1/notifications/unread-count', '/v1/notifications/preferences'])
      expect((await g.inject({ url, headers: auth })).json().detail, url).toBe('notification service is not available');
    // One-click unsubscribe needs no token, and a mail client sends it as a form.
    expect((await g.inject({ method: 'POST', url: '/v1/notifications/unsubscribe?token=abc', payload: 'List-Unsubscribe=One-Click',
      headers: { 'content-type': 'application/x-www-form-urlencoded' } })).json().detail).toBe('notification service is not available');
    expect((await g.inject({ method: 'POST', url: '/v1/notifications/read-all' })).statusCode).toBe(401);
    for (const url of ['/v1/admin/audit', '/v1/admin/overview'])
      expect((await g.inject({ url, headers: auth })).json().detail, url).toBe('admin service is not available');
    expect((await g.inject({ url: '/v1/admin/users?q=ab', headers: auth })).statusCode).toBe(200); // identity
    expect((await g.inject({ url: '/v1/admin/other', headers: auth })).json()).toMatchObject({ status: 404 });
    expect((await g.inject({ url: '/v1/unknown', headers: auth })).json()).toMatchObject({ status: 404 });
    expect((await g.inject({ url: '/internal/admin' })).statusCode).toBe(404);
  });

  it('routes billing; plans and the provider webhook need no token, and the webhook body is passed on unchanged', async () => {
    const g = gateway({ BILLING_URL: upstreamUrl });
    expect((await g.inject({ url: '/v1/billing/plans' })).json()).toMatchObject({ url: '/v1/billing/plans' });
    expect((await g.inject({ url: '/v1/billing/me' })).statusCode).toBe(401);
    expect((await g.inject({ url: '/v1/billing/me', headers: { authorization: `Bearer ${await token()}` } })).json()).toMatchObject({ url: '/v1/billing/me' });
    const raw = '{"event": "payment.captured",  "payload":{"payment":{}}}';
    const r = await g.inject({ method: 'POST', url: '/v1/billing/webhooks/provider', payload: raw,
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'ab'.repeat(32) } });
    expect(r.json()).toEqual({ raw, signature: 'ab'.repeat(32) });
    expect((await gateway().inject({ url: '/v1/billing/plans' })).json().detail).toBe('billing service is not available');
  });

  it('routes /v1/ai to ai-svc, with a token', async () => {
    const g = gateway({ AI_URL: upstreamUrl });
    expect((await g.inject({ method: 'POST', url: '/v1/ai/ask', payload: { question: 'q' } })).statusCode).toBe(401);
    const r = await g.inject({ method: 'POST', url: '/v1/ai/ask', payload: { question: 'q' }, headers: { authorization: `Bearer ${await token()}` } });
    expect(r.json()).toMatchObject({ url: '/v1/ai/ask' });
    expect((await gateway().inject({ url: '/v1/ai/status', headers: { authorization: `Bearer ${await token()}` } })).json().detail)
      .toBe('ai service is not available');
  });

  it('routes /v1/exports to export-worker; only a signed file download needs no token', async () => {
    const g = gateway({ EXPORT_URL: upstreamUrl });
    expect((await g.inject({ method: 'POST', url: '/v1/exports', payload: {} })).statusCode).toBe(401);
    expect((await g.inject({ url: '/v1/exports/abc' })).statusCode).toBe(401);
    const r = await g.inject({ method: 'POST', url: '/v1/exports', payload: {}, headers: { authorization: `Bearer ${await token()}` } });
    expect(r.json()).toMatchObject({ url: '/v1/exports' });
    expect((await g.inject({ url: '/v1/exports/abc-1/file?expires=1&sig=s' })).json().url).toBe('/v1/exports/abc-1/file?expires=1&sig=s');
    expect((await gateway().inject({ url: '/v1/exports?projectId=x', headers: { authorization: `Bearer ${await token()}` } })).json().detail)
      .toBe('export service is not available');
  });

  it('lets guests use share views and invitation preview/decline, but not accept', async () => {
    const g = gateway();
    expect((await g.inject({ url: '/v1/shared/abcDEF_123-x' })).json().url).toBe('/v1/shared/abcDEF_123-x');
    expect((await gateway({ DESIGN_URL: upstreamUrl }).inject({ url: '/v1/shared/abcDEF_123-x/design' })).json().url).toBe('/v1/shared/abcDEF_123-x/design');
    expect((await g.inject({ url: '/v1/shared/abcDEF_123-x/other' })).statusCode).toBe(401);
    expect((await g.inject({ url: '/v1/invitations/tok_1' })).statusCode).toBe(200);
    expect((await g.inject({ method: 'POST', url: '/v1/invitations/tok_1/decline' })).statusCode).toBe(200);
    expect((await g.inject({ method: 'POST', url: '/v1/invitations/tok_1/accept' })).statusCode).toBe(401);
    expect((await g.inject({ method: 'DELETE', url: '/v1/shared/abc' })).statusCode).toBe(401);
  });

  it('limits login to 5 per minute per account, regardless of email case', async () => {
    const g = gateway({ RATE_AUTH_PER_IP_PER_MIN: '100' });
    const login = (email: string) => g.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'x' } });
    for (let i = 0; i < 5; i++) expect((await login(i % 2 ? 'Asha@Example.com' : 'asha@example.com')).statusCode).toBe(200);
    const blocked = await login('asha@example.com');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.json()).toMatchObject({ status: 429 });
    expect((await login('other@example.com')).statusCode).toBe(200);
  });

  it('limits public auth endpoints to 20 per minute per IP', async () => {
    const g = gateway();
    for (let i = 0; i < 20; i++) await g.inject({ method: 'POST', url: '/v1/auth/password-reset', payload: { email: `u${i}@x.co` } });
    expect((await g.inject({ method: 'POST', url: '/v1/auth/register', payload: {} })).statusCode).toBe(429);
  });

  describe('token refresh limits (ADR-037)', () => {
    const refresh = (g: ReturnType<typeof gateway>, refreshToken: string) => g.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });
    it('does not count page loads with sign-ins', async () => {
      const g = gateway();
      for (let i = 0; i < 25; i++) expect((await refresh(g, `token-${i}`)).statusCode).toBe(200); // more than the 20 auth calls
      expect((await g.inject({ method: 'POST', url: '/v1/auth/password-reset', payload: { email: 'u@x.co' } })).statusCode).toBe(200);
    });
    it('limits one token to 10 a minute', async () => {
      const g = gateway();
      for (let i = 0; i < 10; i++) expect((await refresh(g, 'same')).statusCode).toBe(200);
      expect((await refresh(g, 'same')).statusCode).toBe(429);
      expect((await refresh(g, 'another')).statusCode).toBe(200);
    });
    it('still bounds refreshes from one address', async () => {
      const g = gateway({ RATE_REFRESH_PER_IP_PER_MIN: '3' });
      for (let i = 0; i < 3; i++) expect((await refresh(g, `t${i}`)).statusCode).toBe(200);
      expect((await refresh(g, 't9')).statusCode).toBe(429);
    });
  });

  it('limits API calls per user and reports remaining quota', async () => {
    const g = gateway({ RATE_API_PER_USER_PER_MIN: '3' });
    const a = { authorization: `Bearer ${await token('11111111-1111-4111-8111-111111111111')}` };
    const b = { authorization: `Bearer ${await token('22222222-2222-4222-8222-222222222222')}` };
    const first = await g.inject({ url: '/v1/projects', headers: a });
    expect(first.headers['ratelimit-remaining']).toBe('2');
    await g.inject({ url: '/v1/projects', headers: a });
    await g.inject({ url: '/v1/projects', headers: a });
    expect((await g.inject({ url: '/v1/projects', headers: a })).statusCode).toBe(429);
    expect((await g.inject({ url: '/v1/projects', headers: b })).statusCode).toBe(200);
  });

  it('fails open when the rate limiter is down', async () => {
    const broken: RateLimiter = { hit: async () => { throw new Error('redis down'); } };
    expect((await gateway({}, broken).inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.co' } })).statusCode).toBe(200);
  });

  it('maps unreachable and slow upstreams to 502/504 problems', { timeout: 10_000 }, async () => {
    const auth = { authorization: `Bearer ${await token()}` };
    const down = await gateway({ PROJECT_URL: 'http://127.0.0.1:1' }).inject({ url: '/v1/projects', headers: auth });
    expect(down.statusCode).toBe(502);
    expect(down.json()).toMatchObject({ title: 'Bad gateway', status: 502 });
    const slow = await gateway({ UPSTREAM_TIMEOUT_MS: '500' }).inject({ url: '/v1/projects/slow', headers: auth });
    expect(slow.statusCode).toBe(504);
    expect(slow.json()).toMatchObject({ title: 'Upstream timeout' });
  });

  it('refuses path tricks that would route differently upstream', async () => {
    // inject() normalises '..', so send raw request lines over a real socket.
    const g = gateway();
    const address = await g.listen({ port: 0, host: '127.0.0.1' });
    const { port } = new URL(address);
    const t = await token();
    try {
      for (const url of ['/v1/auth/../users/me', '/v1/projects/%2e%2e/x', '/v1/projects//x', '/v1/projects/a%2Fb', '/v1/projects/./x']) {
        const status = await new Promise<number>((resolve, reject) => {
          const req = http.request({ host: '127.0.0.1', port, path: url, headers: { authorization: `Bearer ${t}` } }, res => { res.resume(); resolve(res.statusCode!); });
          req.on('error', reject).end();
        });
        expect(status, url).toBe(400);
      }
    } finally { await g.close(); }
  });

  it('sets security headers, no-store on API responses, and CORS for the web origin only', async () => {
    const g = gateway();
    const r = await g.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'h@x.co' } });
    expect(r.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cache-control': 'no-store' });
    const ok = await g.inject({ method: 'OPTIONS', url: '/v1/projects', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST' } });
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const evil = await g.inject({ method: 'OPTIONS', url: '/v1/projects', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });
});
