import { describe, expect, it } from 'vitest';
import { analyzeCull, groupSimilar, hamming, proposal } from './cull';
import type { CullInfo } from '../../shared/api';

const inf = (hash: string, sharp: number, date: string | null = null, extra: Partial<CullInfo> = {}): CullInfo => ({ hash, sharp, date, mean: 0.4, hi: 0, lo: 0, ...extra });

describe('selectiehulp', () => {
  it('hamming telt verschillende bits', () => {
    expect(hamming('0000000000000000', '000000000000000f')).toBe(4);
    expect(hamming('ffffffffffffffff', '0000000000000000')).toBe(64);
  });
  it('reeks op gelijkenis en tijd', () => {
    const g = groupSimilar([
      { path: 'a', info: inf('7b7bfefaf0e0c0e8', 30, '2026-06-24T17:03:00') },
      { path: 'b', info: inf('73fafefaf0e0c0e8', 20, '2026-06-24T17:03:02') },
      { path: 'c', info: inf('a00000808c662134', 30, '2026-06-24T17:03:04') },
      { path: 'd', info: inf('a00000808c662134', 30, '2026-06-24T18:00:00') },
    ]);
    expect(g).toEqual([['a', 'b'], ['c'], ['d']]);
  });
  it('beste, minder scherp, onscherp en voorstel', () => {
    const r = analyzeCull([
      { path: 'a', info: inf('0000000000000000', 40) },
      { path: 'b', info: inf('0000000000000001', 20) },
      { path: 'c', info: inf('0000000000000003', 4) },
      { path: 'd', info: inf('ffff00000000ffff', 35, null, { hi: 0.2 }) },
    ]);
    expect(r.get('a')).toMatchObject({ best: true, size: 3, issues: [] });
    expect(r.get('b')!.issues).toEqual(['softer']);
    expect(r.get('c')!.issues).toEqual(['blur']);
    expect(r.get('d')!.issues).toEqual(['over']);
    expect(proposal(r)).toEqual({ pick: ['a'], reject: ['b', 'c', 'd'] });
  });
});
