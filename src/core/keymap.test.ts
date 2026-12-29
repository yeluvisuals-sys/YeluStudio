import { expect, test } from 'vitest';
import * as keymap from './keymap';

test('elke toetscombinatie hoort bij hoogstens één opdracht', () => {
  const seen = new Map<string, string>();
  const twice: string[] = [];
  for (const list of Object.values(keymap))
    if (Array.isArray(list))
      for (const c of list as { id?: string; keys?: string[] }[])
        for (const k of c.keys ?? []) {
          if (seen.has(k) && seen.get(k) !== c.id) twice.push(`${k}: ${seen.get(k)} en ${c.id}`);
          seen.set(k, c.id ?? '');
        }
  expect(seen.size).toBeGreaterThan(50);
  expect(twice).toEqual([]);
});
