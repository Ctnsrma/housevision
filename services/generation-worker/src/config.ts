import { availableParallelism } from 'node:os';
import { baseConfigSchema, loadConfig, z } from '@housevision/shared';

export const configSchema = baseConfigSchema.extend({
  SERVICE_NAME: z.string().default('generation-worker'),
  /** Health endpoint only. */
  PORT: z.coerce.number().int().default(4005),
  AMQP_URL: z.string().url(),
  /** Engine threads = jobs in flight; the rest wait in the queue (NFR-SCAL-03). Default: one core left for I/O. */
  CONCURRENCY: z.coerce.number().int().min(1).max(64).default(Math.max(1, availableParallelism() - 1)),
  /** Safety limit per job; the engine stops and returns what it found (NFR-PERF-07 targets 60 s at p95). */
  JOB_TIMEOUT_S: z.coerce.number().int().min(1).default(120),
  /** A thread that ignores a stop request this long is terminated. */
  STOP_GRACE_MS: z.coerce.number().int().min(100).default(5000),
  /** generation.progress at most this often per job (NFR-PERF-07: an update every 2 s or less). */
  PROGRESS_INTERVAL_MS: z.coerce.number().int().min(100).max(2000).default(1000),
  /** How long a cancellation is remembered for jobs not yet started. */
  CANCEL_TTL_S: z.coerce.number().int().min(60).default(3600),
});
export type Config = z.infer<typeof configSchema>;

export const readConfig = (env: Record<string, string | undefined> = process.env): Config => loadConfig(configSchema, env);
