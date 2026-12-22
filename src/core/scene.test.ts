import { describe, expect, it } from 'vitest';
import { castShadow, contactLine, growShadow } from './shadows';
import { matchCurves, measureLook } from './harmonize';
import { lightMap, litColor, makeScene } from './relight';

const W = 120, H = 90;
/** grijze vloer met een blok (30..60 × 20..60) en een schaduw rechts van de voet */
function floor(shadow: boolean) {
  const rgb = new Float32Array(W * H * 3), m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let v = 0.6 + 0.1 * (y / H) + 0.01 * Math.sin(x * 3 + y * 7);
    if (shadow && x >= 55 && x < 90 && y >= 52 && y < 62) v *= 0.45;
    if (x >= 30 && x < 60 && y >= 20 && y < 60) (m[i] = 1), (v = 0.2);
    rgb.fill(v, i * 3, i * 3 + 3);
  }
  return { rgb, m };
}
const count = (a: Uint8Array) => a.reduce((n, v) => n + v, 0);

describe('schaduw terugvinden', () => {
  it('neemt de schaduw mee, en niet de vloer', () => {
    const { rgb, m } = floor(true), r = growShadow(rgb, m, W, H)!;
    expect(r[56 * W + 80]).toBe(1);
    expect(r[75 * W + 100]).toBe(0);
    expect(r[56 * W + 10]).toBe(0);
    expect(count(r)).toBeLessThan(count(m) * 2.6);
  });
  it('zegt eerlijk dat er geen schaduw is', () => {
    const { rgb, m } = floor(false);
    expect(growShadow(rgb, m, W, H)).toBeNull();
  });
});

describe('schaduw maken', () => {
  // wagen met twee wielen op verschillende hoogte
  const a = new Float32Array(W * H);
  for (let y = 20; y < 50; y++) for (let x = 20; x < 100; x++) a[y * W + x] = 1;
  for (let y = 50; y < 64; y++) for (let x = 28; x < 40; x++) a[y * W + x] = 1;
  for (let y = 50; y < 58; y++) for (let x = 80; x < 92; x++) a[y * W + x] = 1;
  it('vindt de lijn van wiel tot wiel', () => {
    const c = contactLine(a, W, H)!;
    expect(c.a + c.b * 39).toBeCloseTo(63, 0);
    expect(c.a + c.b * 91).toBeCloseTo(57, 0);
  });
  it('is donker onder het voorwerp en valt de gekozen kant op', () => {
    const r = castShadow(a, W, H, { angle: 90, length: 0.6, soft: 1, opacity: 0.6 })!;
    expect(r[56 * W + 60]).toBeGreaterThan(0.4);
    expect(r[70 * W + 60]).toBeGreaterThan(0.1);
    const up = castShadow(a, W, H, { angle: 270, length: 0.6, soft: 1, opacity: 0.6 })!;
    expect(up[74 * W + 60]).toBeLessThan(0.02);
    expect(castShadow(new Float32Array(W * H), W, H, { angle: 0, length: 1, soft: 1, opacity: 1 })).toBeNull();
  });
});

describe('gelijktrekken', () => {
  const make = (r: number, g: number, b: number, lo: number, hi: number) => {
    const p = new Float32Array(3000), on = new Float32Array(1000).fill(1);
    for (let i = 0; i < 1000; i++) { const v = lo + ((hi - lo) * i) / 999; p[i * 3] = v * r; p[i * 3 + 1] = v * g; p[i * 3 + 2] = v * b; }
    return measureLook(p, on)!;
  };
  it('warm voorwerp in koele foto wordt koeler; gelijk blijft gelijk', () => {
    const warm = make(1, 0.85, 0.7, 0.05, 0.9), cool = make(0.8, 0.9, 1, 0.05, 0.9);
    const [r, , b] = matchCurves(warm, cool, 1, 0);
    expect(r[3][1]).toBeLessThan(0.5);
    expect(b[3][1]).toBeGreaterThan(0.5);
    for (const c of matchCurves(warm, warm, 1, 1)) for (const [x, y] of c) expect(y).toBeCloseTo(x, 2);
  });
  it('tilt zwart op naar een mistige foto en blijft stijgen', () => {
    const c = matchCurves(make(1, 1, 1, 0.02, 0.95), make(1, 1, 1, 0.3, 0.8), 1, 1)[1];
    expect(c[1][1]).toBeGreaterThan(0.14);
    for (let i = 1; i < c.length; i++) expect(c[i][1]).toBeGreaterThanOrEqual(c[i - 1][1]);
  });
});

describe('lampen', () => {
  // een bol die naar de kijker toe komt
  const d = new Float32Array(100 * 100);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) d[y * 100 + x] = 0.2 + 0.6 * Math.sqrt(Math.max(0, 1 - ((x - 50) ** 2 + (y - 50) ** 2) / 1600));
  const s = makeScene(d, 100, 100);
  it('de kant van de lamp krijgt meer licht', () => {
    const m = lightMap(s, [{ x: 0.05, y: 0.5, z: 0.4, power: 2, reach: 0.6, color: '#ffffff' }], 0.5), at = (x: number) => m[(50 * 100 + x) * 3];
    expect(at(30)).toBeGreaterThan(at(70) * 1.3);
    expect(lightMap(s, [], 0.5)[0]).toBe(0.5);
  });
  it('kleurt en brandt niet uit', () => {
    const m = lightMap(s, [{ x: 0.5, y: 0.5, z: 0.5, power: 5, reach: 1, color: '#ff8000' }], 1), i = (50 * 100 + 50) * 3;
    expect(m[i]).toBeGreaterThan(m[i + 2]);
    expect(Math.max(...litColor(0.9, 0.9, 0.9, 6, 6, 6))).toBeLessThanOrEqual(1);
    const [r] = litColor(0.4, 0.4, 0.4, 1, 1, 1);
    expect(r).toBeCloseTo(0.4, 3);
  });
});
