import { describe, expect, it } from 'vitest';
import { fitAnchors, polygonArea, simplifyClosed, traceMask } from './pathTrace';
import { flatten } from './path';
import { toHalf } from './half';

function disk(w: number, h: number, cx: number, cy: number, r: number, hole = 0) {
  const m = new Uint16Array(w * h);
  const one = toHalf(1);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= r && d >= hole) m[y * w + x] = one;
    }
  return m;
}

describe('selectie naar pad', () => {
  it('volgt een rechthoek exact', () => {
    const w = 20, h = 12;
    const m = new Uint16Array(w * h);
    for (let y = 2; y < 9; y++) for (let x = 3; x < 15; x++) m[y * w + x] = toHalf(1);
    const loops = traceMask(m, w, h)!;
    expect(loops.length).toBe(1);
    expect(Math.abs(polygonArea(loops[0]))).toBe(12 * 7);
    expect(loops[0].length).toBe(4);
    // vereenvoudigen houdt de hoeken op hun plaats
    const s = simplifyClosed(loops[0], 2);
    expect(s.length).toBe(4);
    expect(Math.abs(polygonArea(s))).toBe(12 * 7);
  });
  it('cirkel met gat geeft twee lussen en een vloeiend pad', () => {
    const m = disk(200, 200, 100, 100, 80, 30);
    const loops = traceMask(m, 200, 200)!;
    expect(loops.length).toBe(2);
    const areas = loops.map(polygonArea).sort((a, b) => Math.abs(b) - Math.abs(a));
    expect(Math.sign(areas[0])).not.toBe(Math.sign(areas[1])); // gat draait andersom
    const outer = loops.find((l) => Math.abs(polygonArea(l)) > 10000)!;
    const s = simplifyClosed(outer, 1);
    expect(s.length).toBeLessThan(80);
    const anchors = fitAnchors(s);
    const pts = flatten({ closed: true, anchors });
    for (const p of pts) expect(Math.abs(Math.hypot(p[0] - 100, p[1] - 100) - 80)).toBeLessThan(1.6);
    expect(Math.abs(Math.abs(polygonArea(pts)) - Math.PI * 6400) / (Math.PI * 6400)).toBeLessThan(0.01);
  });
  it('diagonaal rakende pixels blijven aparte vormen', () => {
    const w = 4, h = 4;
    const m = new Uint16Array(w * h);
    m[1 * w + 1] = toHalf(1);
    m[2 * w + 2] = toHalf(1);
    const loops = traceMask(m, w, h)!;
    expect(loops.length).toBe(2);
    expect(loops.every((l) => Math.abs(polygonArea(l)) === 1)).toBe(true);
  });
  it('scherpe hoeken blijven hoekpunten', () => {
    const a = fitAnchors([[0, 0], [100, 0], [100, 100], [0, 100]]);
    for (const x of a) expect(x.i).toEqual(x.p);
  });
});
