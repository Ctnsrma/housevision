import { describe, it, expect } from 'vitest';
import { Redis } from 'ioredis';
import { MemoryRateLimiter, RedisRateLimiter } from '../src/rate-limit.js';

describe('MemoryRateLimiter', () => {
  it('allows `limit` hits per window, then resets', async () => {
    let now = 0;
    const l = new MemoryRateLimiter(() => now);
    for (let i = 0; i < 3; i++) expect((await l.hit('k', 3, 60)).allowed).toBe(true);
    expect(await l.hit('k', 3, 60)).toEqual({ allowed: false, remaining: 0, resetSec: 60 });
    expect((await l.hit('other', 3, 60)).allowed).toBe(true);
    now = 60_000;
    expect(await l.hit('k', 3, 60)).toEqual({ allowed: true, remaining: 2, resetSec: 60 });
  });
});

const url = process.env.TEST_REDIS_URL;
describe.skipIf(!url)('RedisRateLimiter', () => {
  it('shares counters across limiter instances (several gateways)', async () => {
    const a = new Redis(url!), b = new Redis(url!);
    const key = `test-${crypto.randomUUID()}`;
    const la = new RedisRateLimiter(a), lb = new RedisRateLimiter(b);
    expect((await la.hit(key, 2, 60)).allowed).toBe(true);
    expect((await lb.hit(key, 2, 60)).allowed).toBe(true);
    const third = await la.hit(key, 2, 60);
    expect(third.allowed).toBe(false);
    expect(third.resetSec).toBeGreaterThan(0);
    expect(await a.ttl(`hv:rl:${key}`)).toBeGreaterThan(0);
    a.disconnect(); b.disconnect();
  });
});
