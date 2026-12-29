import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, createHttpMembershipClient, OutboxRelay, createAmqpPublisher, type AmqpPublisher, createMembershipAccess, startAmqpConsumer, idempotentHandler, applyMembershipEvent, MEMBERSHIP_EVENTS, type AmqpConsumer } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { Catalogs } from './catalogs.js';
import type { Deps } from './core.js';
import { EstimateService } from './estimates.js';
import { PriceService } from './prices.js';
import { createHttpUpstream } from './upstream.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const catalogs = new Catalogs(pool);
await catalogs.seed(); // the PLACEHOLDER catalog, once
const deps: Deps = {
  pool, logger, catalogs,
  membership: createMembershipAccess(pool, createHttpMembershipClient(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS)),
  upstream: createHttpUpstream({ design: config.DESIGN_URL, site: config.SITE_URL }, config.UPSTREAM_TIMEOUT_MS),
};
const prices = new PriceService(deps);
const estimates = new EstimateService(deps, prices);

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  // The membership copy for viewing (ADR-030).
  consumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: 'estimation-svc.events', bindings: MEMBERSHIP_EVENTS, logger,
    handle: idempotentHandler({ pool, consumer: 'estimation-svc', handle: async (evt, tx) => { await applyMembershipEvent(tx, evt); } }),
  });
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox, and every view asks project-svc');
}

const app = buildApp({
  config, logger, catalogs, estimates, prices,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  await consumer?.close();
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
