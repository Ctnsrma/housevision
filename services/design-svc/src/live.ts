import { Redis } from 'ioredis';
import type { LiveChange, LivePublisher } from './core.js';

/** Channel realtime-gateway subscribes to for one design (ADR-028). */
export const liveChannel = (designId: string) => `rt:design:${designId}`;

/** Publishes saved commands on Redis. Ephemeral: a viewer that misses one sees a revision gap and reloads. */
export function createRedisLivePublisher(url: string): LivePublisher & { close(): Promise<void> } {
  // Never queue while disconnected: a late live update is worse than none.
  const redis = new Redis(url, { lazyConnect: false, enableOfflineQueue: false, maxRetriesPerRequest: 1 });
  redis.on('error', () => { /* logged by the caller when a publish fails */ });
  return {
    async publish(change: LiveChange) { await redis.publish(liveChannel(change.designId), JSON.stringify(change)); },
    async close() { redis.disconnect(); },
  };
}
