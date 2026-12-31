import { describe, it, expect } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';
import { createHttpApp, createLogger, createTokenVerifier, requireAuth, requireRole, TOKEN_AUDIENCE, TOKEN_ISSUER } from '../src';

const { publicKey, privateKey } = await generateKeyPair('EdDSA');
const sign = (claims: Record<string, unknown>, opts: { exp?: string; iss?: string } = {}) =>
  new SignJWT({ sid: 's1', roles: ['user'], acct: 'homeowner', ev: true, ...claims })
    .setProtectedHeader({ alg: 'EdDSA' }).setSubject('u1').setIssuer(opts.iss ?? TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE).setIssuedAt().setExpirationTime(opts.exp ?? '5m').sign(privateKey);

const verify = createTokenVerifier({ key: publicKey });
const app = createHttpApp({ service: 't', logger: createLogger({ service: 't', level: 'silent' }) });
app.get('/me', { preHandler: requireAuth(verify) }, async req => req.user);
app.get('/admin', { preHandler: [requireAuth(verify), requireRole('support', 'super_admin')] }, async () => ({ ok: true }));

describe('auth', () => {
  it('accepts a valid token and exposes the user', async () => {
    const r = await app.inject({ url: '/me', headers: { authorization: `Bearer ${await sign({})}` } });
    expect(r.json()).toEqual({ userId: 'u1', sessionId: 's1', roles: ['user'], accountType: 'homeowner', emailVerified: true });
  });
  it('rejects missing, expired, wrong-issuer and tampered tokens with 401', async () => {
    const good = await sign({});
    const cases = [undefined, `Bearer ${await sign({}, { exp: '-1m' })}`, `Bearer ${await sign({}, { iss: 'evil' })}`, `Bearer ${good.slice(0, -2)}xx`];
    for (const authorization of cases) {
      const r = await app.inject({ url: '/me', headers: authorization ? { authorization } : {} });
      expect(r.statusCode).toBe(401);
    }
  });
  it('rejects an unsigned token (alg none), an HS256 token and one from another key (ADR-036)', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = { sub: 'u1', sid: 's1', roles: ['super_admin'], acct: 'homeowner', ev: true, iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE, iat: now, exp: now + 300 };
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
    const hs256 = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode('a-guessable-shared-secret-value!'));
    const other = await new SignJWT(claims).setProtectedHeader({ alg: 'EdDSA' }).sign((await generateKeyPair('EdDSA')).privateKey);
    for (const t of [unsigned, hs256, other]) {
      expect((await app.inject({ url: '/me', headers: { authorization: `Bearer ${t}` } })).statusCode).toBe(401);
      expect((await app.inject({ url: '/admin', headers: { authorization: `Bearer ${t}` } })).statusCode).toBe(401);
    }
  });
  it('requireRole denies by default and allows listed roles', async () => {
    expect((await app.inject({ url: '/admin', headers: { authorization: `Bearer ${await sign({})}` } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/admin', headers: { authorization: `Bearer ${await sign({ roles: ['support'] })}` } })).statusCode).toBe(200);
  });
});
