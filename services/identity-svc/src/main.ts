import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createLogger, startHttpApp, runMigrations, OutboxRelay, createAmqpPublisher, type AmqpPublisher } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import { IdentityService } from './identity.js';
import { createSigner } from './tokens.js';
import { createSmtpMailer } from './mailer.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });

const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

if (!config.JWT_PRIVATE_KEY) logger.warn('JWT_PRIVATE_KEY not set: using a throwaway signing key (tokens die on restart)');
const signer = await createSigner({ privateKeyPem: config.JWT_PRIVATE_KEY, keyId: config.JWT_KEY_ID, ttlSec: config.ACCESS_TOKEN_TTL_SEC });

const identity = new IdentityService({
  pool, signer, logger, mailer: createSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
  scryptN: config.SCRYPT_N, refreshTtlDays: config.REFRESH_TTL_DAYS, appBaseUrl: config.APP_BASE_URL,
});

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox until a broker is configured');
}

const app = buildApp({
  config, logger, identity, signer,
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
