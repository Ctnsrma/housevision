import type { Redis } from 'ioredis';
import type { Role } from '@housevision/shared';

export interface Viewer { connId: string; userId: string; role: Role; selection: string | null; floor?: number }

/**
 * Who is viewing each design, shared by every gateway instance. Each entry carries the time it was last refreshed;
 * instances refresh their own every few seconds, so the sockets of an instance that died drop out after the TTL.
 */
export interface PresenceStore {
  put(designId: string, v: Viewer, now: number): Promise<void>;
  remove(designId: string, connId: string): Promise<void>;
  /** Live viewers; stale ones are removed on the way. */
  list(designId: string, now: number): Promise<Viewer[]>;
}

type Entry = Viewer & { at: number };
const live = (entries: Entry[], now: number, ttlMs: number) => {
  const fresh = entries.filter(e => now - e.at <= ttlMs), stale = entries.filter(e => now - e.at > ttlMs);
  const out = fresh.map(({ at: _at, ...v }) => v).sort((a, b) => a.connId.localeCompare(b.connId));
  return { out, stale };
};

export class MemoryPresence implements PresenceStore {
  private rooms = new Map<string, Map<string, Entry>>();
  constructor(private readonly ttlMs: number) {}
  async put(designId: string, v: Viewer, now: number) {
    const room = this.rooms.get(designId) ?? new Map<string, Entry>();
    room.set(v.connId, { ...v, at: now });
    this.rooms.set(designId, room);
  }
  async remove(designId: string, connId: string) { this.rooms.get(designId)?.delete(connId); }
  async list(designId: string, now: number) {
    const room = this.rooms.get(designId);
    if (!room) return [];
    const { out, stale } = live([...room.values()], now, this.ttlMs);
    for (const s of stale) room.delete(s.connId);
    return out;
  }
}

/** One hash per design, `rt:presence:<designId>`, field = connection id. */
export class RedisPresence implements PresenceStore {
  constructor(private readonly redis: Redis, private readonly ttlMs: number) {}
  private key = (designId: string) => `rt:presence:${designId}`;
  async put(designId: string, v: Viewer, now: number) {
    await this.redis.multi().hset(this.key(designId), v.connId, JSON.stringify({ ...v, at: now })).pexpire(this.key(designId), this.ttlMs * 4).exec();
  }
  async remove(designId: string, connId: string) { await this.redis.hdel(this.key(designId), connId); }
  async list(designId: string, now: number) {
    const all = Object.values(await this.redis.hgetall(this.key(designId))).map(s => JSON.parse(s) as Entry);
    const { out, stale } = live(all, now, this.ttlMs);
    if (stale.length) await this.redis.hdel(this.key(designId), ...stale.map(s => s.connId));
    return out;
  }
}
