import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  build: { outDir: '../../out/renderer', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 2000 },
  test: { root: '.', include: ['src/**/*.test.ts'] },
});
