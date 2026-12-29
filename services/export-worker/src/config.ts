import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('export-worker'),
  PORT: z.coerce.number().int().default(4013),
  DATABASE_URL: z.string().url(),
  /** Optional: without it nothing is made in the background, and exports stay queued. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** Called directly with the caller's token when an export is asked for (ADR-033). */
  PROJECT_URL: z.string().url().default('http://localhost:4002'),
  SITE_URL: z.string().url().default('http://localhost:4003'),
  DESIGN_URL: z.string().url().default('http://localhost:4004'),
  ESTIMATION_URL: z.string().url().default('http://localhost:4006'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),
  /** Where files are kept (a volume in Docker; ADR-033). */
  FILES_DIR: z.string().default('./data/exports'),
  /** The public address downloads are reached at (the gateway, or the web app that proxies /v1 to it). */
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:4000'),
  /** Signs download links (FR-EXP-21). */
  LINK_SECRET: z.string().min(32),
  LINK_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  /** FR-EXP-22. */
  RETAIN_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  SWEEP_EVERY_MS: z.coerce.number().int().min(1000).default(15 * 60_000),
  /** Formats before billing-svc has announced any plan: Free's (billing-svc migrations/001_init.sql). */
  FALLBACK_FORMATS: z.string().default('png,json'),
  /** Exports one user may have waiting at once. */
  MAX_QUEUED_PER_USER: z.coerce.number().int().min(1).default(5),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
