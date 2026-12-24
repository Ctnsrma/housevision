import { randomUUID } from 'node:crypto';
import { createEvent, validateEvent, type EventEnvelope } from '@housevision/contracts';
import type { GenerationRequest, GenerationResult } from '@housevision/design-engine';
import type { CostModel } from '@housevision/estimation';
import { NonRetryableError, stableUuid, withCorrelation, type Logger, type Publisher } from '@housevision/shared';
import { ThreadError, type ThreadPool } from './pool.js';
import type { Cancellations } from './cancellations.js';

export const PRODUCER = 'generation-worker';

/** generation.requested v1 data (packages/contracts/events). */
export type JobData = {
  designRequestId: string; projectId: string; reqVersionId: string; ruleSetVersion: string; priceSnapshotId: string;
  seed: number; input?: Omit<GenerationRequest, 'seed'>;
  /** FR-EST-28: absent when estimation-svc was unavailable; budget is then scored by wall length. */
  cost?: CostModel & { catalogVersion: string };
};
export type Outcome = 'completed' | 'failed' | 'cancelled' | 'skipped';

export interface JobDeps {
  pool: Pick<ThreadPool, 'run'>;
  publisher: Publisher;
  cancellations: Cancellations;
  logger: Logger;
  timeoutMs: number;
  progressIntervalMs: number;
}

/**
 * One job -> at most one outcome event, published with broker confirms before the job is acked (NFR-REL-04).
 * The engine is deterministic and outcome ids derive from the job id, so a redelivered job publishes the same event
 * and design-svc's dedupe drops the copy (ADR-015). Broker errors propagate, so the consumer retries the job.
 */
export function jobHandler(d: JobDeps) {
  return async (message: unknown): Promise<Outcome> => {
    const v = validateEvent(message);
    if (!v.ok) throw new NonRetryableError(`invalid job: ${v.errors.join('; ')}`);
    const job = message as EventEnvelope<JobData>;
    if (job.type !== 'generation.requested') throw new NonRetryableError(`unexpected event ${job.type}`);
    return withCorrelation(job.correlationId, () => run(d, job));
  };
}

async function run(d: JobDeps, job: EventEnvelope<JobData>): Promise<Outcome> {
  const { designRequestId, seed, input, cost } = job.data;
  const log = d.logger.child({ designRequestId, jobId: job.id });
  const publish = (type: string, data: Record<string, unknown>, id: string = randomUUID()) =>
    d.publisher.publish({ ...createEvent({ type, producer: PRODUCER, correlationId: job.correlationId, data }), id });
  const fail = async (reason: string, explanation?: GenerationResult['explanation']) => {
    await publish('generation.failed', { designRequestId, reason, ...(explanation ? { explanation } : {}) }, stableUuid(job.id, 'outcome'));
    log.info({ reason }, 'generation failed');
    return 'failed' as const;
  };

  if (d.cancellations.has(designRequestId)) { log.info('job cancelled before it started'); return 'skipped'; }
  if (!input) return fail('the job carries no generation input');

  const controller = new AbortController();
  const off = d.cancellations.onCancel(designRequestId, () => controller.abort('cancelled'));
  const timer = setTimeout(() => controller.abort('timeout'), d.timeoutMs);
  let lastProgress = 0;
  const started = Date.now();
  try {
    const result = await d.pool.run({ ...input, seed }, {
      signal: controller.signal,
      ...(cost ? { cost: { catalog: cost.catalog, userPrices: cost.userPrices, inputs: cost.inputs, budget: cost.budget, contingencyPct: cost.contingencyPct } } : {}),
      onProgress: p => {
        const now = Date.now();
        if (now - lastProgress < d.progressIntervalMs && p.generation < p.generations) return;
        lastProgress = now;
        // Ephemeral: a lost update is replaced by the next one, so failures only log.
        publish('generation.progress', { designRequestId, ...p }).catch(err => log.warn({ err }, 'progress not published'));
      },
    });
    if (controller.signal.reason === 'cancelled') { log.info('job cancelled while running'); return 'cancelled'; }
    if (controller.signal.reason === 'timeout') log.warn({ timeoutMs: d.timeoutMs }, 'generation hit the time limit; keeping the designs found so far');
    if (!result.candidates.length) return fail(controller.signal.reason === 'timeout' ? 'generation timed out' : 'no valid design was found', result.explanation);

    const data = {
      designRequestId, generatorVersion: result.generatorVersion, seed: result.seed,
      settings: result.settings, weights: result.weights, stats: result.stats,
      candidates: result.candidates.map(c => ({
        candidateId: stableUuid(designRequestId, c.id), layout: c.layout, focus: c.focus, bestMatch: c.bestMatch, scores: { ...c.scores },
      })),
      ...(result.explanation ? { explanation: result.explanation } : {}),
    };
    const evt = { ...createEvent({ type: 'generation.completed', producer: PRODUCER, correlationId: job.correlationId, data }), id: stableUuid(job.id, 'outcome') };
    const check = validateEvent(evt);
    if (!check.ok) { log.error({ errors: check.errors }, 'generator output does not match generation.completed v1'); return fail('the generator produced an invalid result'); }
    await d.publisher.publish(evt);
    log.info({ candidates: data.candidates.length, ms: Date.now() - started, evaluations: result.stats.evaluations }, 'generation completed');
    return 'completed';
  } catch (err) {
    if (err instanceof ThreadError && err.killed && controller.signal.reason === 'cancelled') return 'cancelled';
    if (err instanceof ThreadError && err.killed) return fail('generation timed out');
    if (err instanceof ThreadError) throw err; // the thread died (e.g. out of memory): retry, then dead-letter
    log.error({ err }, 'generator error');
    return fail('the generator failed on these inputs'); // deterministic: retrying gives the same error
  } finally {
    clearTimeout(timer);
    off();
  }
}

/** generation.cancelled on this instance's broadcast queue. */
export function cancelHandler(cancellations: Cancellations) {
  return async (message: unknown) => {
    const v = validateEvent(message);
    if (!v.ok) throw new NonRetryableError(`invalid event: ${v.errors.join('; ')}`);
    const evt = message as EventEnvelope<{ designRequestId: string }>;
    if (evt.type === 'generation.cancelled') cancellations.cancel(evt.data.designRequestId);
  };
}
