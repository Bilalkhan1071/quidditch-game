import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  // Three.js alone is larger than Vite's default warning limit.
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
