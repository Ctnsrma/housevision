import type { Redis } from 'ioredis';

/** Channel of one design: live changes from design-svc and presence notices between gateway instances (ADR-028). */
export const designChannel = (designId: string) => `rt:design:${designId}`;
const PATTERN = 'rt:design:*';

export type BusHandler = (designId: string, message: unknown) => void;
export interface Bus {
  publish(designId: string, message: unknown): Promise<void>;
  subscribe(handler: BusHandler): Promise<void>;
  close(): Promise<void>;
}

/** One process: for tests and a single instance without Redis. */
export class MemoryBus implements Bus {
  private handlers: BusHandler[] = [];
  async publish(designId: string, message: unknown) {
    const copy = JSON.parse(JSON.stringify(message)) as unknown; // as Redis would deliver it
    for (const h of this.handlers) queueMicrotask(() => h(designId, copy));
  }
  async subscribe(handler: BusHandler) { this.handlers.push(handler); }
  async close() { this.handlers = []; }
}

/** Redis pub/sub; a subscribed connection can do nothing else, so publishing uses its own. */
export class RedisBus implements Bus {
  constructor(private readonly pub: Redis, private readonly sub: Redis) {}
  async publish(designId: string, message: unknown) { await this.pub.publish(designChannel(designId), JSON.stringify(message)); }
  async subscribe(handler: BusHandler) {
    this.sub.on('pmessage', (_p: string, channel: string, text: string) => {
      let message: unknown;
      try { message = JSON.parse(text); } catch { return; }
      handler(channel.slice('rt:design:'.length), message);
    });
    await this.sub.psubscribe(PATTERN);
  }
  async close() { this.sub.disconnect(); }
}
