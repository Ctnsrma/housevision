import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('identity-svc'),
  PORT: z.coerce.number().int().default(4001),
  DATABASE_URL: z.string().url(),
  /** Optional: outbox events are published only when set. */
  AMQP_URL: z.string().url().optional(),
  /** Ed25519 private key, PKCS#8 PEM. Required in production; dev/test generate a throwaway key. */
  JWT_PRIVATE_KEY: z.string().optional(),
  JWT_KEY_ID: z.string().default('identity-1'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(900).default(300), // NFR-SEC-05 <= 15 min; ADR-003 ~5 min
  REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(30), // FR-IDN-14
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('HouseVision <no-reply@housevision.local>'),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  /** scrypt cost (OWASP: N=2^17, r=8, p=1). Tests lower it for speed. */
  SCRYPT_N: z.coerce.number().int().min(1024).default(131072),
  /** 32 random bytes, base64: seals two-factor secrets at rest (ADR-024). Required in production. Generate: `openssl rand -base64 32` */
  TWO_FACTOR_KEY: z.string().refine(k => Buffer.from(k, 'base64').length === 32, 'must be 32 bytes, base64').optional(),
}).refine(c => c.NODE_ENV !== 'production' || !!c.TWO_FACTOR_KEY, {
  message: 'TWO_FACTOR_KEY is required in production',
  path: ['TWO_FACTOR_KEY'],
}).refine(c => c.NODE_ENV !== 'production' || !!c.JWT_PRIVATE_KEY, {
  message: 'JWT_PRIVATE_KEY is required in production',
  path: ['JWT_PRIVATE_KEY'],
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
