import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('site-svc'),
  PORT: z.coerce.number().int().default(4003),
  DATABASE_URL: z.string().url(),
  /** Optional: without it events stay in the outbox. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** project-svc, called directly (not via the gateway) for the caller's membership on every request (ADR-011). */
  PROJECT_URL: z.string().url().default('http://localhost:4002'),
  PROJECT_TIMEOUT_MS: z.coerce.number().int().min(100).default(2000), // HLD 4: 2 s default
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
