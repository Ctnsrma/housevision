import { randomBytes, createHash } from 'node:crypto';

/** 256-bit random opaque token (refresh tokens, email links, share links). */
export const newOpaqueToken = () => randomBytes(32).toString('base64url');
/** Store only this hash, so a database leak does not leak usable tokens. */
export const hashToken = (t: string) => createHash('sha256').update(t).digest('base64url');
