import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createAmqpPublisher, createLogger, createTokenVerifier, OutboxRelay, runMigrations, startAmqpConsumer, startHttpApp, type AmqpConsumer, type AmqpPublisher } from '@housevision/shared';
import { buildApp } from './app.js';
import { Billing } from './billing.js';
import { readConfig } from './config.js';
import { BINDINGS, CONSUMER, eventHandler } from './consumers.js';
import { Plans } from './plans.js';
import { httpDeliver, SandboxProvider, withRetries, type Deliver } from './provider.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

// The sandbox posts its webhooks to this service, as the provider would; without a URL it calls the app directly.
// `app` is created below; deliveries only start once it is serving.
const inProcess: Deliver = async (raw, headers) => {
  const r = await app.inject({ method: 'POST', url: '/v1/billing/webhooks/provider', headers, payload: raw });
  if (r.statusCode >= 300) throw new Error(`webhook answered ${r.statusCode}`);
};
const sandbox = new SandboxProvider({
  db: pool, secret: config.WEBHOOK_SECRET, appBaseUrl: config.APP_BASE_URL, logger,
  deliver: withRetries(config.SANDBOX_WEBHOOK_URL ? httpDeliver(config.SANDBOX_WEBHOOK_URL) : inProcess, logger),
});
const deps = { pool, logger, config, provider: sandbox };
const plans = new Plans(deps);
const billing = new Billing(deps, plans);
await plans.publishAll();

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  consumer = await startAmqpConsumer({ url: config.AMQP_URL, queue: `${CONSUMER}.events`, bindings: BINDINGS, handle: eventHandler(pool, billing), logger });
} else {
  logger.warn('AMQP_URL not set: plan changes stay in the outbox, so other services keep the old limits');
}

// Renewals, notices, grace periods and period ends (FR-BIL-20..22).
let ticking = false;
const timer = setInterval(() => {
  if (ticking) return;
  ticking = true;
  billing.tick().catch(err => logger.error({ err }, 'billing tick failed')).finally(() => { ticking = false; });
}, config.TICK_MS);

const app = buildApp({
  config, logger, billing, plans, sandbox,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  clearInterval(timer);
  await sandbox.settle();
  await consumer?.close();
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
