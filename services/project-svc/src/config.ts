import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('project-svc'),
  PORT: z.coerce.number().int().default(4002),
  DATABASE_URL: z.string().url(),
  /** Optional: without it events stay in the outbox and the user directory is not fed. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('HouseVision <no-reply@housevision.local>'),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  // PLACEHOLDER plan limits until billing-svc feeds the entitlements read model (FR-BIL-01/03). Replace with plan data.
  DEFAULT_MAX_ACTIVE_PROJECTS: z.coerce.number().int().min(1).default(3),
  DEFAULT_MAX_COLLABORATORS: z.coerce.number().int().min(0).default(5),
  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).default(30), // FR-PRJ-18
  INVITATION_TTL_DAYS: z.coerce.number().int().min(1).default(7),  // FR-COL-04
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
