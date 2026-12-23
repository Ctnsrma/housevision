import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Time-based one-time passwords (RFC 6238 over RFC 4226), the codes authenticator apps show (FR-IDN-21, FR-ADM-02).
 * SHA-1, 6 digits, 30-second steps: what every common app supports by default.
 */
export const DIGITS = 6;
export const PERIOD_SEC = 30;
/** Steps accepted either side of now, for clock drift and typing time (RFC 6238 §5.2 recommends at most one). */
export const WINDOW = 1;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error('not base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / PERIOD_SEC);

/** HOTP (RFC 4226 §5.3) for one counter value. */
export function hotp(secret: Buffer, counter: number, digits = DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const totp = (secret: Buffer, ms: number, digits = DIGITS) => hotp(secret, stepAt(ms), digits);

/**
 * The step a code belongs to, if it is valid now and newer than `lastStep` (RFC 6238 §5.2: a code is accepted once).
 * Comparison is constant-time per candidate.
 */
export function verifyTotp(secret: Buffer, code: string, ms: number, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(ms);
  for (let s = now - WINDOW; s <= now + WINDOW; s++) {
    if (lastStep !== null && s <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(secret, s)), Buffer.from(code))) return s;
  }
  return null;
}

export const newSecret = () => randomBytes(20); // 160 bits, RFC 4226 §4 recommendation

export function otpauthUrl(secret: Buffer, account: string, issuer = 'HouseVision'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${base32Encode(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD_SEC}`;
}

// ---------- recovery codes: single use, stored only as hashes

const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i
export const RECOVERY_CODES = 10;
export function newRecoveryCode(): string {
  const b = randomBytes(10);
  const chars = [...b].map(x => RECOVERY_ALPHABET[x % RECOVERY_ALPHABET.length]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}
/** Case, spaces and the dash do not matter when typed back. */
export const normaliseRecoveryCode = (c: string) => c.toLowerCase().replace(/[\s-]/g, '');
export const hashRecoveryCode = (c: string) => createHash('sha256').update(normaliseRecoveryCode(c)).digest('hex');

// ---------- secrets at rest: AES-256-GCM with a key the database never sees

export interface SecretBox { seal(plain: Buffer): string; open(sealed: string): Buffer }

export function createSecretBox(key: Buffer): SecretBox {
  if (key.length !== 32) throw new Error('two-factor key must be 32 bytes');
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain), c.final()]);
      return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
    },
    open(sealed) {
      const [v, iv, tag, ct] = sealed.split(':');
      if (v !== 'v1' || !iv || !tag || !ct) throw new Error('unknown sealed format');
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]);
    },
  };
}

/** Development only: a fixed key, so a restarted dev stack can still read its users' secrets. Production must set one. */
export const DEV_TWO_FACTOR_KEY = createHash('sha256').update('housevision-development-two-factor-key').digest();
