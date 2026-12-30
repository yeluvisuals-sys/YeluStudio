import { describe, expect, it } from 'vitest';
import { cellsToMask, focusCells, focusMap, growSimilar, rangeMask, rangeWeight } from './rangeMask';
import { fromHalf, toHalf } from './half';

const img = (W: number, H: number, f: (x: number, y: number) => [number, number, number]) => {
  const o = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o.set([...f(x, y).map(toHalf), toHalf(1)], (y * W + x) * 4);
  return o;
};

describe('kleurbereik', () => {
  it('kleurgroepen, tonen en huid', async () => {
    expect(rangeWeight('reds', 0.8, 0.1, 0.1, 40)).toBeGreaterThan(0.95);
    expect(rangeWeight('greens', 0.8, 0.1, 0.1, 40)).toBe(0);
    expect(rangeWeight('blues', 0.5, 0.5, 0.5, 40)).toBe(0);
    expect(rangeWeight('highlights', 0.95, 0.95, 0.95, 40)).toBeGreaterThan(0.95);
    expect(rangeWeight('shadows', 0.95, 0.95, 0.95, 40)).toBe(0);
    expect(rangeWeight('midtones', 0.5, 0.5, 0.5, 40)).toBeGreaterThan(0.95);
    expect(rangeWeight('skin', 0.87, 0.67, 0.55, 40)).toBeGreaterThan(0.9);
    expect(rangeWeight('skin', 0.3, 0.5, 0.9, 40)).toBe(0);
    const m = await rangeMask(img(4, 1, (x) => (x < 2 ? [0.8, 0.1, 0.1] : [0.1, 0.1, 0.8])), 'reds', 40, undefined, () => false);
    expect([...m!].map((v) => Math.round(fromHalf(v)))).toEqual([1, 1, 0, 0]);
  });
});

describe('uitbreiden met gelijke kleuren', () => {
  // twee grijze vlakken met een rode streep ertussen
  const W = 30, H = 10, src = img(W, H, (x) => (x > 13 && x < 17 ? [0.9, 0.1, 0.1] : [0.5 + (x % 3) * 0.01, 0.5, 0.5]));
  const sel = new Uint16Array(W * H);
  sel[5 * W + 3] = toHalf(1);
  const n = (m: Uint16Array) => m.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  it('aansluitend stopt aan de streep, overal niet', () => {
    expect(n(growSimilar(src, sel, W, H, 20, false))).toBe(14 * H);
    expect(n(growSimilar(src, sel, W, H, 20, true))).toBe(27 * H);
  });
});

describe('scherpe delen', () => {
  it('vindt het deel met fijn detail', () => {
    const W = 600, H = 400;
    const noise = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 0.2;
    const inside = (x: number, y: number) => x > 200 && x < 420 && y > 100 && y < 300;
    const m = focusMap(img(W, H, (x, y) => { const v = 0.5 + (inside(x, y) ? noise(x, y) : 0.2 * Math.sin(x / 40)); return [v, v, v]; }), W, H);
    const mask = cellsToMask(m, focusCells(m, m.auto, true), W, H);
    let hit = 0, wrong = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (fromHalf(mask[y * W + x]) > 0.5) inside(x, y) ? hit++ : wrong++;
    expect(hit / (219 * 199)).toBeGreaterThan(0.95);
    expect(wrong / (W * H)).toBeLessThan(0.04);
  });
});
