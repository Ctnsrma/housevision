import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('notification-svc'),
  PORT: z.coerce.number().int().default(4010),
  MONGO_URL: z.string().url(),
  MONGO_DB: z.string().default('notification'),
  /** Optional: without it no events arrive, so nothing is notified. */
  AMQP_URL: z.string().url().optional(),
  /** Optional: without it the unread count is not pushed to open pages; they still see it on their next poll. */
  REDIS_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** Optional: without it email deliveries stay queued (in-app notifications still work). */
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.string().default('HouseVision <no-reply@housevision.local>'),
  /** The web app's address, for links in emails. */
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  /** Signs one-click unsubscribe links (FR-NOT-16). */
  UNSUBSCRIBE_SECRET: z.string().min(32),
  /** FR-NOT-19: instant emails per user per hour; the rest wait for the digest. */
  EMAILS_PER_HOUR: z.coerce.number().int().min(1).default(10),
  /** FR-NOT-18: the daily digest goes out at this UTC time (02:30 UTC = 08:00 IST). */
  DIGEST_AT_UTC: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('02:30'),
  /** FR-NOT-21, 22: attempts per email, the first retry delay (doubling after), and how often the worker looks. */
  DELIVERY_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  DELIVERY_RETRY_MS: z.coerce.number().int().min(10).default(60_000),
  DELIVERY_POLL_MS: z.coerce.number().int().min(50).default(2000),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
