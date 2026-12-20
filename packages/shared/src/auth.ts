import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type KeyLike } from 'jose';
import type { FastifyRequest } from 'fastify';
import { unauthorized, forbidden } from './errors.js';

export const PLATFORM_ROLES = ['user', 'support', 'content_admin', 'finance', 'super_admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
export const ACCOUNT_TYPES = ['homeowner', 'architect', 'designer', 'technician'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Identity carried by a verified access token. */
export interface AuthUser {
  userId: string;
  sessionId: string;
  roles: PlatformRole[];
  accountType: AccountType;
  emailVerified: boolean;
  /** Token scopes; undefined = full user permission. AI permission = user ∩ scope ∩ tools (CLAUDE.md). */
  scope?: string[];
}

declare module 'fastify' {
  interface FastifyRequest { user?: AuthUser }
}

export const TOKEN_ISSUER = 'housevision-identity';
export const TOKEN_AUDIENCE = 'housevision';

export type VerifyKey = KeyLike | Uint8Array | JWTVerifyGetKey;

/** Verify an access token (EdDSA, issued by identity-svc). Throws 401 ProblemError when invalid. */
export function createTokenVerifier(opts: { key?: VerifyKey; jwksUrl?: string }) {
  const key = opts.key ?? (opts.jwksUrl ? createRemoteJWKSet(new URL(opts.jwksUrl)) : undefined);
  if (!key) throw new Error('createTokenVerifier needs key or jwksUrl');
  return async (token: string): Promise<AuthUser> => {
    try {
      const { payload: p } = await jwtVerify(token, key as never, { issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE, algorithms: ['EdDSA'] });
      return {
        userId: p.sub as string, sessionId: p.sid as string, roles: (p.roles as PlatformRole[]) ?? [],
        accountType: p.acct as AccountType, emailVerified: p.ev === true,
        ...(typeof p.scope === 'string' ? { scope: p.scope.split(' ') } : {}),
      };
    } catch {
      throw unauthorized('invalid or expired access token');
    }
  };
}

/** Fastify preHandler: require a valid Bearer token; sets req.user. */
export function requireAuth(verify: (token: string) => Promise<AuthUser>) {
  return async (req: FastifyRequest) => {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw unauthorized('missing bearer token');
    req.user = await verify(h.slice(7));
  };
}

/** Fastify preHandler: require one of the platform roles (after requireAuth). Default deny. */
export function requireRole(...roles: PlatformRole[]) {
  return async (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
    if (!req.user.roles.some(r => roles.includes(r))) throw forbidden('role not permitted');
  };
}
