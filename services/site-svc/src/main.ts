import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  createLogger, startHttpApp, runMigrations, createTokenVerifier, OutboxRelay, createAmqpPublisher, type AmqpPublisher,
} from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import type { Deps } from './core.js';
import { createHttpMembershipClient } from './membership.js';
import { RuleSets } from './rules.js';
import { RequirementsService } from './requirements.js';
import { SiteService } from './site.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const rules = new RuleSets(pool);
const deps: Deps = { pool, logger, rules, membership: createHttpMembershipClient(config.PROJECT_URL, config.PROJECT_TIMEOUT_MS) };
const requirements = new RequirementsService(deps);
const site = new SiteService(deps, requirements);

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox');
}

const app = buildApp({
  config, logger, requirements, site, rules,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  relay?.stop();
  await publisher?.close();
  await pool.end();
});
