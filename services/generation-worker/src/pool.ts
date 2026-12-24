import { Worker } from 'node:worker_threads';
import type { GenerationRequest, GenerationResult } from '@housevision/design-engine';
import type { CostModel } from '@housevision/estimation';
import type { RunMessage, ThreadMessage } from './runner.js';

export interface Progress { generation: number; generations: number; feasible: number }
export interface RunOptions {
  /** Abort asks the engine to stop; it returns the designs found so far. */
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  /** FR-EST-28: price candidates to score budget; plain data, so it crosses to the thread. */
  cost?: CostModel;
}

/** The thread ignored a stop request and was terminated, or died. */
export class ThreadError extends Error {
  constructor(message: string, readonly killed: boolean) { super(message); this.name = 'ThreadError'; }
}

interface Slot { worker: Worker; busy: boolean }
interface Task { request: GenerationRequest; opts: RunOptions; resolve: (r: GenerationResult) => void; reject: (e: Error) => void }

/**
 * Fixed pool of engine threads (CPU-bound work must not block the broker connection or health checks, HLD 2).
 * A crashed or killed thread is replaced; extra tasks wait in order.
 */
export class ThreadPool {
  private readonly slots: Slot[] = [];
  private readonly waiting: Task[] = [];
  private closed = false;

  constructor(readonly size: number, private readonly graceMs = 5000) {
    for (let i = 0; i < size; i++) this.slots.push({ worker: this.spawn(), busy: false });
  }

  private spawn() {
    // The engine is TypeScript source with extensionless imports; the .mjs entry registers tsx in the thread.
    return new Worker(new URL('./runner-entry.mjs', import.meta.url), { execArgv: [] });
  }

  get alive() { return !this.closed && this.slots.length === this.size; }
  get busy() { return this.slots.filter(s => s.busy).length; }

  run(request: GenerationRequest, opts: RunOptions = {}): Promise<GenerationResult> {
    if (this.closed) return Promise.reject(new Error('thread pool is closed'));
    return new Promise((resolve, reject) => { this.waiting.push({ request, opts, resolve, reject }); this.next(); });
  }

  private next() {
    const slot = this.slots.find(s => !s.busy);
    const task = slot && this.waiting.shift();
    if (slot && task) this.execute(slot, task);
  }

  private execute(slot: Slot, task: Task) {
    slot.busy = true;
    const stop = new SharedArrayBuffer(4);
    const flag = new Int32Array(stop);
    let killTimer: NodeJS.Timeout | undefined;
    let settled = false;
    const w = slot.worker;

    const finish = (replace: boolean, fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      task.opts.signal?.removeEventListener('abort', onAbort);
      w.off('message', onMessage); w.off('error', onError); w.off('exit', onExit);
      if (replace) { void w.terminate(); if (!this.closed) slot.worker = this.spawn(); }
      slot.busy = false;
      fn();
      this.next();
    };
    const onMessage = (m: ThreadMessage) => {
      if (m.type === 'progress') task.opts.onProgress?.({ generation: m.generation, generations: m.generations, feasible: m.feasible });
      else if (m.type === 'result') finish(false, () => task.resolve(m.result));
      else finish(false, () => task.reject(new Error(m.message)));
    };
    const onError = (e: Error) => finish(true, () => task.reject(new ThreadError(`generator thread crashed: ${e.message}`, false)));
    const onExit = (code: number) => finish(true, () => task.reject(new ThreadError(`generator thread exited (${code})`, false)));
    const onAbort = () => {
      Atomics.store(flag, 0, 1);
      killTimer = setTimeout(() => finish(true, () => task.reject(new ThreadError('generator thread did not stop and was terminated', true))), this.graceMs);
    };

    w.on('message', onMessage); w.on('error', onError); w.on('exit', onExit);
    if (task.opts.signal?.aborted) onAbort(); else task.opts.signal?.addEventListener('abort', onAbort, { once: true });
    w.postMessage({ request: task.request, stop, ...(task.opts.cost ? { cost: task.opts.cost } : {}) } satisfies RunMessage);
  }

  async close() {
    this.closed = true;
    for (const t of this.waiting.splice(0)) t.reject(new Error('thread pool is closed'));
    await Promise.all(this.slots.map(s => s.worker.terminate()));
  }
}
