// Wat het hoofdproces inlaadt, moet ook in het installatiepakket zitten.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('elke map die main en preload gebruiken, wordt mee ingepakt', () => {
  const files: string[] = JSON.parse(fs.readFileSync('package.json', 'utf8')).build.files;
  const seen = new Set<string>(), missing: string[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const dir = path.relative('src', path.dirname(file));
    if (!files.includes(`out/${dir}/**`)) missing.push(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from '(\.[^']+)'/gm)) {
      const to = path.join(path.dirname(file), m[1]) + '.ts';
      if (fs.existsSync(to)) walk(to);
    }
  };
  for (const d of ['src/main', 'src/preload']) for (const f of fs.readdirSync(d)) if (f.endsWith('.ts') && !f.endsWith('.test.ts')) walk(path.join(d, f));
  expect(seen.size).toBeGreaterThan(5);
  expect(missing).toEqual([]);
});
