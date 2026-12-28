import { describe, expect, it } from 'vitest';
import { CONTOURS, applyTable, contourTable, curveTable } from './contour';
import { gradientAt, gradientRamp } from './gradient';
import { signedDistance, tent } from './fxCompute';
import { previewStyle } from './stylePreview';
import { FX_DEFAULTS as D } from '../renderer/doc/layerStyles';
import type { LayerStyle } from './document';

const W = 128;
/** vierkant van 32 tot 96 */
const square = Float32Array.from({ length: W * W }, (_, i) => (i % W >= 32 && i % W < 96 && i / W >= 32 && i / W < 96 ? 1 : 0));
const draw = (style: LayerStyle, fill = 1) => {
  const px = previewStyle({ style, fill, w: W, h: W, shape: square, color: '#808080', scale: 1 });
  return (x: number, y: number) => [...px.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
};

describe('contouren', () => {
  it('eigen punten: vloeiend door de punten, met een hoek waar gevraagd', () => {
    const t = curveTable([[0, 0], [0.5, 1, true], [1, 0]]);
    expect(t[256]).toBeCloseTo(0.5, 5); // met een hoek is elk stuk recht
    const s = curveTable([[0, 0], [0.5, 1], [1, 0]]);
    expect(s[512]).toBeCloseTo(1, 5);
    expect(s[256]).toBeGreaterThan(0.6);
  });
  it('dubbele ring heeft twee toppen met een dal ertussen', () => {
    const t = contourTable('ringDouble')!;
    const top = (a: number, b: number) => Math.max(...t.slice(a, b));
    expect(top(200, 420)).toBeGreaterThan(0.85);
    expect(t[512]).toBeLessThan(0.1);
    expect(top(600, 850)).toBeGreaterThan(0.8);
  });
  it('elke ingebouwde contour blijft tussen 0 en 1', () => {
    for (const c of CONTOURS) for (const v of contourTable(c.id) ?? []) expect(v >= 0 && v <= 1).toBe(true);
  });
  it('gladde randen: een steile contour wordt gemiddeld, ook buiten 0..1', () => {
    const step = curveTable([[0, 0], [0.5, 0, true], [0.501, 1, true], [1, 1]]);
    const a = Float32Array.from([-0.5, 0.2, 0.45, 0.7, 1.5]), b = Float32Array.from(a);
    applyTable(a, step);
    applyTable(b, step, false, 5);
    expect([...a]).toEqual([0, 0, 0, 1, 1]);
    expect(b[2]).toBeGreaterThan(0);
    expect(b[2]).toBeLessThan(1);
    expect([b[0], b[4]]).toEqual([0, 1]);
  });
});

describe('verlopen', () => {
  const grey = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, 0, 0];
  it('het middelpunt verschuift de overgang', () => {
    const r = gradientRamp([{ pos: 0, hex: '#000000', alpha: 1, mid: 0.25 }, { pos: 1, hex: '#ffffff', alpha: 1 }], grey, false, 101);
    expect(r[25 * 4]).toBeCloseTo(0.5, 2);
  });
  it('losse kleur- en dekkingspunten', () => {
    const r = gradientRamp([{ pos: 0, hex: '#ffffff', alpha: 1, k: 'c' }, { pos: 0, hex: '#000000', alpha: 1, k: 'o' }, { pos: 0.5, hex: '#000000', alpha: 0, k: 'o' }], grey, false, 101);
    expect([r[0], r[3], r[50 * 4 + 3]]).toEqual([1, 1, 0]);
    expect(r[25 * 4 + 3]).toBeCloseTo(0.5, 2);
  });
  it('vloeiend gaat nog altijd door de punten en schiet niet door', () => {
    const s = [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 0.3, hex: '#ffffff', alpha: 1 }, { pos: 1, hex: '#404040', alpha: 1 }];
    expect(gradientAt(s, 0.3, 1).hex).toBe('#ffffff');
    expect(gradientAt(s, 1, 1).hex).toBe('#404040');
  });
});

describe('effecten', () => {
  it('vervagen reikt precies `size` ver en behoudt de hoeveelheid', () => {
    const a = new Float32Array(41 * 41);
    a[20 * 41 + 20] = 1;
    tent(a, 41, 41, 6);
    expect(a.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 4);
    expect(a[20 * 41 + 26]).toBeGreaterThan(0);
    expect(a[20 * 41 + 27]).toBe(0);
  });
  it('afstand tot een schuine zachte rand klopt tot op een fractie van een pixel', () => {
    const w = 60, c = Math.cos(0.4), s = Math.sin(0.4), d = (x: number, y: number) => 30 - (x * c + y * s);
    const A = new Float32Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      let v = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) if (d(x + (i - 3.5) / 8, y + (j - 3.5) / 8) > 0) v++;
      A[y * w + x] = v / 64;
    }
    const D2 = signedDistance(A, w, w);
    for (const [x, y] of [[15, 20], [20, 22], [30, 20], [28, 10], [22, 24]]) expect(Math.abs(D2[y * w + x] - d(x, y))).toBeLessThan(0.15);
  });
  it('slagschaduw valt van het licht weg en stopt na afstand + grootte', () => {
    const at = draw({ dropShadow: { ...D.dropShadow, angle: 90, distance: 10, size: 6, opacity: 1 } });
    expect(at(64, 104)[3]).toBeGreaterThan(100);
    expect(at(64, 113)[3]).toBe(0);
    expect(at(64, 28)[3]).toBe(0);
  });
  it('lijn: buiten, midden en binnen op de juiste plaats, zonder kier', () => {
    const line = (position: 'outside' | 'center' | 'inside') => draw({ stroke: { ...D.stroke, color: '#ff0000', size: 4, position } });
    const red = (p: number[]) => p[0] > 200 && p[1] < 40 && p[3] > 250;
    expect([28, 31, 32].map((x) => red(line('outside')(x, 64)))).toEqual([true, true, false]);
    expect([29, 30, 33, 34].map((x) => red(line('center')(x, 64)))).toEqual([false, true, true, false]);
    expect([31, 32, 35, 36].map((x) => red(line('inside')(x, 64)))).toEqual([false, true, true, false]);
  });
  it('reliëf: licht van boven maakt de bovenrand licht en de onderrand donker; omlaag draait dat om', () => {
    const b = { ...D.bevel, size: 10, depth: 200, angle: 90 };
    const up = draw({ bevel: b }), down = draw({ bevel: { ...b, down: true } });
    expect(up(64, 34)[0]).toBeGreaterThan(150);
    expect(up(64, 93)[0]).toBeLessThan(100);
    expect(up(64, 64)[0]).toBe(128);
    expect(down(64, 34)[0]).toBeLessThan(100);
  });
  it('glanscontour maakt van een egale helling strepen (chroom)', () => {
    const at = draw({ bevel: { ...D.bevel, size: 30, depth: 1000, angle: 90, altitude: 32, gloss: 'ringDouble', loBlend: 'normal', hiBlend: 'normal', highlight: 1, shadow: 1 } });
    let turns = 0, dir = 0;
    for (let y = 33; y < 95; y++) {
      const v = at(64, y)[0] - at(64, y - 1)[0];
      if (Math.abs(v) > 8 && Math.sign(v) !== dir) {
        turns++;
        dir = Math.sign(v);
      }
    }
    expect(turns).toBeGreaterThan(3);
  });
  it('structuur en een reliëf op de lijn', () => {
    const t = draw({ bevel: { ...D.bevel, size: 4, texture: { ...D.bevel.texture!, on: true, depth: 300 } } });
    expect(new Set(Array.from({ length: 20 }, (_, i) => t(54 + i, 64)[0])).size).toBeGreaterThan(3);
    const s = draw({ stroke: { ...D.stroke, color: '#808080', size: 10 }, bevel: { ...D.bevel, kind: 'stroke', size: 8, angle: 90, depth: 300 } });
    expect(s(64, 24)[0]).toBeGreaterThan(140);
    expect(s(64, 60)[0]).toBe(128);
  });
  it('vuldekking 0 laat alleen de effecten over', () => {
    const at = draw({ stroke: { ...D.stroke, color: '#ffffff', size: 4 } }, 0);
    expect(at(64, 64)[3]).toBe(0);
    expect(at(30, 64)[3]).toBe(255);
  });
});
