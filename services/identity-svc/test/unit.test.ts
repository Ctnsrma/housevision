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
