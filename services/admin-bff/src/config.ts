import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('admin-bff'),
  PORT: z.coerce.number().int().default(4007),
  DATABASE_URL: z.string().url(),
  /** Optional: without it the audit log receives nothing (the producers keep their events in their outboxes). */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** Read for the overview, directly and with the admin's own token (ADR-003: no service credentials). */
  SITE_URL: z.string().url().default('http://localhost:4003'),
  ESTIMATION_URL: z.string().url().default('http://localhost:4006'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(2000),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
