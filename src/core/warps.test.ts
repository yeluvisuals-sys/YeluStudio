import { describe, expect, it } from 'vitest';
import { WARP_STYLES, planesMap, presetMesh, straighten, type WarpPlane } from './warps';
import type { Pt } from './homography';

const bern = (t: number) => [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
const ev = (m: Pt[], s: number, t: number): Pt => {
  const a = bern(s), b = bern(t);
  const o: Pt = [0, 0];
  m.forEach((p, k) => { const w = a[k % 4] * b[k >> 2]; o[0] += p[0] * w; o[1] += p[1] * w; });
  return o;
};

describe('vaste vervormingen', () => {
  it('doen niets bij buiging 0', () => {
    for (const [style] of WARP_STYLES) {
      const m = presetMesh({ style, bend: 0, h: 0, v: 0, vertical: false }, 400, 100);
      for (const [s, t] of [[0, 0], [0.3, 0.7], [1, 1]]) {
        const p = ev(m, s, t);
        expect(p[0]).toBeCloseTo(s, 6);
        expect(p[1]).toBeCloseTo(t, 6);
      }
    }
  });
  it('boog: links en rechts even hoog, midden hoger, straal klopt', () => {
    const m = presetMesh({ style: 'arc', bend: 0.5, h: 0, v: 0, vertical: false }, 400, 100);
    const l = ev(m, 0, 0.5), c = ev(m, 0.5, 0.5), r = ev(m, 1, 0.5);
    expect(l[1]).toBeCloseTo(r[1], 6);
    expect(c[1]).toBeLessThan(l[1]);
    // 90° boog met lengte 400: straal 254,6; de koorde is 360
    expect((r[0] - l[0]) * 400).toBeCloseTo(360.1, 0);
    // tussenpunt ligt op de cirkel
    const R = 400 / (Math.PI / 2), q = ev(m, 0.2, 0.5);
    expect(Math.hypot(q[0] * 400 - 200, q[1] * 100 - 50 - R)).toBeCloseTo(R, -0.5);
  });
  it('bolling houdt de zijkanten vast en duwt boven en onder uit', () => {
    const m = presetMesh({ style: 'bulge', bend: 0.5, h: 0, v: 0, vertical: false }, 200, 200);
    expect(ev(m, 0, 0)[1]).toBeCloseTo(0, 6);
    expect(ev(m, 0.5, 0)[1]).toBeCloseTo(-0.25, 2);
    expect(ev(m, 0.5, 1)[1]).toBeCloseTo(1.25, 2);
    const v = presetMesh({ style: 'bulge', bend: 0.5, h: 0, v: 0, vertical: true }, 200, 200);
    expect(ev(v, 0, 0.5)[0]).toBeCloseTo(-0.25, 2);
  });
});

describe('vervormen in perspectief', () => {
  const L: WarpPlane = { p: [[100, 120], [300, 100], [300, 400], [100, 350]], q: [[100, 100], [300, 100], [300, 400], [100, 400]] };
  const R: WarpPlane = { p: [[300, 100], [500, 130], [500, 380], [300, 400]], q: [[300, 100], [480, 60], [480, 430], [300, 400]] };
  const f = planesMap([L, R])!;
  it('zet de hoeken op hun plaats', () => {
    for (const P of [L, R]) P.p.forEach((p, k) => f(p).forEach((v, c) => expect(v).toBeCloseTo(P.q[k][c], 4)));
  });
  it('laat de vlakken naadloos aansluiten, ook buiten de vlakken', () => {
    for (let y = 20; y < 480; y += 20) {
      const a = f([299.999, y]), b = f([300.001, y]);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.05);
    }
    for (let x = 110; x < 490; x += 20) {
      // over de bovenrand heen
      const top = x < 300 ? 120 - ((x - 100) / 200) * 20 : 100 + ((x - 300) / 200) * 30;
      const a = f([x, top - 0.001]), b = f([x, top + 0.001]);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.05);
    }
  });
  it('doet niets als er niets verschoven is', () => {
    const g = planesMap([{ p: L.p, q: L.p }, { p: R.p, q: R.p }])!;
    for (const x of [[0, 0], [200, 250], [300, 300], [700, 600]] as Pt[]) g(x).forEach((v, c) => expect(v).toBeCloseTo(x[c], 3));
  });
  it('zet bijna verticale randen recht', () => {
    const o = straighten([[100, 0], [300, 4], [310, 200], [92, 200]], [[0, 1], [1, 2], [2, 3], [3, 0]], 'v');
    expect(o[0][0]).toBe(96);
    expect(o[3][0]).toBe(96);
    expect(o[1]).toEqual([305, 4]);
  });
});
