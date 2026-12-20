import { Redis } from 'ioredis';
import { createLogger, startHttpApp, createTokenVerifier } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from './rate-limit.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });

const jwksUrl = config.JWKS_URL ?? `${config.IDENTITY_URL!.replace(/\/$/, '')}/.well-known/jwks.json`;
const verify = createTokenVerifier({ jwksUrl });

let redis: Redis | undefined;
let limiter: RateLimiter;
if (config.REDIS_URL) {
  redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', err => logger.warn({ err }, 'redis error'));
  limiter = new RedisRateLimiter(redis);
} else {
  logger.warn('REDIS_URL not set: rate limits are per gateway instance');
  limiter = new MemoryRateLimiter();
}

const app = buildApp({
  config, logger, verify, limiter,
  healthChecks: redis ? { redis: async () => (await redis!.ping()) === 'PONG' } : undefined,
});

await startHttpApp(app, config.PORT, async () => { redis?.disconnect(); });
