import { describe, expect, it } from 'vitest';
import { grayFn, inkRev, inkTable, inkToRgb, labFn, modelCurvesFn, rgbToInk, setInkLoader, setInkTable, type InkTable } from './inks';

/** een eenvoudige denkbeeldige pers: geen zwart, inkt = 1 - kleur */
function press(n: number, m: number): InkTable {
  const d: number[] = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) d.push(1 - r / (n - 1), 1 - g / (n - 1), 1 - b / (n - 1), 0);
  for (let k = 0; k < m; k++) for (let y = 0; y < m; y++) for (let g = 0; g < m; g++) for (let c = 0; c < m; c++) for (const v of [c, g, y]) d.push((1 - v / (m - 1)) * (1 - k / (m - 1)));
  return { n, m, data: Float32Array.from(d) };
}
const id = (x: number) => x;

describe('inkten', () => {
  it('rekent heen en terug', () => {
    const t = press(5, 5);
    const k = rgbToInk(t, [0.3, 0.6, 0.9]);
    [0.7, 0.4, 0.1, 0].forEach((v, i) => expect(k[i]).toBeCloseTo(v, 5));
    inkToRgb(t, k).forEach((v, i) => expect(v).toBeCloseTo([0.3, 0.6, 0.9][i], 5));
  });
  it('vraagt een tabel één keer en telt op als ze er is', () => {
    const calls: string[] = [];
    setInkLoader((s, p) => calls.push(s + p));
    const f = modelCurvesFn('cmyk', { all: id, c: id, m: id, y: id, k: id }, 'srgb', 'x');
    expect(f([0.2, 0.3, 0.4])).toEqual([0.2, 0.3, 0.4]);
    inkTable('srgb', 'x');
    expect(calls).toEqual(['srgbx']);
    const r = inkRev();
    setInkTable('srgb', 'x', press(5, 5));
    expect(inkRev()).toBe(r + 1);
    const g = modelCurvesFn('cmyk', { all: id, c: (x) => x * 0.5, m: id, y: id, k: id }, 'srgb', 'x')([0.2, 0.3, 0.4]);
    expect(g[0]).toBeCloseTo(0.6, 4);
    expect(g[1]).toBeCloseTo(0.3, 5);
  });
  it('Lab klopt met bekende waarden en komt terug', () => {
    const { to, from } = labFn('srgb');
    const red = to([1, 0, 0]);
    expect(red[0]).toBeCloseTo(54.29, 0);
    expect(red[1]).toBeCloseTo(80.8, 0);
    expect(red[2]).toBeCloseTo(69.9, 0);
    from(red).forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i], 4));
    const g = to([0.5, 0.5, 0.5]);
    expect(Math.abs(g[1]) + Math.abs(g[2])).toBeLessThan(0.01);
  });
  it('grijs is neutraal en laat grijs met rust', () => {
    const f = grayFn('adobergb');
    expect(f([0.4, 0.4, 0.4])[0]).toBeCloseTo(0.4, 3);
    const v = f([0.9, 0.2, 0.1]);
    expect(v[0]).toBe(v[2]);
  });
});
