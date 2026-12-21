import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: '../../out/renderer', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 2000 },
  test: { root: '.', include: ['src/**/*.test.ts'] },
});
