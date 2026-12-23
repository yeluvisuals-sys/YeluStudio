import { describe, expect, it } from 'vitest';
import { curveFn, defaultAdjustment, levelsFn, type Channel } from './adjust';
import { curveX, pickCurves, pickLevels, putPoint } from './tonePick';
import { solveNeutral } from './neutral';

const L = () => (defaultAdjustment('levels') as any).levels;
const C = () => (defaultAdjustment('curves') as any).curves;
const c: [number, number, number] = [0.42, 0.5, 0.61];
const ch = ['r', 'g', 'b'] as Channel[];
const viaL = (l: any) => ch.map((k, i) => levelsFn(l[k])(levelsFn(l.rgb)(c[i])));
const viaC = (l: any) => ch.map((k, i) => curveFn(l[k])(curveFn(l.rgb)(c[i])));

describe('pipetten', () => {
  it('niveaus: zwart, wit en neutraal', () => {
    viaL(pickLevels(L(), 'black', c)).forEach((v) => expect(v).toBeCloseTo(0, 5));
    viaL(pickLevels(L(), 'white', c)).forEach((v) => expect(v).toBeCloseTo(1, 5));
    const g = viaL(pickLevels(L(), 'gray', c));
    expect(g[0]).toBeCloseTo(g[1], 5);
    expect(g[2]).toBeCloseTo(g[1], 5);
  });
  it('curven: zwart, wit en neutraal', () => {
    viaC(pickCurves(C(), 'black', c)).forEach((v) => expect(v).toBeCloseTo(0, 5));
    viaC(pickCurves(C(), 'white', c)).forEach((v) => expect(v).toBeCloseTo(1, 5));
    const g = viaC(pickCurves(C(), 'gray', c));
    expect(g[0]).toBeCloseTo(g[1], 5);
    expect(g[2]).toBeCloseTo(g[1], 5);
  });
  it('punt zetten vervangt buren en houdt de uiteinden', () => {
    expect(putPoint([[0, 0], [0.5, 0.5], [1, 1]], 0.51, 0.7)).toEqual([[0, 0], [0.51, 0.7], [1, 1]]);
    expect(putPoint([[0, 0], [1, 1]], 0.995, 0.8)).toEqual([[0, 0], [1, 0.8]]);
    expect(curveX(C(), 'g', c)).toBeCloseTo(0.5, 5);
  });
});

describe('witbalans uit een neutraal vlak', () => {
  it('vindt temperatuur en tint terug', async () => {
    // eenvoudige camera: warmer licht en meer groen verschuiven rood/blauw en groen
    const T0 = 3400, tint0 = 22;
    let n = 0;
    const look = async (t: number, tint: number) => {
      n++;
      const m = (1e6 / T0 - 1e6 / t) / 100, k = (tint0 - tint) / 100;
      return [0.3 * Math.exp(0.5 * m - 0.1 * m * m), 0.3 * Math.exp(0.25 * k + 0.05 * m), 0.3 * Math.exp(-0.6 * m)] as [number, number, number];
    };
    const r = await solveNeutral(look, 5500, 0);
    expect(Math.abs(r.temperature - T0)).toBeLessThan(40);
    expect(Math.abs(r.tint - tint0)).toBeLessThan(2);
    expect(n).toBeLessThanOrEqual(10);
  });
});
