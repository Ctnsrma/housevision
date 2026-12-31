import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

const optionalUrl = z.string().url().optional();
const perMin = (d: number) => z.coerce.number().int().min(1).default(d);

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('api-gateway'),
  PORT: z.coerce.number().int().default(4000),
  /** Upstreams; a missing one answers 503 (services come online by increment). */
  IDENTITY_URL: optionalUrl,
  PROJECT_URL: optionalUrl,
  SITE_URL: optionalUrl,
  DESIGN_URL: optionalUrl,
  ESTIMATION_URL: optionalUrl,
  COLLAB_URL: optionalUrl,
  ADMIN_URL: optionalUrl,
  NOTIFICATION_URL: optionalUrl,
  BILLING_URL: optionalUrl,
  AI_URL: optionalUrl,
  EXPORT_URL: optionalUrl,
  /** Defaults to IDENTITY_URL + /.well-known/jwks.json */
  JWKS_URL: optionalUrl,
  /** Shared rate-limit counters across gateway instances; in-memory when unset. */
  REDIS_URL: optionalUrl,
  CORS_ORIGINS: z.string().default('http://localhost:5173').transform(s => s.split(',').map(o => o.trim()).filter(Boolean)),
  /** Set when behind a TLS proxy/load balancer so req.ip is the client (X-Forwarded-For). */
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
  BODY_LIMIT_BYTES: z.coerce.number().int().default(1_048_576),
  // NFR-SEC-09
  RATE_LOGIN_PER_ACCOUNT_PER_MIN: perMin(5),
  RATE_AUTH_PER_IP_PER_MIN: perMin(20),
  RATE_API_PER_USER_PER_MIN: perMin(100),
  // A refresh token is 256 random bits, single use, and reuse ends the session (ADR-006): there is nothing to guess,
  // so a page load is not counted with sign-ins. Its own limits are per token and, loosely, per address (ADR-037).
  RATE_REFRESH_PER_TOKEN_PER_MIN: perMin(10),
  RATE_REFRESH_PER_IP_PER_MIN: perMin(300),
}).refine(c => c.JWKS_URL || c.IDENTITY_URL, { message: 'set IDENTITY_URL or JWKS_URL', path: ['JWKS_URL'] });
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
