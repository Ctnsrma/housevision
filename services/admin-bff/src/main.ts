import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, startAmqpConsumer, idempotentHandler, type AmqpConsumer } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { AuditLog } from './audit.js';
import { createHttpUpstream } from './upstream.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const audit = new AuditLog(pool);
let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  const name = 'admin-bff.audit';
  consumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: name, bindings: ['admin.action', 'user.registered', 'user.updated'], logger,
    handle: idempotentHandler({ pool, consumer: name, handle: (evt, tx) => audit.apply(tx, evt) }),
  });
} else {
  logger.warn('AMQP_URL not set: the audit log receives nothing');
}

const app = buildApp({
  config, logger, audit,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  upstream: createHttpUpstream({ site: config.SITE_URL, estimation: config.ESTIMATION_URL }, config.UPSTREAM_TIMEOUT_MS),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  await consumer?.close();
  await pool.end();
});
