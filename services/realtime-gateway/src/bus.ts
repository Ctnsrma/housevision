import type { Redis } from 'ioredis';

/** Channel of one design: live changes from design-svc and presence notices between gateway instances (ADR-028). */
export const designChannel = (designId: string) => `rt:design:${designId}`;
const PATTERN = 'rt:design:*';
/** Channel of one user: their unread notification count from notification-svc (ADR-029). */
export const userChannel = (userId: string) => `rt:user:${userId}`;
const USER_PATTERN = 'rt:user:*';

export type BusHandler = (designId: string, message: unknown) => void;
export type UserHandler = (userId: string, message: unknown) => void;
export interface Bus {
  publish(designId: string, message: unknown): Promise<void>;
  subscribe(handler: BusHandler): Promise<void>;
  subscribeUsers(handler: UserHandler): Promise<void>;
  close(): Promise<void>;
}

/** One process: for tests and a single instance without Redis. */
export class MemoryBus implements Bus {
  private handlers: BusHandler[] = [];
  private userHandlers: UserHandler[] = [];
  async publish(designId: string, message: unknown) {
    const copy = JSON.parse(JSON.stringify(message)) as unknown; // as Redis would deliver it
    for (const h of this.handlers) queueMicrotask(() => h(designId, copy));
  }
  /** What notification-svc does over Redis. */
  async publishUser(userId: string, message: unknown) {
    const copy = JSON.parse(JSON.stringify(message)) as unknown;
    for (const h of this.userHandlers) queueMicrotask(() => h(userId, copy));
  }
  async subscribe(handler: BusHandler) { this.handlers.push(handler); }
  async subscribeUsers(handler: UserHandler) { this.userHandlers.push(handler); }
  async close() { this.handlers = []; this.userHandlers = []; }
}

/** Redis pub/sub; a subscribed connection can do nothing else, so publishing uses its own. */
export class RedisBus implements Bus {
  constructor(private readonly pub: Redis, private readonly sub: Redis) {}
  async publish(designId: string, message: unknown) { await this.pub.publish(designChannel(designId), JSON.stringify(message)); }
  async subscribe(handler: BusHandler) { await this.on(PATTERN, handler); }
  async subscribeUsers(handler: UserHandler) { await this.on(USER_PATTERN, handler); }
  private async on(pattern: string, handler: (id: string, message: unknown) => void) {
    this.sub.on('pmessage', (p: string, channel: string, text: string) => {
      if (p !== pattern) return;
      let message: unknown;
      try { message = JSON.parse(text); } catch { return; }
      handler(channel.slice(pattern.length - 1), message);
    });
    await this.sub.psubscribe(pattern);
  }
  async close() { this.sub.disconnect(); }
}
