import amqp from 'amqplib';
import type { EventEnvelope } from '@housevision/contracts';
import type { Publisher } from './outbox.js';

/** Topic exchange for all domain events; routing key = event type (HLD 4). */
export const EVENTS_EXCHANGE = 'housevision.events';

export interface AmqpPublisher extends Publisher { close(): Promise<void> }

/** Publisher with broker confirms: publish() resolves only after RabbitMQ has persisted the message. */
export async function createAmqpPublisher(url: string): Promise<AmqpPublisher> {
  const conn = await amqp.connect(url);
  const ch = await conn.createConfirmChannel();
  await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  return {
    publish: (evt: EventEnvelope) => new Promise<void>((resolve, reject) => {
      ch.publish(EVENTS_EXCHANGE, evt.type, Buffer.from(JSON.stringify(evt)), {
        persistent: true, messageId: evt.id, contentType: 'application/json', timestamp: Math.floor(Date.parse(evt.occurredAt) / 1000),
        headers: { 'x-correlation-id': evt.correlationId },
      }, err => (err ? reject(err) : resolve()));
    }),
    close: async () => { await ch.close().catch(() => undefined); await conn.close().catch(() => undefined); },
  };
}
