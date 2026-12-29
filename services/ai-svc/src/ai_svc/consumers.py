"""
RabbitMQ consumer, the same topology as @housevision/shared startAmqpConsumer: a durable queue bound to the
housevision.events topic exchange, a dead-letter queue, retries with exponential backoff, then dead-letter.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any, Callable

import aio_pika

from .observability import EVENTS_HANDLED, SERVICE, bind_correlation, info

EVENTS_EXCHANGE = "housevision.events"
DEAD_LETTER_EXCHANGE = "housevision.dlx"
log = logging.getLogger("ai-svc.consumer")


async def start_consumer(url: str, queue_name: str, bindings: tuple[str, ...], handle: Callable[[dict[str, Any]], Any],
                         max_attempts: int = 5, retry_delay: float = 0.5) -> Callable[[], Any]:
    conn = await aio_pika.connect_robust(url)
    ch = await conn.channel()
    await ch.set_qos(prefetch_count=10)
    events = await ch.declare_exchange(EVENTS_EXCHANGE, aio_pika.ExchangeType.TOPIC, durable=True)
    dlx = await ch.declare_exchange(DEAD_LETTER_EXCHANGE, aio_pika.ExchangeType.DIRECT, durable=True)
    dead = await ch.declare_queue(f"{queue_name}.dead", durable=True)
    await dead.bind(dlx, routing_key=queue_name)
    q = await ch.declare_queue(queue_name, durable=True, arguments={
        "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE, "x-dead-letter-routing-key": queue_name})
    for b in bindings:
        await q.bind(events, routing_key=b)

    async def on_message(msg: aio_pika.abc.AbstractIncomingMessage) -> None:
        attempts = int((msg.headers or {}).get("x-attempts", 0)) + 1
        try:
            body = json.loads(msg.body)
        except ValueError:
            log.warning("dead-lettering unreadable message %s", msg.message_id)
            EVENTS_HANDLED.labels(SERVICE, queue_name, "unparsed", "dead").inc()
            await msg.nack(requeue=False)
            return
        etype = body.get("type") if isinstance(body.get("type"), str) else "unparsed"
        bind_correlation(body.get("correlationId"))  # NFR-OBS-01: logs of this event carry the id of the request behind it
        started = time.perf_counter()
        try:
            result = await asyncio.to_thread(handle, body)
            await msg.ack()
            outcome = "duplicate" if result is False else "processed"
            EVENTS_HANDLED.labels(SERVICE, queue_name, etype, outcome).inc()
            info(log, "event handled", queue=queue_name, type=etype, outcome=outcome, ms=round((time.perf_counter() - started) * 1000))
        except Exception:
            log.exception("event %s failed (attempt %d)", body.get("id"), attempts)
            if attempts >= max_attempts:
                EVENTS_HANDLED.labels(SERVICE, queue_name, etype, "dead").inc()
                await msg.nack(requeue=False)
                return
            EVENTS_HANDLED.labels(SERVICE, queue_name, etype, "retry").inc()
            await asyncio.sleep(retry_delay * 2 ** (attempts - 1))
            await ch.default_exchange.publish(
                aio_pika.Message(msg.body, headers={**(msg.headers or {}), "x-attempts": attempts},
                                 message_id=msg.message_id, content_type="application/json",
                                 delivery_mode=aio_pika.DeliveryMode.PERSISTENT), routing_key=queue_name)
            await msg.ack()

    tag = await q.consume(on_message)

    async def close() -> None:
        await q.cancel(tag)
        await conn.close()

    return close
