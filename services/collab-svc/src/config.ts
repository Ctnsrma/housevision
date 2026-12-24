import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('collab-svc'),
  PORT: z.coerce.number().int().default(4008),
  DATABASE_URL: z.string().url(),
  /** Optional: without it events stay in the outbox and design and member events are not consumed. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** Called directly with the caller's token: membership and the member list (project-svc), versions (design-svc). */
  PROJECT_URL: z.string().url().default('http://localhost:4002'),
  DESIGN_URL: z.string().url().default('http://localhost:4004'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(2000), // HLD 4: 2 s default
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
