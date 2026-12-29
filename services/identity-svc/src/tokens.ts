import { createPublicKey, randomBytes, type KeyObject } from 'node:crypto';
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
  let kid = opts.keyId;
  if (opts.privateKeyPem) {
    privateKey = await importPKCS8(opts.privateKeyPem, 'EdDSA', { extractable: true });
    publicKey = createPublicKey(privateKey as KeyObject);
  } else {
    ({ privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true }));
    // A throwaway key is new on every start, so it gets a key id of its own: verifiers that cached the previous key
    // see an unknown kid and fetch the JWKS again, instead of rejecting every token until their cache expires.
    kid = `${opts.keyId}-${randomBytes(4).toString('hex')}`;
  }
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: 'EdDSA', use: 'sig' };
  return {
    publicKey,
    ttlSec: opts.ttlSec,
    jwks: () => ({ keys: [jwk] }),
    sign: u =>
      new SignJWT({ sid: u.sessionId, roles: u.roles, acct: u.accountType, ev: u.emailVerified })
        .setProtectedHeader({ alg: 'EdDSA', kid })
        .setSubject(u.userId)
        .setIssuer(TOKEN_ISSUER)
        .setAudience(TOKEN_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${opts.ttlSec}s`)
        .sign(privateKey),
  };
}
