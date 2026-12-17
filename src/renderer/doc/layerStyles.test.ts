import { describe, expect, it } from 'vitest';
import { blurAlpha, distance2 } from './layerStyles';

describe('laagstijlen: rekenwerk', () => {
  it('vervagen behoudt de totale hoeveelheid en spreidt uit', () => {
    const w = 41, h = 41;
    const a = new Float32Array(w * h);
    a[20 * w + 20] = 1;
    blurAlpha(a, w, h, 3);
    const sum = a.reduce((s, v) => s + v, 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(a[20 * w + 20]).toBeLessThan(0.05);
    expect(a[20 * w + 23]).toBeGreaterThan(0.005);
    // symmetrisch
    expect(a[20 * w + 17]).toBeCloseTo(a[20 * w + 23], 5);
  });

  it('afstand tot het dichtstbijzijnde punt binnen de vorm', () => {
    const w = 20, h = 10;
    const d = distance2(w, h, (i) => i % w < 5);
    expect(d[3]).toBe(0);
    expect(d[2 * w + 8]).toBe(16); // 4 px rechts van x=4
    expect(Math.sqrt(d[9 * w + 19])).toBeCloseTo(15, 5);
  });
});
