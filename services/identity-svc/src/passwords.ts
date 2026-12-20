import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

// NFR-SEC-04 / FR-IDN-09: salted, adaptive one-way hash (scrypt with OWASP parameters).
// Stored format: scrypt$N$r$p$saltB64$hashB64
const R = 8;
const P = 1;
const KEYLEN = 32;

function derive(password: string, salt: Buffer, N: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P, maxmem: 256 * N * R + 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string, N: number): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, , , salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const key = await derive(password, Buffer.from(salt, 'base64'), Number(n));
  const expected = Buffer.from(hash, 'base64');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// FR-IDN-08 (Should): reject the most common breached passwords of the allowed length.
// A k-anonymity breach-list API can replace this list later.
const COMMON = new Set([
  '1234567890', '12345678910', 'password123', 'password1234', 'qwertyuiop', 'qwerty12345', '1q2w3e4r5t',
  'iloveyou123', 'abcdefghij', 'abcd123456', '0987654321', '1111111111', '123123123123', 'welcome123',
  'admin12345', 'passw0rd123', 'india12345', 'india@1234', 'qwerty@123', 'password@123', 'zaq12wsxcde',
  'asdfghjkl1', 'letmein1234',
]);
export const isCommonPassword = (pw: string) => COMMON.has(pw.toLowerCase());
