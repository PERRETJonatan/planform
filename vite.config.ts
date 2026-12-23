import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single-file build: the whole app (JS, CSS, the import worker) is inlined into
// dist/index.html so it works from any static host *and* opened via file://.
export default defineConfig({
  base: './',
  plugins: [preact(), viteSingleFile()],
  worker: { format: 'iife' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 100_000_000 },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
} as any);
