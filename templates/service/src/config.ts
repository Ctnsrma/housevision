import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('__NAME__'),
  PORT: z.coerce.number().int().default(__PORT__),
  // Add service settings here, e.g. DATABASE_URL: z.string().url(),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
