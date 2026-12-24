import { describe, it, expect } from 'vitest';
import { createEvent, validateEvent } from '@housevision/contracts';
import { generate, type GenerationRequest, type GenerationResult } from '@housevision/design-engine';
import { NonRetryableError } from '@housevision/shared';
import { jobHandler, cancelHandler, type JobDeps } from '../src/jobs.js';
import { Cancellations } from '../src/cancellations.js';
import { ThreadError, type RunOptions } from '../src/pool.js';
import { readConfig } from '../src/config.js';
import { costScorer } from '@housevision/estimation';
import { costModel, job, RecordingPublisher, logger } from './fixtures.js';

/** Runs the engine in-process; `behave` replaces it for failure cases. */
function fakePool(behave?: (req: GenerationRequest, opts: RunOptions) => Promise<GenerationResult>) {
  const calls: GenerationRequest[] = [];
  return {
    calls,
    run: async (req: GenerationRequest, opts: RunOptions = {}) => {
      calls.push(req);
      if (behave) return behave(req, opts);
      const cost = opts.cost ? costScorer(opts.cost) : null;
      return generate(req, { onProgress: opts.onProgress, shouldCancel: () => !!opts.signal?.aborted, ...(cost ? { cost } : {}) });
    },
  };
}
function setup(pool = fakePool(), over: Partial<JobDeps> = {}) {
  const publisher = new RecordingPublisher();
  const cancellations = new Cancellations(60_000);
  const handle = jobHandler({ pool, publisher, cancellations, logger, timeoutMs: 30_000, progressIntervalMs: 1000, ...over });
  return { publisher, cancellations, handle, pool };
}

describe('job handler', () => {
  it('publishes one valid generation.completed with ids derived from the job (FR-GEN-31, NFR-REL-04)', async () => {
    const { handle, publisher, pool } = setup();
    const j = job();
    expect(await handle(j)).toBe('completed');
    expect(pool.calls[0]).toMatchObject({ seed: 7, site: { roadSides: ['front'] } });
    const [done] = publisher.of('generation.completed');
    expect(validateEvent(done)).toEqual({ ok: true });
    expect(done).toMatchObject({ producer: 'generation-worker', correlationId: j.correlationId });
    const data = done.data as { candidates: { candidateId: string; focus: string }[]; generatorVersion: string; designRequestId: string };
    expect(data.designRequestId).toBe(j.data.designRequestId);
    expect(data.candidates.length).toBeGreaterThanOrEqual(3);
    expect(data.candidates[0].focus).toBe('best-match');

    // redelivery: same event id and same candidates, so design-svc drops the copy
    await handle(j);
    const [, again] = publisher.of('generation.completed');
    expect(again.id).toBe(done.id);
    expect(again.data).toEqual(done.data);
  });

  it('scores budget with the cost model the job carries (FR-EST-28)', async () => {
    const { handle, publisher } = setup();
    const j = job({ cost: costModel(), priceSnapshotId: crypto.randomUUID() });
    expect(validateEvent(j)).toEqual({ ok: true });
    expect(await handle(j)).toBe('completed');
    const score = costScorer(costModel())!;
    const { candidates } = publisher.of('generation.completed')[0].data as { candidates: { layout: Parameters<typeof score>[0]; scores: { budget: number } }[] };
    for (const c of candidates) expect(c.scores.budget).toBeCloseTo(score(c.layout).score, 2); // scores keep 3 decimals

    // Without a cost model the score is the wall-length one, which differs.
    const plain = setup();
    await plain.handle(job());
    const before = (plain.publisher.of('generation.completed')[0].data as { candidates: { scores: { budget: number } }[] }).candidates.map(c => c.scores.budget);
    expect(before).not.toEqual(candidates.map(c => c.scores.budget));
  });

  it('reports progress at most once per interval, and always the last generation (NFR-PERF-07)', async () => {
    const { handle, publisher } = setup(fakePool(), { progressIntervalMs: 60_000 });
    await handle(job());
    const progress = publisher.of('generation.progress');
    expect(progress.length).toBeGreaterThanOrEqual(1);
    expect(progress.length).toBeLessThanOrEqual(3); // first, then one per island end
    for (const p of progress) expect(validateEvent(p)).toEqual({ ok: true });
    const last = progress[progress.length - 1].data as { generation: number; generations: number };
    expect(last.generation).toBe(last.generations);
  });

  it('skips a job cancelled before it started, and stops one cancelled while running (FR-GEN-04)', async () => {
    const early = setup();
    const j = job();
    await cancelHandler(early.cancellations)(createEvent({ type: 'generation.cancelled', producer: 'design-svc', correlationId: 'c', data: { designRequestId: j.data.designRequestId } }));
    expect(await early.handle(j)).toBe('skipped');
    expect(early.pool.calls).toHaveLength(0);
    expect(early.publisher.events).toHaveLength(0);

    let cancel: () => void = () => {};
    const running = setup(fakePool(async (_req, opts) => {
      cancel();
      expect(opts.signal?.aborted).toBe(true);
      return { candidates: [] } as unknown as GenerationResult;
    }));
    const k = job();
    cancel = () => running.cancellations.cancel(k.data.designRequestId);
    expect(await running.handle(k)).toBe('cancelled');
    expect(running.publisher.events).toHaveLength(0);
  });

  it('keeps the designs found when the time limit stops the engine', async () => {
    const { handle, publisher } = setup(fakePool(async (req, opts) => {
      await new Promise(r => setTimeout(r, 30));
      expect(opts.signal?.aborted).toBe(true);
      return generate({ ...req, settings: { ...req.settings, generations: 4 } });
    }), { timeoutMs: 1 });
    expect(await handle(job())).toBe('completed');
    expect(publisher.of('generation.completed')).toHaveLength(1);
  });

  it('turns no designs, engine errors and stuck threads into generation.failed', async () => {
    const none = setup(fakePool(async req => generate({ ...req, requirement: { ...req.requirement, builtUpArea: 5000 } })));
    expect(await none.handle(job())).toBe('failed');
    const [f] = none.publisher.of('generation.failed');
    expect(validateEvent(f)).toEqual({ ok: true });
    expect(f.data).toMatchObject({ reason: 'no valid design was found', explanation: { reasons: expect.any(Array) } });

    const broken = setup(fakePool(async () => { throw new TypeError('boom'); }));
    expect(await broken.handle(job())).toBe('failed');
    expect(broken.publisher.of('generation.failed')[0].data).toMatchObject({ reason: 'the generator failed on these inputs' });

    const stuck = setup(fakePool(async () => { throw new ThreadError('terminated', true); }));
    expect(await stuck.handle(job())).toBe('failed');
    expect(stuck.publisher.of('generation.failed')[0].data).toMatchObject({ reason: 'generation timed out' });

    const noInput = setup();
    expect(await noInput.handle(job({ input: undefined }))).toBe('failed');
  });

  it('lets broker errors and dead threads propagate, so the job is retried', async () => {
    const down = setup();
    down.publisher.failNext = 99;
    await expect(down.handle(job())).rejects.toThrow('broker unavailable');
    const crashed = setup(fakePool(async () => { throw new ThreadError('generator thread exited (1)', false); }));
    await expect(crashed.handle(job())).rejects.toBeInstanceOf(ThreadError);
  });

  it('dead-letters malformed jobs', async () => {
    const { handle } = setup();
    await expect(handle({ nope: true })).rejects.toBeInstanceOf(NonRetryableError);
    const wrong = createEvent({ type: 'generation.cancelled', producer: 'x', correlationId: 'c', data: { designRequestId: crypto.randomUUID() } });
    await expect(handle(wrong)).rejects.toBeInstanceOf(NonRetryableError);
  });
});

describe('cancellations', () => {
  it('remember cancels for a while and notify listeners', () => {
    let now = 0;
    const c = new Cancellations(1000, () => now);
    let heard = 0;
    const off = c.onCancel('a', () => heard++);
    c.cancel('a');
    expect(heard).toBe(1);
    expect(c.has('a')).toBe(true);
    off();
    c.cancel('a');
    expect(heard).toBe(1);
    now = 5000;
    expect(c.has('a')).toBe(false);
  });
});

describe('config', () => {
  it('needs the broker; at least one thread', () => {
    expect(readConfig({ AMQP_URL: 'amqp://localhost' }).CONCURRENCY).toBeGreaterThanOrEqual(1);
    expect(() => readConfig({})).toThrow();
    expect(() => readConfig({ AMQP_URL: 'amqp://x', PROGRESS_INTERVAL_MS: '5000' })).toThrow();
  });
});

