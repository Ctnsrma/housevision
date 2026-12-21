import { defineConfig } from 'vitest/config';

// One flow, real processes: generous timeouts, and no parallel files (they would share the broker's queues).
export default defineConfig({
  test: { testTimeout: 240_000, hookTimeout: 120_000, fileParallelism: false },
});
