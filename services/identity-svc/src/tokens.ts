import { createPublicKey, type KeyObject } from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair, importPKCS8, type KeyLike, type JWK } from 'jose';
import { TOKEN_AUDIENCE, TOKEN_ISSUER, type AuthUser } from '@housevision/shared';

export { newOpaqueToken, hashToken } from '@housevision/shared';

export interface Signer {
  sign(user: Omit<AuthUser, 'scope'>): Promise<string>;
  jwks(): { keys: JWK[] };
  publicKey: KeyLike;
  ttlSec: number;
}

export async function createSigner(opts: { privateKeyPem?: string; keyId: string; ttlSec: number }): Promise<Signer> {
  let privateKey: KeyLike;
  let publicKey: KeyLike;
  if (opts.privateKeyPem) {
    privateKey = await importPKCS8(opts.privateKeyPem, 'EdDSA', { extractable: true });
    publicKey = createPublicKey(privateKey as KeyObject);
  } else {
    ({ privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true }));
  }
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: opts.keyId, alg: 'EdDSA', use: 'sig' };
  return {
    publicKey,
    ttlSec: opts.ttlSec,
    jwks: () => ({ keys: [jwk] }),
    sign: u =>
      new SignJWT({ sid: u.sessionId, roles: u.roles, acct: u.accountType, ev: u.emailVerified })
        .setProtectedHeader({ alg: 'EdDSA', kid: opts.keyId })
        .setSubject(u.userId)
        .setIssuer(TOKEN_ISSUER)
        .setAudience(TOKEN_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${opts.ttlSec}s`)
        .sign(privateKey),
  };
}
