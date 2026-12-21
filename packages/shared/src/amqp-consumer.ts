import amqp from 'amqplib';
import { EVENTS_EXCHANGE } from './amqp.js';
import { NonRetryableError } from './consumer.js';
import type { Logger } from './logger.js';

/** Dead letters of every queue go here, routed by queue name into `<queue>.dead`. */
export const DEAD_LETTER_EXCHANGE = 'housevision.dlx';

export interface AmqpConsumerOptions {
  url: string;
  /** Durable queue owned by one consumer, e.g. `project-svc.user-directory`. */
  queue: string;
  /** Routing keys (event types or patterns like `member.*`) bound from the events exchange. */
  bindings: string[];
  /** Usually an `idempotentHandler(...)`. Throw NonRetryableError for messages that can never succeed. */
  handle: (message: unknown) => Promise<unknown>;
  logger?: Logger;
  prefetch?: number;
  /** Attempts before dead-lettering a failing message. */
  maxAttempts?: number;
  /** Base retry delay; doubles per attempt. */
  retryDelayMs?: number;
}

export interface AmqpConsumer { close(): Promise<void> }

/**
 * At-least-once consumer (ADR-001): ack after the handler commits; transient failures are retried with
 * backoff by re-sending with an attempt counter; poison messages go to `<queue>.dead` for inspection.
 */
export async function startAmqpConsumer(o: AmqpConsumerOptions): Promise<AmqpConsumer> {
  const { maxAttempts = 5, retryDelayMs = 500, logger } = o;
  const conn = await amqp.connect(o.url);
  const ch = await conn.createChannel();
  await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
  await ch.assertQueue(`${o.queue}.dead`, { durable: true });
  await ch.bindQueue(`${o.queue}.dead`, DEAD_LETTER_EXCHANGE, o.queue);
  await ch.assertQueue(o.queue, { durable: true, deadLetterExchange: DEAD_LETTER_EXCHANGE, deadLetterRoutingKey: o.queue });
  for (const b of o.bindings) await ch.bindQueue(o.queue, EVENTS_EXCHANGE, b);
  await ch.prefetch(o.prefetch ?? 10);

  const timers = new Set<NodeJS.Timeout>();
  let closing = false;

  await ch.consume(o.queue, msg => {
    if (!msg) return;
    void (async () => {
      const attempts = Number(msg.properties.headers?.['x-attempts'] ?? 0) + 1;
      let body: unknown;
      try {
        body = JSON.parse(msg.content.toString('utf8'));
        await o.handle(body);
        ch.ack(msg);
      } catch (err) {
        const poison = body === undefined || err instanceof NonRetryableError || attempts >= maxAttempts;
        logger?.warn({ err, queue: o.queue, messageId: msg.properties.messageId, attempts, deadLettered: poison }, 'event handling failed');
        if (poison || closing) { ch.nack(msg, false, !poison && closing); return; }
        const t = setTimeout(() => {
          timers.delete(t);
          try {
            ch.sendToQueue(o.queue, msg.content, { ...msg.properties, headers: { ...msg.properties.headers, 'x-attempts': attempts } });
            ch.ack(msg);
          } catch { /* channel closed: unacked message is redelivered */ }
        }, retryDelayMs * 2 ** (attempts - 1));
        timers.add(t);
      }
    })();
  });

  return {
    close: async () => {
      closing = true;
      for (const t of timers) clearTimeout(t);
      await ch.close().catch(() => undefined);
      await conn.close().catch(() => undefined);
    },
  };
}
