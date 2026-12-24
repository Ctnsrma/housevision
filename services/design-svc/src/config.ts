import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('design-svc'),
  PORT: z.coerce.number().int().default(4004),
  DATABASE_URL: z.string().url(),
  /** Layout documents (ADR-004). */
  MONGO_URL: z.string().url(),
  MONGO_DB: z.string().default('housevision_design'),
  /** Optional: without it events stay in the outbox and results are not consumed. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** project-svc, for the caller's membership on every request (ADR-011, ADR-014). */
  PROJECT_URL: z.string().url().default('http://localhost:4002'),
  /** site-svc, for the requirement version, site profile and rule set of a generation run. */
  SITE_URL: z.string().url().default('http://localhost:4003'),
  /** estimation-svc, for the cost model a generation scores budget with (FR-EST-28); optional at run time. */
  ESTIMATION_URL: z.string().url().default('http://localhost:4006'),
  /** Redis that realtime-gateway listens on; unset = no live updates, edits still save (ADR-028). */
  REDIS_URL: z.string().url().optional(),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(2000), // HLD 4: 2 s default
  /** PLACEHOLDER for plan quotas (FR-GEN-06, FR-BIL-03) until billing-svc provides entitlements. */
  GENERATION_DAILY_LIMIT: z.coerce.number().int().min(1).default(20),
  /** A queued run older than this no longer blocks a new one and is reported as failed. */
  GENERATION_TIMEOUT_S: z.coerce.number().int().min(30).default(900),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
