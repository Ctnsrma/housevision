import { describe, it, expect } from 'vitest';
import amqp from 'amqplib';
import { createEvent } from '@housevision/contracts';
import { createAmqpPublisher, EVENTS_EXCHANGE } from '../src';

const url = process.env.TEST_AMQP_URL;

describe.skipIf(!url)('rabbitmq publisher', () => {
  it('publishes persistent events routed by type with correlation header', async () => {
    const conn = await amqp.connect(url!);
    const ch = await conn.createChannel();
    await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
    const { queue } = await ch.assertQueue('', { exclusive: true });
    await ch.bindQueue(queue, EVENTS_EXCHANGE, 'user.*');
    const pub = await createAmqpPublisher(url!);
    const evt = createEvent({ type: 'user.registered', producer: 'test', correlationId: 'c-9', data: { userId: crypto.randomUUID(), email: 'a@b.co' } });
    await pub.publish(evt);
    await pub.publish(createEvent({ type: 'project.archived', producer: 'test', correlationId: 'c', data: { projectId: crypto.randomUUID() } }));
    const msg = await new Promise<amqp.ConsumeMessage>(res => ch.consume(queue, m => m && res(m), { noAck: true }));
    expect(msg.fields.routingKey).toBe('user.registered');
    expect(msg.properties.messageId).toBe(evt.id);
    expect(msg.properties.deliveryMode).toBe(2);
    expect(msg.properties.headers?.['x-correlation-id']).toBe('c-9');
    expect(JSON.parse(msg.content.toString())).toEqual(evt);
    await new Promise(r => setTimeout(r, 200));
    expect((await ch.checkQueue(queue)).messageCount).toBe(0); // project.archived not routed here
    await pub.close(); await conn.close();
  });
});
