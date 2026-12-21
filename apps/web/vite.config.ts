/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The SPA calls the API on its own origin: Vite proxies /v1 to the gateway in development, nginx does in the image.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/v1': { target: process.env.GATEWAY_URL ?? 'http://localhost:4000', changeOrigin: false } },
  },
  // three.js lives only in the lazy Viewer3D chunk (~260 kB gzipped), loaded when the 3D tab opens (ADR-017).
  build: { sourcemap: true, target: 'es2022', chunkSizeWarningLimit: 1100 },
  test: { environment: 'jsdom', setupFiles: ['test/setup.ts'], css: false },
});
