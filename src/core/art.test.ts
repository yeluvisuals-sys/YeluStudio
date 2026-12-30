import { describe, expect, it } from 'vitest';
import { ART_LOOKS, ART_PALETTES, artRamp, defaultArt, lookNumber, MAX_ART_COLORS, paletteFrom, surprise, withLook } from './art';
import { hexToRgb } from './color';

describe('kleurverlopen', () => {
  it('elke kleur van het palet komt exact in de tabel terug', () => {
    for (const p of ART_PALETTES) {
      expect(p.colors.length).toBeLessThanOrEqual(MAX_ART_COLORS);
      const n = (p.colors.length - 1) * 100 + 1, r = artRamp(p.colors, 'srgb', n);
      p.colors.forEach((c, i) => hexToRgb(c).forEach((v, k) => expect(r[i * 400 + k]).toBeCloseTo(v, 2)));
      expect(r.every((v) => v >= 0 && v <= 1)).toBe(true);
    }
  });
  it('de tabel loopt zonder sprongen, ook met één of twee kleuren', () => {
    for (const c of [['#ff0000'], ['#0000ff', '#ffff00'], ...ART_PALETTES.map((p) => p.colors)]) {
      const r = artRamp(c, 'srgb', 1024);
      for (let i = 4; i < r.length; i++) expect(Math.abs(r[i] - r[i - 4])).toBeLessThan(0.03);
    }
  });
  it('de nummers van de stijlen liggen vast (ze staan in de shader en in bewaarde projecten)', () => {
    expect(ART_LOOKS.map((l) => l.id)).toEqual(['silk', 'wave', 'melt', 'glow', 'lines', 'soft', 'swirl', 'mesh', 'glass']);
    expect(lookNumber('mesh')).toBe(7);
  });
  it('een andere stijl of Verras me laat de ruis zoals gekozen', () => {
    const a = { ...defaultArt(), noise: false, grain: 63 };
    expect(withLook(a, 'glow')).toMatchObject({ look: 'glow', noise: false, grain: 63, colors: a.colors });
    for (const v of [0, 0.3, 0.7, 0.9999]) {
      const s = surprise(a, () => v);
      expect(s).toMatchObject({ noise: false, grain: 63 });
      expect(s.look).not.toBe(a.look);
      expect(s.colors).not.toEqual(a.colors);
      expect(s.warp).toBeGreaterThanOrEqual(0);
    }
  });
  it('kleuren uit een beeld: van donker naar licht, en leeg geeft niets', () => {
    const px = new Float32Array(4 * 300);
    for (let i = 0; i < 300; i++) px.set(i < 100 ? [0.05, 0.05, 0.2, 1] : i < 200 ? [0.9, 0.2, 0.1, 1] : [1, 0.95, 0.8, 1], i * 4);
    const c = paletteFrom(px, 3)!.map(hexToRgb);
    expect(c[0][2]).toBeGreaterThan(c[0][0]);
    expect(c[1][0]).toBeCloseTo(0.9, 1);
    expect(c[2][1]).toBeCloseTo(0.95, 1);
    expect(paletteFrom(new Float32Array(400))).toBeNull();
    expect(paletteFrom(new Float32Array(400).fill(1))).toHaveLength(2);
    expect(new Set(paletteFrom(px)).size).toBe(paletteFrom(px)!.length);
  });
});
