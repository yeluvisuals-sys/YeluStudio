import { describe, it, expect } from 'vitest';
import { rasterize, rectPoly, ellipsePoly, type CoverageTile } from './selection';
import { TILE } from './document';

const total = (tiles: CoverageTile[], w: number, h: number) => {
  let s = 0;
  for (const t of tiles) {
    const [tx, ty] = t.key.split(',').map(Number);
    const tw = Math.min(TILE, w - tx * TILE), th = Math.min(TILE, h - ty * TILE);
    if ('full' in t) s += tw * th;
    else for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) s += t.data[y * TILE + x];
  }
  return s;
};
const at = (tiles: CoverageTile[], x: number, y: number) => {
  const k = `${Math.floor(x / TILE)},${Math.floor(y / TILE)}`;
  const t = tiles.find((q) => q.key === k);
  if (!t) return 0;
  return 'full' in t ? 1 : t.data[(y % TILE) * TILE + (x % TILE)];
};

describe('selecties rasteren', () => {
  it('rechthoek op hele pixels is exact', () => {
    const r = rasterize([rectPoly(10, 20, 110, 70)], 600, 300);
    expect(total(r, 600, 300)).toBeCloseTo(100 * 50, 3);
    expect(at(r, 10, 20)).toBe(1);
    expect(at(r, 109, 69)).toBe(1);
    expect(at(r, 110, 69)).toBe(0);
    expect(at(r, 9, 20)).toBe(0);
  });
  it('halve pixels geven halve dekking', () => {
    const r = rasterize([rectPoly(10.5, 20, 20.5, 30)], 100, 100);
    expect(at(r, 10, 25)).toBeCloseTo(0.5, 5);
    expect(at(r, 20, 25)).toBeCloseTo(0.5, 5);
    expect(total(r, 100, 100)).toBeCloseTo(100, 3);
  });
  it('volle tegels worden herkend, ook aan de documentrand', () => {
    const r = rasterize([rectPoly(-5, -5, 700, 700)], 600, 600);
    expect(r.length).toBe(4);
    expect(r.every((t) => 'full' in t)).toBe(true);
  });
  it('ellips heeft de juiste oppervlakte', () => {
    const r = rasterize([ellipsePoly(100, 100, 900, 500)], 1000, 600);
    expect(total(r, 1000, 600) / (Math.PI * 400 * 200)).toBeCloseTo(1, 3);
  });
  it('gat door tegengestelde richting (nonzero)', () => {
    const outer = rectPoly(0, 0, 100, 100);
    const inner = rectPoly(25, 25, 75, 75).reverse();
    const r = rasterize([outer, inner], 100, 100);
    expect(total(r, 100, 100)).toBeCloseTo(10000 - 2500, 3);
    expect(at(r, 50, 50)).toBe(0);
  });
  it('zonder anti-aliasing alleen 0 of 1', () => {
    const r = rasterize([ellipsePoly(3, 3, 60, 40)], 100, 100, false);
    for (const t of r) if (!('full' in t)) for (const v of t.data) expect(v === 0 || v === 1).toBe(true);
  });
  it('33 MP rechthoek snel genoeg', () => {
    const t0 = performance.now();
    rasterize([ellipsePoly(100, 100, 6900, 4500)], 7008, 4672);
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});
