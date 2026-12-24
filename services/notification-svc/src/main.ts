import { Redis } from 'ioredis';
import { createLogger, createSmtpMailer, createTokenVerifier, startAmqpConsumer, startHttpApp, type AmqpConsumer } from '@housevision/shared';
import { validateRealtime } from '@housevision/contracts';
import { buildApp } from './app.js';
import { readConfig } from './config.js';
import { DeliveryWorker } from './delivery.js';
import { BINDINGS, Notifier, type UnreadPublisher } from './notifier.js';
import { NotificationStore } from './store.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const store = await NotificationStore.connect(config.MONGO_URL, config.MONGO_DB);

let redis: Redis | undefined;
let publisher: UnreadPublisher | undefined;
if (config.REDIS_URL) {
  const r = redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
  r.on('error', err => logger.warn({ err }, 'redis error'));
  publisher = {
    async publish(userId, unread) {
      const msg = { type: 'notification', userId, unread };
      const v = validateRealtime('userNotice', msg);
      if (!v.ok) throw new Error(`invalid user notice: ${v.errors.join('; ')}`);
      await r.publish(`rt:user:${userId}`, JSON.stringify(msg));
    },
  };
} else {
  logger.warn('REDIS_URL not set: unread counts are not pushed to open pages');
}

const notifier = new Notifier({ store, logger, publisher, appBaseUrl: config.APP_BASE_URL, unsubscribeSecret: config.UNSUBSCRIBE_SECRET });
const delivery = new DeliveryWorker({
  store, logger, mailer: config.SMTP_URL ? createSmtpMailer(config.SMTP_URL, config.MAIL_FROM) : undefined,
  appBaseUrl: config.APP_BASE_URL, unsubscribeSecret: config.UNSUBSCRIBE_SECRET, emailsPerHour: config.EMAILS_PER_HOUR,
  digestAt: config.DIGEST_AT_UTC, attempts: config.DELIVERY_ATTEMPTS, retryMs: config.DELIVERY_RETRY_MS, pollMs: config.DELIVERY_POLL_MS,
});
delivery.start();

let consumer: AmqpConsumer | undefined;
if (config.AMQP_URL) {
  consumer = await startAmqpConsumer({ url: config.AMQP_URL, queue: 'notification-svc.events', bindings: BINDINGS, handle: notifier.handle, logger });
} else {
  logger.warn('AMQP_URL not set: no events arrive, so nothing is notified');
}

const app = buildApp({
  config, logger, notifier, delivery,
  verify: createTokenVerifier({ jwksUrl: config.JWKS_URL }),
  healthChecks: { mongo: store.ping },
});

await startHttpApp(app, config.PORT, async () => {
  await consumer?.close();
  await delivery.stop();
  redis?.disconnect();
  await store.close();
});
