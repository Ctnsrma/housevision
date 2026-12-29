import { describe, it, expect } from 'vitest';
import amqp from 'amqplib';
import { createEvent } from '@housevision/contracts';
import { Writable } from 'node:stream';
import { createAmqpPublisher, startAmqpConsumer, NonRetryableError, metricsRegistry, createLogger, getCorrelationId } from '../src';

const url = process.env.TEST_AMQP_URL;
const evt = () => createEvent({ type: 'project.archived', producer: 'test', correlationId: `c-${crypto.randomUUID()}`, data: { projectId: crypto.randomUUID() } });
const lines: any[] = [];
const logger = createLogger({ service: 't', destination: new Writable({ write(c, _e, cb) { lines.push(JSON.parse(c.toString())); cb(); } }) });
const until = async (cond: () => boolean | Promise<boolean>, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return; await new Promise(r => setTimeout(r, 50)); }
  throw new Error('timeout');
};

describe.skipIf(!url)('rabbitmq consumer', () => {
  it('delivers bound events, retries transient failures, dead-letters poison messages', async () => {
    const queue = `test.${crypto.randomUUID()}`;
    const seen: string[] = [];
    const mine = new Set<string>(); // other test files publish to the same exchange in parallel
    const failuresLeft = new Map<string, number>();
    const consumer = await startAmqpConsumer({
      url: url!, queue, bindings: ['project.archived'], retryDelayMs: 20, maxAttempts: 3, logger,
      handle: async (m: any) => {
        if (!mine.has(m.id)) return;
        expect(getCorrelationId()).toBe(m.correlationId); // the handler runs under the event's correlation id
        if (m.data?.poison) throw new NonRetryableError('bad');
        const left = failuresLeft.get(m.id) ?? 0;
        if (left > 0) { failuresLeft.set(m.id, left - 1); throw new Error('transient'); }
        seen.push(m.id);
      },
    });
    const pub = await createAmqpPublisher(url!);
    const ok = evt(), flaky = evt(), hopeless = evt();
    for (const e of [ok, flaky, hopeless]) mine.add(e.id);
    failuresLeft.set(flaky.id, 2);      // succeeds on attempt 3
    failuresLeft.set(hopeless.id, 99);  // exhausts 3 attempts
    await pub.publish(ok);
    await pub.publish(flaky);
    await pub.publish(hopeless);
    await pub.publish(createEvent({ type: 'user.updated', producer: 't', correlationId: 'c', data: { userId: crypto.randomUUID(), displayName: 'x' } })); // not bound

    await until(() => seen.length === 2);
    expect(seen.sort()).toEqual([ok.id, flaky.id].sort());

    const conn = await amqp.connect(url!);
    const ch = await conn.createChannel();
    await ch.sendToQueue(queue, Buffer.from('not json'));
    await until(async () => (await ch.checkQueue(`${queue}.dead`)).messageCount === 2);
    const deadBodies: string[] = [];
    for (let i = 0; i < 2; i++) {
      const m = await ch.get(`${queue}.dead`, { noAck: true });
      if (m) deadBodies.push(m.content.toString());
    }
    const deadIds = deadBodies.map(b => (b.startsWith('{') ? JSON.parse(b).id : b));
    expect(deadIds.sort()).toEqual([hopeless.id, 'not json'].sort());

    // NFR-OBS-02: outcomes and durations by event type, never by the per-test queue's routing key on retries.
    const handled = Object.fromEntries((await metricsRegistry.getMetricsAsJSON()).find(m => m.name === 'hv_events_handled_total')!.values
      .filter(v => v.labels.queue === queue).map(v => [`${v.labels.type}:${v.labels.outcome}`, v.value]));
    expect(handled).toMatchObject({ 'project.archived:dead': 1, 'project.archived:retry': 4, 'unparsed:dead': 1 });
    expect(handled['project.archived:processed']).toBeGreaterThanOrEqual(2); // other files publish this type in parallel
    // NFR-OBS-03: each handled event is one log line under the id of the request that caused it.
    expect(lines.find(l => l.msg === 'event handled' && l.correlationId === ok.correlationId))
      .toMatchObject({ queue, type: 'project.archived', outcome: 'processed', ms: expect.any(Number) });
    expect(lines.find(l => l.msg === 'event handling failed' && l.correlationId === hopeless.correlationId)?.fingerprint).toMatch(/^[0-9a-f]{12}$/);

    await consumer.close(); await pub.close();
    await ch.deleteQueue(queue); await ch.deleteQueue(`${queue}.dead`);
    await conn.close();
  }, 15_000);

  it('lets a handler already running finish and ack when closing, and stops taking new messages', async () => {
    const queue = `test.${crypto.randomUUID()}`;
    const mine = new Set<string>();
    let started = 0, finished = 0;
    const consumer = await startAmqpConsumer({
      url: url!, queue, bindings: ['project.archived'], prefetch: 1,
      handle: async (m: any) => {
        if (!mine.has(m.id)) return;
        started++;
        await new Promise(r => setTimeout(r, 300));
        finished++;
      },
    });
    const pub = await createAmqpPublisher(url!);
    const first = evt(), second = evt();
    mine.add(first.id); mine.add(second.id);
    await pub.publish(first); await pub.publish(second);
    await until(() => started === 1);
    await consumer.close();
    expect([started, finished]).toEqual([1, 1]);

    const conn = await amqp.connect(url!);
    const ch = await conn.createChannel();
    // The first was acked before the channel closed; the second was never taken and is still waiting.
    expect((await ch.checkQueue(queue)).messageCount).toBe(1);
    await pub.close();
    await ch.deleteQueue(queue); await ch.deleteQueue(`${queue}.dead`);
    await conn.close();
  }, 15_000);

  it('broadcast queues give every instance every message and vanish with the connection', async () => {
    const prefix = `test-bc.${crypto.randomUUID()}`;
    const got: string[][] = [[], []];
    const target = evt();
    const consumers = await Promise.all([0, 1].map(i => startAmqpConsumer({
      url: url!, queue: prefix, bindings: ['project.archived'], broadcast: true,
      handle: async (m: any) => { if (m.id === target.id) got[i].push(m.id); },
    })));
    const pub = await createAmqpPublisher(url!);
    await pub.publish(target);
    await until(() => got[0].length === 1 && got[1].length === 1);
    await Promise.all(consumers.map(c => c.close()));
    await pub.close();
  });
});
