import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('realtime-gateway'),
  PORT: z.coerce.number().int().default(4009),
  /** Presence and live changes (ADR-028). Several instances share it. */
  REDIS_URL: z.string().url(),
  /** Optional: without it, project events (versions, reviews, comments, removed members) are not pushed. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** Called with the caller's token when they join a design: its project (design-svc), their role (project-svc). */
  PROJECT_URL: z.string().url().default('http://localhost:4002'),
  DESIGN_URL: z.string().url().default('http://localhost:4004'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(2000),
  /** A viewer not heard of for this long is dropped from presence (a crashed instance's sockets). */
  PRESENCE_TTL_S: z.coerce.number().int().min(5).default(30),
  MAX_CONNECTIONS_PER_USER: z.coerce.number().int().min(1).default(10),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
