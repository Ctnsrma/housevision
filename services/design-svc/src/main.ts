import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, OutboxRelay, createAmqpPublisher, startAmqpConsumer, createHttpMembershipClient, createMembershipAccess, type AmqpPublisher, type AmqpConsumer } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import type { Deps } from './core.js';
import { LayoutStore } from './store.js';
import { createHttpSiteClient } from './site-client.js';
import { createHttpEstimationClient } from './estimation-client.js';
import { GenerationService } from './requests.js';
import { DesignService } from './designs.js';
import { eventHandler, BINDINGS } from './consumers.js';
import { createRedisLivePublisher } from './live.js';
import { createHttpShareResolver, sharedDesign } from './shared-view.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');
const store = await LayoutStore.connect(config.MONGO_URL, config.MONGO_DB);

const live = config.REDIS_URL ? createRedisLivePublisher(config.REDIS_URL) : undefined;
if (!live) logger.warn('REDIS_URL not set: edits save, but others viewing the design see them only on reload');
const deps: Deps = {
  pool, logger, store, config, live,
  membership: createMembershipAccess(pool, createHttpMembershipClient(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS)),
  site: createHttpSiteClient(config.SITE_URL, config.UPSTREAM_TIMEOUT_MS),
  estimation: createHttpEstimationClient(config.ESTIMATION_URL, config.UPSTREAM_TIMEOUT_MS, logger),
};
const generation = new GenerationService(deps);
const designs = new DesignService(deps);

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  consumer = await startAmqpConsumer({ url: config.AMQP_URL, queue: 'design-svc.events', bindings: BINDINGS, handle: eventHandler(pool, generation), logger });
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox and generation results are not received');
}

const shares = createHttpShareResolver(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS);
const app = buildApp({
  config, logger, generation, designs,
  shared: token => sharedDesign(pool, store, shares, token),
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1, mongo: store.ping },
});

await startHttpApp(app, config.PORT, async () => {
  await consumer?.close();
  relay?.stop();
  await publisher?.close();
  await live?.close();
  await store.close();
  await pool.end();
});
