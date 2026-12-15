import { build } from 'esbuild';
import fs from 'node:fs';
await build({ entryPoints: ['tests/gpu/entry.ts'], bundle: true, outfile: 'out/gputest/test.js', format: 'iife', target: 'chrome140', logLevel: 'warning' });
fs.writeFileSync('out/gputest/index.html', '<!doctype html><meta charset="utf-8"><body><script src="test.js"></script></body>');
