import { describe, it, expect } from 'vitest';
import amqp from 'amqplib';
import { createEvent, validateEvent, type EventEnvelope } from '@housevision/contracts';
import { createAmqpPublisher, startAmqpConsumer } from '@housevision/shared';
import { readConfig } from '../src/config.js';
import { startWorker } from '../src/worker.js';
import { job, logger } from './fixtures.js';

const url = process.env.TEST_AMQP_URL;
const until = async (cond: () => boolean, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return; await new Promise(r => setTimeout(r, 50)); }
  throw new Error('timeout');
};

describe.skipIf(!url)('generation worker over RabbitMQ', () => {
  it('consumes jobs, publishes progress and results, and honours cancels', async () => {
    const tag = crypto.randomUUID();
    const queues = { jobs: `test.gen-jobs.${tag}`, cancel: `test.gen-cancel.${tag}` };
    const worker = await startWorker(readConfig({ AMQP_URL: url, CONCURRENCY: '1', PROGRESS_INTERVAL_MS: '100' }), logger, queues);
    const mine = new Set<string>();
    const seen: EventEnvelope[] = [];
    const listener = await startAmqpConsumer({
      url: url!, queue: `test.gen-out.${tag}`, bindings: ['generation.completed', 'generation.failed', 'generation.progress'], broadcast: true,
      handle: async (m: any) => { if (mine.has(m.data?.designRequestId)) seen.push(m); },
    });
    const pub = await createAmqpPublisher(url!);

    const ok = job(), cancelled = job();
    mine.add(ok.data.designRequestId); mine.add(cancelled.data.designRequestId);
    await pub.publish(createEvent({ type: 'generation.cancelled', producer: 'design-svc', correlationId: 'c', data: { designRequestId: cancelled.data.designRequestId } }));
    await new Promise(r => setTimeout(r, 200)); // broadcast delivery before the job
    await pub.publish(cancelled);
    await pub.publish(ok);

    await until(() => seen.some(e => e.type === 'generation.completed'));
    const done = seen.find(e => e.type === 'generation.completed')!;
    expect(validateEvent(done)).toEqual({ ok: true });
    expect(done.data).toMatchObject({ designRequestId: ok.data.designRequestId });
    expect(seen.some(e => e.type === 'generation.progress' && (e.data as any).designRequestId === ok.data.designRequestId)).toBe(true);
    expect(seen.filter(e => (e.data as any).designRequestId === cancelled.data.designRequestId)).toEqual([]);

    await worker.close(); await listener.close(); await pub.close();
    const conn = await amqp.connect(url!);
    const ch = await conn.createChannel();
    expect((await ch.checkQueue(queues.jobs)).messageCount).toBe(0); // every job acked
    await ch.deleteQueue(queues.jobs); await ch.deleteQueue(`${queues.jobs}.dead`);
    await conn.close();
  }, 30_000);
});
