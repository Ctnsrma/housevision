import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, OutboxRelay, createAmqpPublisher, createHttpMembershipClient, createMembershipAccess, startAmqpConsumer, type AmqpConsumer, type AmqpPublisher } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { eventHandler, BINDINGS, QUEUE } from './consumers.js';
import { ExportService } from './exports.js';
import { DirectoryStore, LinkSigner } from './store.js';
import { createHttpUpstream } from './upstream.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const exports = new ExportService({
  pool, logger,
  membership: createMembershipAccess(pool, createHttpMembershipClient(config.PROJECT_URL, config.UPSTREAM_TIMEOUT_MS)),
  upstream: createHttpUpstream({ project: config.PROJECT_URL, site: config.SITE_URL, design: config.DESIGN_URL, estimation: config.ESTIMATION_URL }, config.UPSTREAM_TIMEOUT_MS),
  store: new DirectoryStore(config.FILES_DIR),
  links: new LinkSigner(config.LINK_SECRET, config.PUBLIC_BASE_URL, config.LINK_TTL_HOURS),
  fallbackFormats: config.FALLBACK_FORMATS.split(',').map(s => s.trim()).filter(Boolean),
  retainDays: config.RETAIN_DAYS,
  maxQueuedPerUser: config.MAX_QUEUED_PER_USER,
});

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  consumer = await startAmqpConsumer({ url: config.AMQP_URL, queue: QUEUE, bindings: BINDINGS, logger, handle: eventHandler(pool, exports) });
} else {
  logger.warn('AMQP_URL not set: exports stay queued, and plan formats fall back to the configured ones');
}

// FR-EXP-22: delete old files now and then; a missed run is caught by the next.
const sweep = () => exports.sweep().catch(err => logger.error({ err }, 'export sweep failed'));
void sweep();
const sweeper = setInterval(sweep, config.SWEEP_EVERY_MS);
sweeper.unref();

const app = buildApp({
  config, logger, exports,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  clearInterval(sweeper);
  await consumer?.close();
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
