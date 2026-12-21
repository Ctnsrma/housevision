/** Engine thread: one job at a time. The main thread owns the broker; this thread only computes. */
import { parentPort } from 'node:worker_threads';
import { generate, type GenerationRequest } from '@housevision/design-engine';

export interface RunMessage { request: GenerationRequest; stop: SharedArrayBuffer }
export type ThreadMessage =
  | { type: 'progress'; generation: number; generations: number; feasible: number }
  | { type: 'result'; result: ReturnType<typeof generate> }
  | { type: 'error'; message: string };

parentPort!.on('message', (m: RunMessage) => {
  const stop = new Int32Array(m.stop);
  const post = (msg: ThreadMessage) => parentPort!.postMessage(msg);
  try {
    const result = generate(m.request, {
      onProgress: p => post({ type: 'progress', ...p }),
      shouldCancel: () => Atomics.load(stop, 0) === 1, // set by the main thread on cancel or timeout
    });
    post({ type: 'result', result });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? (e.stack ?? e.message) : String(e) });
  }
});
