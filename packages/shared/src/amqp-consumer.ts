import { randomUUID } from 'node:crypto';
import amqp from 'amqplib';
import { EVENTS_EXCHANGE } from './amqp.js';
import { NonRetryableError } from './consumer.js';
import { withCorrelation } from './correlation.js';
import type { Logger } from './logger.js';
import { errorFingerprint, eventDuration, eventsHandled } from './metrics.js';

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
  /**
   * Every instance gets every message (e.g. cancellations): a private, exclusive queue named `<queue>.<random>`
   * that disappears with the connection. No dead-lettering; a message that keeps failing is dropped.
   */
  broadcast?: boolean;
}

export interface AmqpConsumer { close(graceMs?: number): Promise<void> }

/**
 * At-least-once consumer (ADR-001): ack after the handler commits; transient failures are retried with
 * backoff by re-sending with an attempt counter; poison messages go to `<queue>.dead` for inspection.
 */
export async function startAmqpConsumer(o: AmqpConsumerOptions): Promise<AmqpConsumer> {
  const { maxAttempts = 5, retryDelayMs = 500, logger } = o;
  const conn = await amqp.connect(o.url);
  const ch = await conn.createChannel();
  await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  const queue = o.broadcast ? `${o.queue}.${randomUUID()}` : o.queue;
  if (o.broadcast) {
    await ch.assertQueue(queue, { exclusive: true, autoDelete: true, durable: false });
  } else {
    await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
    await ch.assertQueue(`${queue}.dead`, { durable: true });
    await ch.bindQueue(`${queue}.dead`, DEAD_LETTER_EXCHANGE, queue);
    await ch.assertQueue(queue, { durable: true, deadLetterExchange: DEAD_LETTER_EXCHANGE, deadLetterRoutingKey: queue });
  }
  for (const b of o.bindings) await ch.bindQueue(queue, EVENTS_EXCHANGE, b);
  await ch.prefetch(o.prefetch ?? 10);

  const timers = new Set<NodeJS.Timeout>();
  let closing = false;

  const inflight = new Set<Promise<void>>();
  const { consumerTag } = await ch.consume(queue, msg => {
    if (!msg) return;
    const run = (async () => {
      const attempts = Number(msg.properties.headers?.['x-attempts'] ?? 0) + 1;
      let body: unknown;
      const started = performance.now();
      // The queue name without a broadcast queue's random suffix, and the event type from the body (a retried message is
      // re-sent straight to the queue, so its routing key is the queue name): both low-cardinality labels.
      const labels = { queue: o.queue, type: 'unparsed' };
      let correlationId: string | undefined;
      try {
        body = JSON.parse(msg.content.toString('utf8'));
        const t = (body as { type?: unknown } | null)?.type;
        if (typeof t === 'string' && /^[a-z_.]{1,64}$/.test(t)) labels.type = t;
        const c = (body as { correlationId?: unknown } | null)?.correlationId;
        if (typeof c === 'string') correlationId = c;
        const result = await withCorrelation(correlationId, () => o.handle(body));
        ch.ack(msg);
        const outcome = result === 'duplicate' ? 'duplicate' : 'processed';
        const seconds = (performance.now() - started) / 1000;
        eventsHandled.inc({ ...labels, outcome });
        eventDuration.observe(labels, seconds);
        // NFR-OBS-03: the asynchronous hop shows up in the request's trace (tools/trace.mjs) under the same id.
        logger?.info({ correlationId, queue: o.queue, type: labels.type, outcome, ms: Math.round(seconds * 1000) }, 'event handled');
      } catch (err) {
        const poison = body === undefined || err instanceof NonRetryableError || attempts >= maxAttempts;
        eventsHandled.inc({ ...labels, outcome: poison ? 'dead' : 'retry' });
        logger?.warn({ err, fingerprint: errorFingerprint(err), correlationId, queue, type: labels.type, messageId: msg.properties.messageId, attempts, deadLettered: poison }, 'event handling failed');
        if (poison || closing) {
          try { ch.nack(msg, false, !poison && closing); } catch { /* channel closed: unacked message is redelivered */ }
          return;
        }
        const t = setTimeout(() => {
          timers.delete(t);
          try {
            ch.sendToQueue(queue, msg.content, { ...msg.properties, headers: { ...msg.properties.headers, 'x-attempts': attempts } });
            ch.ack(msg);
          } catch { /* channel closed: unacked message is redelivered */ }
        }, retryDelayMs * 2 ** (attempts - 1));
        timers.add(t);
      }
    })();
    inflight.add(run);
    void run.finally(() => inflight.delete(run));
  });

  return {
    // Stop taking messages, give handlers already running a moment to finish and ack, then close.
    // A handler still running after that keeps its message unacked, and the broker redelivers it.
    close: async (graceMs = 2000) => {
      closing = true;
      for (const t of timers) clearTimeout(t);
      await ch.cancel(consumerTag).catch(() => undefined);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.allSettled([...inflight]),
        new Promise(r => { timer = setTimeout(r, graceMs); }),
      ]);
      clearTimeout(timer);
      await ch.close().catch(() => undefined);
      await conn.close().catch(() => undefined);
    },
  };
}
