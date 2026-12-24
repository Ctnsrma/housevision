import { Redis } from 'ioredis';
import {
  createLogger, startHttpApp, createTokenVerifier, createHttpMembershipClient, startAmqpConsumer, type AmqpConsumer,
} from '@housevision/shared';
import { readConfig } from './config.js';
import { createHttpAccessClient } from './access.js';
import { RedisBus } from './bus.js';
import { EVENT_BINDINGS, Hub } from './hub.js';
import { RedisPresence } from './presence.js';
import { buildServer } from './server.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
const sub = new Redis(config.REDIS_URL);
for (const r of [redis, sub]) r.on('error', err => logger.warn({ err }, 'redis error'));

const hub = new Hub({
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  access: createHttpAccessClient(config.DESIGN_URL, createHttpMembershipClient(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS), config.UPSTREAM_TIMEOUT_MS),
  presence: new RedisPresence(redis, config.PRESENCE_TTL_S * 1000),
  bus: new RedisBus(redis, sub),
  logger, maxConnectionsPerUser: config.MAX_CONNECTIONS_PER_USER,
});
await hub.start();
const ticker = setInterval(() => { hub.tick().catch(err => logger.warn({ err }, 'presence refresh failed')); }, Math.max(2000, (config.PRESENCE_TTL_S * 1000) / 3));

// Every instance needs every project event for its own sockets: a private queue each (broadcast). Pushing an event
// twice only refreshes a page twice, so no dedupe table is needed.
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  consumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: 'realtime-gateway.events', bindings: EVENT_BINDINGS, broadcast: true, logger,
    handle: async msg => hub.onEvent(msg as { type: string; data: Record<string, unknown> }),
  });
} else {
  logger.warn('AMQP_URL not set: project events are not pushed, and removed members keep their socket until it closes');
}

const { app } = buildServer({
  logger, hub, serviceName: config.SERVICE_NAME,
  healthChecks: { redis: async () => (await redis.ping()) === 'PONG' },
});

await startHttpApp(app, config.PORT, async () => {
  clearInterval(ticker);
  await consumer?.close();
  redis.disconnect();
  sub.disconnect();
});
