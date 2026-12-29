import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, createHttpMembershipClient, createMembershipAccess, OutboxRelay, createAmqpPublisher, startAmqpConsumer, type AmqpPublisher, type AmqpConsumer } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { BINDINGS, CONSUMER, eventHandler } from './consumers.js';
import type { Deps } from './core.js';
import { ReviewService } from './reviews.js';
import { ThreadService } from './threads.js';
import { createHttpUpstream } from './upstream.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const deps: Deps = {
  pool, logger,
  membership: createMembershipAccess(pool, createHttpMembershipClient(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS)),
  upstream: createHttpUpstream({ design: config.DESIGN_URL, project: config.PROJECT_URL }, config.UPSTREAM_TIMEOUT_MS),
};
const threads = new ThreadService(deps);
const reviews = new ReviewService(deps);

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  consumer = await startAmqpConsumer({ url: config.AMQP_URL, queue: `${CONSUMER}.events`, bindings: BINDINGS, handle: eventHandler(pool, reviews), logger });
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox, and edits and member removals do not reach open reviews');
}

const app = buildApp({
  config, logger, threads, reviews,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  await consumer?.close();
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
