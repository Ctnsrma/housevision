/** Cancelled runs heard on the broadcast queue: stops a running job, and skips one not started yet (FR-GEN-04). */
export class Cancellations {
  private readonly until = new Map<string, number>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly ttlMs: number, private readonly now: () => number = Date.now) {}

  cancel(id: string) {
    this.sweep();
    this.until.set(id, this.now() + this.ttlMs);
    for (const fn of this.listeners.get(id) ?? []) fn();
  }

  has(id: string) {
    const t = this.until.get(id);
    return t !== undefined && t > this.now();
  }

  /** Returns an unsubscribe function. */
  onCancel(id: string, fn: () => void): () => void {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(fn);
    return () => { set!.delete(fn); if (!set!.size) this.listeners.delete(id); };
  }

  private sweep() {
    const now = this.now();
    for (const [id, t] of this.until) if (t <= now) this.until.delete(id);
  }
}
