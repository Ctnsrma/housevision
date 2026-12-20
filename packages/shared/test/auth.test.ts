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
  it('requireRole denies by default and allows listed roles', async () => {
    expect((await app.inject({ url: '/admin', headers: { authorization: `Bearer ${await sign({})}` } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/admin', headers: { authorization: `Bearer ${await sign({ roles: ['support'] })}` } })).statusCode).toBe(200);
  });
});
