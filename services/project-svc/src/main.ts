import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { watchPool, createLogger, startHttpApp, runMigrations, createTokenVerifier, createSmtpMailer, OutboxRelay, createAmqpPublisher, startAmqpConsumer, idempotentHandler, type AmqpPublisher, type AmqpConsumer } from '@housevision/shared';
import { applyPlanEvent, PLAN_EVENTS } from './plan-limits.js';
import { readConfig } from './config.js';
import { buildApp } from './app.js';
import type { Deps as CoreDeps } from './core.js';
import { ProjectsService } from './projects.js';
import { MembersService } from './members.js';
import { ShareLinksService } from './shares.js';

/** FR-PRJ-12: In Review and Approved come from collab-svc (ADR-027). */
const STATUS_EVENTS = ['review.requested', 'review.closed', 'design.version_approved'];

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const pool = watchPool(new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }), logger);
const applied = await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
if (applied.length) logger.info({ applied }, 'migrations applied');

const core: CoreDeps = {
  pool, logger, mailer: createSmtpMailer(config.SMTP_URL, config.MAIL_FROM), appBaseUrl: config.APP_BASE_URL,
  defaultLimits: { maxActiveProjects: config.DEFAULT_MAX_ACTIVE_PROJECTS, maxCollaborators: config.DEFAULT_MAX_COLLABORATORS },
  trashRetentionDays: config.TRASH_RETENTION_DAYS, invitationTtlDays: config.INVITATION_TTL_DAYS,
};
const projects = new ProjectsService(core);
const members = new MembersService(core);
const shares = new ShareLinksService(core);

let publisher: AmqpPublisher | undefined;
let relay: OutboxRelay | undefined;
let consumer: AmqpConsumer | undefined;
let statusConsumer: AmqpConsumer | undefined;
let planConsumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  publisher = await createAmqpPublisher(config.AMQP_URL);
  relay = new OutboxRelay(pool, publisher, { logger });
  relay.start();
  consumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: 'project-svc.user-directory', bindings: ['user.registered', 'user.updated'], logger,
    handle: idempotentHandler({ pool, consumer: 'project-svc.user-directory', handle: (evt, tx) => members.applyUserEvent(tx, evt.type, evt.data as never) }),
  });
  statusConsumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: 'project-svc.status', bindings: STATUS_EVENTS, logger,
    handle: idempotentHandler({ pool, consumer: 'project-svc.status', handle: (evt, tx) => projects.applyReviewEvent(tx, evt.type, evt.actor?.userId ?? null, evt.data as never) }),
  });
  planConsumer = await startAmqpConsumer({
    url: config.AMQP_URL, queue: 'project-svc.plans', bindings: PLAN_EVENTS, logger,
    handle: idempotentHandler({ pool, consumer: 'project-svc.plans', handle: (evt, tx) => applyPlanEvent(tx, core, evt) }),
  });
} else {
  logger.warn('AMQP_URL not set: events stay in the outbox and the user directory is not updated');
}

// FR-PRJ-18: purge projects whose 30 days in trash are over.
const purge = async () => {
  try { const ids = await projects.purgeExpired(); if (ids.length) logger.info({ count: ids.length }, 'purged trashed projects'); }
  catch (err) { logger.error({ err }, 'purge failed'); }
};
const purgeTimer = setInterval(purge, 60 * 60 * 1000);
void purge();

const app = buildApp({
  config, logger, projects, members, shares,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { db: async () => (await pool.query('SELECT 1')).rowCount === 1 },
});

await startHttpApp(app, config.PORT, async () => {
  clearInterval(purgeTimer);
  relay?.stop();
  await consumer?.close();
  await statusConsumer?.close();
  await planConsumer?.close();
  await publisher?.close();
  await pool.end();
});
