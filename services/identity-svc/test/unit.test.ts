import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword, isCommonPassword } from '../src/passwords.js';
import { hashToken, newOpaqueToken } from '../src/tokens.js';
import { readConfig } from '../src/config.js';

describe('passwords', () => {
  it('hashes with a random salt and verifies', async () => {
    const a = await hashPassword('correct horse battery', 1024);
    const b = await hashPassword('correct horse battery', 1024);
    expect(a).not.toBe(b);
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('correct horse batterY', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
  it('flags common passwords case-insensitively', () => {
    expect(isCommonPassword('Password123')).toBe(true);
    expect(isCommonPassword('purple monkey dishwasher')).toBe(false);
  });
});

describe('tokens', () => {
  it('opaque tokens are 256-bit and hashes are stable', () => {
    const t = newOpaqueToken();
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toBe(t);
  });
});

describe('config', () => {
  it('requires a signing key in production', () => {
    expect(() => readConfig({ DATABASE_URL: 'postgres://h/db', NODE_ENV: 'production' })).toThrow(/JWT_PRIVATE_KEY/);
    expect(readConfig({ DATABASE_URL: 'postgres://h/db' }).ACCESS_TOKEN_TTL_SEC).toBe(300);
  });
});

describe('TOTP (RFC 6238)', async () => {
  const { base32Decode, base32Encode, hotp, totp, verifyTotp, otpauthUrl, createSecretBox, newRecoveryCode, hashRecoveryCode, stepAt } = await import('../src/totp.js');
  const secret = Buffer.from('12345678901234567890'); // RFC 6238 appendix B, SHA-1

  it('matches the RFC test vectors', () => {
    expect(hotp(secret, 0)).toBe('755224'); // RFC 4226 appendix D
    expect(hotp(secret, 9)).toBe('520489');
    for (const [sec, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [2000000000, '69279037']] as const)
      expect(totp(secret, sec * 1000, 8)).toBe(code);
  });
  it('round-trips base32 and builds an authenticator URL', () => {
    expect(base32Encode(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('gezd gnbv-gy3tqojqgezdgnbvgy3tqojq')).toEqual(secret);
    expect(otpauthUrl(secret, 'a@b.test')).toBe('otpauth://totp/HouseVision%3Aa%40b.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=HouseVision&algorithm=SHA1&digits=6&period=30');
  });
  it('accepts a code within one step either side, once only', () => {
    const now = 1_800_000_000_000, step = stepAt(now);
    expect(verifyTotp(secret, totp(secret, now), now, null)).toBe(step);
    expect(verifyTotp(secret, totp(secret, now - 30_000), now, null)).toBe(step - 1);
    expect(verifyTotp(secret, totp(secret, now + 30_000), now, null)).toBe(step + 1);
    expect(verifyTotp(secret, totp(secret, now - 60_000), now, null)).toBeNull();
    expect(verifyTotp(secret, totp(secret, now), now, step)).toBeNull(); // replay
    expect(verifyTotp(secret, '12345', now, null)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now, null)).toBeNull();
  });
  it('seals secrets so the database alone cannot read them', () => {
    const box = createSecretBox(Buffer.alloc(32, 7));
    const sealed = box.seal(secret);
    expect(sealed).not.toContain(secret.toString('base64'));
    expect(box.open(sealed)).toEqual(secret);
    expect(() => createSecretBox(Buffer.alloc(32, 8)).open(sealed)).toThrow();
    expect(() => box.open(sealed.replace(/.$/, c => (c === 'A' ? 'B' : 'A')))).toThrow();
  });
  it('makes readable recovery codes and hashes them regardless of case and dashes', () => {
    const c = newRecoveryCode();
    expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(hashRecoveryCode(c.toUpperCase().replace('-', ' '))).toBe(hashRecoveryCode(c));
  });
});
