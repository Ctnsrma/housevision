import { defineConfig } from 'vitest/config';

// The generator tests take well under a second alone; tools/test-all.sh runs every suite at once, where 5 s is too tight.
export default defineConfig({ test: { testTimeout: 20_000 } });
