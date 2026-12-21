import { createAmqpPublisher, startAmqpConsumer, type Logger } from '@housevision/shared';
import type { Config } from './config.js';
import { ThreadPool } from './pool.js';
import { Cancellations } from './cancellations.js';
import { jobHandler, cancelHandler } from './jobs.js';

export const JOB_QUEUE = 'generation-worker.jobs';
export const CANCEL_QUEUE = 'generation-worker.cancel';

export interface Worker { pool: ThreadPool; close(): Promise<void> }

/** Wires the broker to the engine threads. Queue names are overridable for tests. */
export async function startWorker(config: Config, logger: Logger, queues = { jobs: JOB_QUEUE, cancel: CANCEL_QUEUE }): Promise<Worker> {
  const pool = new ThreadPool(config.CONCURRENCY, config.STOP_GRACE_MS);
  const cancellations = new Cancellations(config.CANCEL_TTL_S * 1000);
  const publisher = await createAmqpPublisher(config.AMQP_URL);
  // Cancellations first, so a cancel published while a job waits is known when the job starts.
  const cancels = await startAmqpConsumer({
    url: config.AMQP_URL, queue: queues.cancel, bindings: ['generation.cancelled'], broadcast: true,
    handle: cancelHandler(cancellations), logger,
  });
  // One shared durable queue; prefetch = threads, so excess jobs wait in RabbitMQ (NFR-SCAL-03), and an unacked job
  // goes back to the queue if this instance dies (NFR-REL-04).
  const jobs = await startAmqpConsumer({
    url: config.AMQP_URL, queue: queues.jobs, bindings: ['generation.requested'], prefetch: config.CONCURRENCY,
    maxAttempts: 3, retryDelayMs: 2000, logger,
    handle: jobHandler({ pool, publisher, cancellations, logger, timeoutMs: config.JOB_TIMEOUT_S * 1000, progressIntervalMs: config.PROGRESS_INTERVAL_MS }),
  });
  return {
    pool,
    close: async () => {
      await jobs.close(); // stop taking jobs; unacked ones return to the queue
      await cancels.close();
      await pool.close();
      await publisher.close();
    },
  };
}
