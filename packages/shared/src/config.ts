import { z } from 'zod';

export { z };

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`);
    this.name = 'ConfigError';
  }
}

/** Parse environment variables with a zod schema; throws ConfigError listing every problem (fail fast at startup). */
export function loadConfig<S extends z.ZodTypeAny>(schema: S, env: Record<string, string | undefined> = process.env): z.infer<S> {
  const r = schema.safeParse(env);
  if (!r.success) throw new ConfigError(r.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`));
  // The compose file's development secrets say "dev_only"; production refuses any of them (ADR-036, NFR-SEC-03).
  if (r.data && typeof r.data === 'object' && (r.data as { NODE_ENV?: unknown }).NODE_ENV === 'production') {
    const dev = Object.entries(r.data as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'string' && /dev_only/i.test(v)).map(([k]) => `${k}: a development-only value is not allowed in production`);
    if (dev.length) throw new ConfigError(dev);
  }
  return r.data;
}

/** Common settings every service reads. Extend with `.extend({...})`. */
export const baseConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
