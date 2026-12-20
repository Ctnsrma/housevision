import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/** HTTP header carrying the correlation id (HLD 4). */
export const CORRELATION_HEADER = 'x-correlation-id';

const store = new AsyncLocalStorage<{ correlationId: string }>();

/** Run fn with a correlation id bound to the async context (NFR-OBS-01). */
export function withCorrelation<T>(correlationId: string | undefined, fn: () => T): T {
  return store.run({ correlationId: correlationId || randomUUID() }, fn);
}

/** Bind a correlation id to the rest of the current async context (for framework hooks that cannot wrap a callback). */
export function enterCorrelation(correlationId: string | undefined): string {
  const id = correlationId || randomUUID();
  store.enterWith({ correlationId: id });
  return id;
}

export function getCorrelationId(): string | undefined {
  return store.getStore()?.correlationId;
}
