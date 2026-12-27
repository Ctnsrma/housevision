import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('billing-svc'),
  PORT: z.coerce.number().int().default(4011),
  DATABASE_URL: z.string().url(),
  /** Optional: without it events stay in the outbox and no user directory arrives. */
  AMQP_URL: z.string().url().optional(),
  JWKS_URL: z.string().url().default('http://localhost:4001/.well-known/jwks.json'),
  /** The web app, for the checkout page link. */
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  /**
   * sandbox: a local stand-in that signs webhooks the way Razorpay does (ADR-031). The real provider needs an account
   * the team does not have yet; its adapter is the one piece left to add.
   */
  PAYMENT_PROVIDER: z.enum(['sandbox']).default('sandbox'),
  /** Signs and checks provider webhooks (HMAC-SHA256 of the raw body). */
  WEBHOOK_SECRET: z.string().min(16),
  /** Where the sandbox delivers its webhooks: this service, as the provider would reach it through the gateway. */
  SANDBOX_WEBHOOK_URL: z.string().url().optional(),
  /** GST on invoices, in basis points (1800 = 18%). Prices include it. */
  GST_RATE_BP: z.coerce.number().int().min(0).max(5000).default(1800),
  /** PLACEHOLDER seller details printed on invoices; replace with the business's registered details. */
  SELLER_NAME: z.string().default('HouseVision (placeholder seller)'),
  SELLER_GSTIN: z.string().default('00PLACEHOLDER0Z0'),
  TRIAL_DAYS: z.coerce.number().int().min(1).default(14),
  GRACE_DAYS: z.coerce.number().int().min(1).default(7),
  RENEWAL_NOTICE_DAYS: z.coerce.number().int().min(1).default(3),
  RETRY_INTERVAL_S: z.coerce.number().int().min(10).default(86_400),
  TICK_MS: z.coerce.number().int().min(100).default(60_000),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
