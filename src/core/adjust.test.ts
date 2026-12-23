import { describe, expect, it } from 'vitest';
import { adjustFn, buildLut, curveFn, defaultAdjustment, isIdentity, lutFromCube, parseCube, resetCurvePoint, type AdjustType, type Adjustment } from './adjust';
import { toHalf, fromHalf } from './half';

type C = [number, number, number];
const lum = (c: C) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('aanpassingen', () => {
  it('elke aanpassing met standaardwaarden verandert niets (behalve zwart-wit)', () => {
    for (const t of ['curves', 'levels', 'exposure', 'hsl', 'colorBalance', 'lut'] as AdjustType[]) {
      expect(isIdentity(defaultAdjustment(t), 'srgb'), t).toBe(true);
    }
    expect(isIdentity(defaultAdjustment('blackWhite'), 'srgb')).toBe(false);
  });

  it('een curvepunt terugzetten: tussenpunt weg, uiteinde naar zijn hoek', () => {
    const pts: [number, number][] = [[0.1, 0.2], [0.5, 0.8], [0.9, 0.7]];
    expect(resetCurvePoint(pts, 1)).toEqual([[0.1, 0.2], [0.9, 0.7]]);
    expect(resetCurvePoint(pts, 0)).toEqual([[0, 0], [0.5, 0.8], [0.9, 0.7]]);
    expect(resetCurvePoint(pts, 2)).toEqual([[0.1, 0.2], [0.5, 0.8], [1, 1]]);
    expect(pts).toEqual([[0.1, 0.2], [0.5, 0.8], [0.9, 0.7]]);
  });

  it('curve gaat door zijn punten en stijgt monotoon', () => {
    const f = curveFn([
      [0, 0],
      [0.25, 0.15],
      [0.75, 0.9],
      [1, 1],
    ]);
    expect(f(0.25)).toBeCloseTo(0.15, 5);
    expect(f(0.75)).toBeCloseTo(0.9, 5);
    let prev = -1;
    for (let x = 0; x <= 1; x += 0.01) {
      const y = f(x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = y;
    }
  });

  it('niveaus: zwartpunt omhoog maakt donkerder, witpunt omlaag lichter', () => {
    const a = defaultAdjustment('levels') as Extract<Adjustment, { type: 'levels' }>;
    a.levels.rgb.inBlack = 0.2;
    expect(adjustFn(a, 'srgb')([0.3, 0.3, 0.3])[0]).toBeLessThan(0.3);
    a.levels.rgb.inBlack = 0;
    a.levels.rgb.inWhite = 0.8;
    expect(adjustFn(a, 'srgb')([0.6, 0.6, 0.6])[0]).toBeGreaterThan(0.6);
  });

  it('belichting +1 verdubbelt het lineaire licht', () => {
    const f = adjustFn({ type: 'exposure', exposure: 1, offset: 0, gamma: 1 }, 'srgb');
    // sRGB 0.5 ≈ 0.214 lineair; dubbel ≈ 0.428 → sRGB ≈ 0.686
    expect(f([0.5, 0.5, 0.5])[0]).toBeCloseTo(0.686, 2);
  });

  it('HSL: verzadiging -100 maakt grijs, een band raakt alleen zijn eigen kleuren', () => {
    const a = defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
    a.master.sat = -100;
    const g = adjustFn(a, 'srgb')([0.8, 0.3, 0.2]);
    expect(Math.max(...g) - Math.min(...g)).toBeLessThan(1e-6);
    const b = defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
    b.lum[5] = -60; // blauw donkerder
    const f = adjustFn(b, 'srgb');
    expect(lum(f([0.1, 0.2, 0.9]))).toBeLessThan(lum([0.1, 0.2, 0.9]) - 0.02);
    const red: C = [0.9, 0.15, 0.1];
    expect(f(red).map((v, i) => Math.abs(v - red[i])).every((d) => d < 1e-6)).toBe(true);
    const grey: C = [0.5, 0.5, 0.5];
    expect(f(grey)).toEqual(grey);
  });

  it('kleurbalans: hooglichten naar blauw maakt lichte delen blauwer, met behoud van helderheid', () => {
    const a = defaultAdjustment('colorBalance') as Extract<Adjustment, { type: 'colorBalance' }>;
    a.highlights = [0, 0, 60];
    const f = adjustFn(a, 'srgb');
    const hi = f([0.85, 0.85, 0.85]);
    expect(hi[2]).toBeGreaterThan(hi[0] + 0.02);
    expect(lum(hi)).toBeCloseTo(0.85, 2);
    const lo = f([0.08, 0.08, 0.08]);
    expect(Math.abs(lo[2] - lo[0])).toBeLessThan(0.01);
  });

  it('zwart-wit: rood krijgt het gewicht van rood, grijs blijft gelijk', () => {
    const a = defaultAdjustment('blackWhite') as Extract<Adjustment, { type: 'blackWhite' }>;
    const f = adjustFn(a, 'srgb');
    expect(f([1, 0, 0])[0]).toBeCloseTo(0.4, 5);
    expect(f([0, 0, 1])[0]).toBeCloseTo(0.2, 5);
    expect(f([0.4, 0.4, 0.4])).toEqual([0.4, 0.4, 0.4]);
    a.weights[0] = 120;
    expect(adjustFn(a, 'srgb')([1, 0, 0])[0]).toBeGreaterThan(0.9);
  });

  it('.cube inlezen en toepassen; ongeldige bestanden geven een duidelijke fout', () => {
    // LUT van grootte 2 die rood en blauw verwisselt
    const rows: string[] = [];
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) rows.push(`${b} ${g} ${r}`);
    const text = `TITLE "wissel"\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`;
    expect(parseCube(text).size).toBe(2);
    const a = lutFromCube('x.cube', text, toHalf);
    expect(a.type === 'lut' && a.name).toBe('wissel');
    const o = adjustFn(a, 'srgb')([0.8, 0.3, 0.1]);
    expect(o[0]).toBeCloseTo(0.1, 2);
    expect(o[2]).toBeCloseTo(0.8, 2);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(/waarden/);
    expect(() => parseCube('LUT_1D_SIZE 16\n')).toThrow(/1D/);
  });

  it('de LUT voor de videokaart geeft dezelfde kleuren op de rasterpunten', () => {
    const a = defaultAdjustment('curves') as Extract<Adjustment, { type: 'curves' }>;
    a.curves.rgb = [
      [0, 0],
      [0.5, 0.7],
      [1, 1],
    ];
    const n = 9;
    const t = buildLut(a, 'srgb', n, toHalf);
    const f = adjustFn(a, 'srgb');
    const i = ((4 * n + 2) * n + 6) * 4; // r=6, g=2, b=4
    const want = f([6 / 8, 2 / 8, 4 / 8]);
    expect(fromHalf(t[i])).toBeCloseTo(want[0], 2);
    expect(fromHalf(t[i + 1])).toBeCloseTo(want[1], 2);
    expect(fromHalf(t[i + 2])).toBeCloseTo(want[2], 2);
  });
});

describe('tussenversie van de tabel tijdens schuiven', () => {
  it('ligt dicht bij de volledige tabel', () => {
    for (const t of ['colorBalance', 'hsl', 'blackWhite'] as AdjustType[]) {
      const a = defaultAdjustment(t) as any;
      if (t === 'colorBalance') a.midtones = [40, -20, 10];
      if (t === 'hsl') a.master = { hue: 20, sat: 30, lum: 0 };
      const full = buildLut(a, 'srgb', 49, toHalf);
      const draft = buildLut(a, 'srgb', 49, toHalf, true);
      expect(draft.length).toBe(full.length);
      let worst = 0;
      let sum = 0;
      for (let i = 0; i < full.length; i++) {
        const e = Math.abs(fromHalf(full[i]) - fromHalf(draft[i]));
        worst = Math.max(worst, e);
        sum += e;
      }
      // kort zichtbaar tijdens het schuiven; meteen daarna komt de volledige tabel
      expect(worst, t).toBeLessThan(0.12);
      expect(sum / full.length, t).toBeLessThan(0.004);
    }
  });
});
