import { describe, it, expect } from 'vitest';
import amqp from 'amqplib';
import { createEvent } from '@housevision/contracts';
import { createAmqpPublisher, startAmqpConsumer, NonRetryableError } from '../src';

const url = process.env.TEST_AMQP_URL;
const evt = () => createEvent({ type: 'project.archived', producer: 'test', correlationId: 'c', data: { projectId: crypto.randomUUID() } });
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
      url: url!, queue, bindings: ['project.archived'], retryDelayMs: 20, maxAttempts: 3,
      handle: async (m: any) => {
        if (!mine.has(m.id)) return;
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

    await consumer.close(); await pub.close();
    await ch.deleteQueue(queue); await ch.deleteQueue(`${queue}.dead`);
    await conn.close();
  }, 15_000);
});
