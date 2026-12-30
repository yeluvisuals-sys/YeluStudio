import { describe, expect, it } from 'vitest';
import { alignDeltas, distributeDeltas, snapBox, snapPoint } from './snap';
import { corners, quadToQuad, type Pt } from './homography';

describe('magnetisch uitlijnen', () => {
  it('klikt vast op de dichtste lijn binnen de tolerantie', () => {
    expect(snapPoint([103, 50], { x: [100, 104], y: [80] }, 5)).toEqual({ dx: 1, dy: 0, x: 104, y: null });
    expect(snapPoint([103, 50], { x: [], y: [], grid: 25 }, 5)).toEqual({ dx: -3, dy: 0, x: 100, y: 50 });
  });
  it('een kader klikt ook met zijn midden en rechterrand', () => {
    expect(snapBox([[10, 0], [52, 20]], { x: [50], y: [10] }, 4)).toMatchObject({ dx: -2, dy: 0, x: 50, y: 10 });
  });
  it('lijnt uit en verdeelt', () => {
    const bs = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 15, y: 0, w: 20, h: 10 }, { x: 90, y: 0, w: 10, h: 10 }];
    expect(alignDeltas(bs, { x: 0, y: 0, w: 100, h: 50 }, 'right')).toEqual([[90, 0], [65, 0], [0, 0]]);
    expect(distributeDeltas(bs, 'h')).toEqual([[0, 0], [25, 0], [0, 0]]);
    expect(distributeDeltas([...bs.slice(0, 2), { x: 90, y: 0, w: 30, h: 10 }], 'gapsH')[1]).toEqual([25, 0]);
  });
});

describe('homografie', () => {
  it('legt een vierhoek op een andere, en stelt samen', () => {
    const a = corners({ x: 10, y: 20, w: 100, h: 50 });
    const b: Pt[] = [[0, 0], [200, 10], [180, 120], [5, 90]];
    const f = quadToQuad(a, b)!, g = quadToQuad(b, a)!;
    a.forEach((p, i) => f(p).forEach((v, k) => expect(v).toBeCloseTo(b[i][k], 6)));
    const p = g(f([40, 33]));
    expect(p[0]).toBeCloseTo(40, 6);
    expect(p[1]).toBeCloseTo(33, 6);
  });
});
