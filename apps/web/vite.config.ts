import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The SPA calls the API on its own origin: Vite proxies /v1 to the gateway in development, nginx does in the image.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/v1': { target: process.env.GATEWAY_URL ?? 'http://localhost:4000', changeOrigin: false },
      '/realtime': { target: process.env.REALTIME_URL ?? 'ws://localhost:4009', ws: true },
    },
  },
  // three.js lives only in the lazy Viewer3D chunk (~260 kB gzipped), loaded when the 3D tab opens (ADR-017).
  build: { sourcemap: true, target: 'es2022', chunkSizeWarningLimit: 1100 },
  // Interaction tests type and click through jsdom; under a loaded machine (tools/test-all.sh runs everything at once) 5 s is too tight.
  test: { environment: 'jsdom', setupFiles: ['test/setup.ts'], css: false, testTimeout: 20_000 },
});
