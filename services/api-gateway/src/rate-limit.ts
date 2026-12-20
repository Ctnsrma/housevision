import type { Redis } from 'ioredis';

export interface RateResult { allowed: boolean; remaining: number; resetSec: number }

/** Fixed-window counter: at most `limit` hits per `windowSec` per key. */
export interface RateLimiter {
  hit(key: string, limit: number, windowSec: number): Promise<RateResult>;
}

export class MemoryRateLimiter implements RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async hit(key: string, limit: number, windowSec: number): Promise<RateResult> {
    const t = this.now();
    if (this.windows.size > 100_000) for (const [k, w] of this.windows) if (w.resetAt <= t) this.windows.delete(k);
    let w = this.windows.get(key);
    if (!w || w.resetAt <= t) this.windows.set(key, (w = { count: 0, resetAt: t + windowSec * 1000 }));
    w.count++;
    return { allowed: w.count <= limit, remaining: Math.max(0, limit - w.count), resetSec: Math.ceil((w.resetAt - t) / 1000) };
  }
}

// INCR + EXPIRE on first hit, atomically.
const SCRIPT = `local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {c, redis.call('TTL', KEYS[1])}`;

/** Shared counters for several gateway instances. */
export class RedisRateLimiter implements RateLimiter {
  constructor(private readonly redis: Redis, private readonly prefix = 'hv:rl:') {}

  async hit(key: string, limit: number, windowSec: number): Promise<RateResult> {
    const [count, ttl] = (await this.redis.eval(SCRIPT, 1, this.prefix + key, windowSec)) as [number, number];
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetSec: ttl > 0 ? ttl : windowSec };
  }
}
