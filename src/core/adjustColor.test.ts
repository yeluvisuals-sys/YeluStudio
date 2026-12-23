import { describe, expect, it } from 'vitest';
import { ADJUST_INFO, adjustFn, defaultAdjustment, isIdentity, levelsFn, ADJUST_MENU, FILL_TYPES, type Adjustment, type AdjustType } from './adjust';
import { autoLevels, labStats, selectiveWeights, type C3 } from './adjustColor';
import { boxSum, buildGuide } from './guide';
import { gradientRamp } from './gradient';
import { hexToRgb } from './color';

const make = <T extends AdjustType>(t: T, p: Partial<Extract<Adjustment, { type: T }>>) => ({ ...defaultAdjustment(t), ...p }) as Adjustment;
const run = (a: Adjustment, c: C3) => adjustFn(a, 'srgb')(c);
const img = (n: number, f: (i: number) => number[]) => Float32Array.from(Array.from({ length: n }, (_, i) => [...f(i), 1]).flat());

describe('aanpassingen van fase 10', () => {
  it('elke soort staat precies één keer in een menu', () => {
    expect([...ADJUST_MENU.filter((t) => t !== '-'), ...FILL_TYPES].sort()).toEqual(Object.keys(ADJUST_INFO).sort());
  });
  it('neutrale standaardwaarden veranderen niets', () => {
    for (const t of ['brightnessContrast', 'vibrance', 'channelMixer', 'selectiveColor', 'matchColor'] as AdjustType[]) expect(isIdentity(defaultAdjustment(t), 'srgb'), t).toBe(true);
  });
  it('helderheid en contrast laten zwart en wit staan', () => {
    const a = make('brightnessContrast', { brightness: 60, contrast: 40 });
    expect(run(a, [0, 0, 0])[0]).toBeCloseTo(0);
    expect(run(a, [1, 1, 1])[0]).toBeCloseTo(1);
    expect(run(make('brightnessContrast', { brightness: 50 }), [0.4, 0.4, 0.4])[0]).toBeGreaterThan(0.5);
    const c = make('brightnessContrast', { contrast: 50 });
    expect(run(c, [0.25, 0.25, 0.25])[0]).toBeLessThan(0.2);
    expect(run(c, [0.75, 0.75, 0.75])[0]).toBeGreaterThan(0.8);
  });
  it('levendigheid versterkt bleke kleuren meer dan felle, grijs blijft grijs', () => {
    const a = make('vibrance', { vibrance: 80 });
    const ratio = (c: C3) => { const o = run(a, c); return (Math.max(...o) - Math.min(...o)) / (Math.max(...c) - Math.min(...c)); };
    expect(ratio([0.45, 0.5, 0.55])).toBeGreaterThan(ratio([0.1, 0.4, 0.8]) + 0.2);
    expect(run(a, [0.3, 0.3, 0.3])).toEqual([0.3, 0.3, 0.3]);
    // huidtint wordt gespaard
    expect(ratio([0.6, 0.5, 0.42])).toBeLessThan(ratio([0.42, 0.5, 0.6]));
  });
  it('fotofilter warmt op en houdt de helderheid', () => {
    const o = run(make('photoFilter', { density: 50 }), [0.5, 0.5, 0.5]);
    expect(o[0]).toBeGreaterThan(o[2]);
    expect(0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2]).toBeCloseTo(0.5, 3);
  });
  it('kanaalmixer wisselt kanalen en maakt zwart-wit', () => {
    expect(run(make('channelMixer', { rows: [[0, 0, 100, 0], [0, 100, 0, 0], [100, 0, 0, 0]] }), [0.1, 0.2, 0.3]).map((v) => +v.toFixed(4))).toEqual([0.3, 0.2, 0.1]);
    const g = run(make('channelMixer', { mono: true }), [0.2, 0.4, 0.6]);
    expect(g[0]).toBeCloseTo(0.36);
    expect(g[0]).toBe(g[2]);
  });
  it('selectieve kleur raakt alleen het gekozen bereik', () => {
    const values = Array.from({ length: 9 }, () => [0, 0, 0, 0]);
    values[0] = [0, 0, -100, 0]; // geel uit rood
    const a = make('selectiveColor', { values, relative: false });
    expect(run(a, [0.8, 0.2, 0.2])[2]).toBeGreaterThan(0.5);
    expect(run(a, [0.2, 0.3, 0.8])).toEqual([0.2, 0.3, 0.8]);
    expect(selectiveWeights([0.5, 0.5, 0.5])[7]).toBe(1);
  });
  it('kleur afstemmen brengt het gemiddelde naar de bron', () => {
    const t = img(400, (i) => [0.3 + (i % 20) / 60, 0.3 + (i % 20) / 60, 0.4 + (i % 20) / 60]);
    const s = img(400, (i) => [0.6 + (i % 20) / 80, 0.45 + (i % 20) / 80, 0.3 + (i % 20) / 80]);
    const a = make('matchColor', { source: labStats(s, 'srgb'), target: labStats(t, 'srgb') });
    const f = adjustFn(a, 'srgb');
    const out = img(400, (i) => f([t[i * 4], t[i * 4 + 1], t[i * 4 + 2]]));
    labStats(out, 'srgb')!.mean.forEach((v, k) => expect(v).toBeCloseTo((a as any).source.mean[k], 1));
  });
  it('automatische niveaus: contrast voor alle kanalen, kleur haalt een zweem weg', () => {
    const p = img(2000, (i) => { const v = 0.2 + (0.5 * (i % 500)) / 499; return [v + 0.08, v, v - 0.05]; });
    const c = autoLevels(p, 'contrast').levels;
    expect(c.rgb.inBlack).toBeCloseTo(0.15, 1);
    expect(c.rgb.inWhite).toBeCloseTo(0.78, 1);
    const k = autoLevels(p, 'color').levels;
    const o = (['r', 'g', 'b'] as const).map((ch, i) => levelsFn(k[ch])([0.53, 0.45, 0.4][i]));
    expect(Math.max(...o) - Math.min(...o)).toBeLessThan(0.02);
    expect(autoLevels(new Float32Array(0), 'tone').levels.r.inWhite).toBe(1);
  });
});

describe('verloop en omgevingskaart', () => {
  it('verlooptabel loopt door alle punten, ook omgekeerd', () => {
    const st = [{ pos: 0, hex: '#ff0000', alpha: 1 }, { pos: 0.5, hex: '#00ff00', alpha: 1 }, { pos: 1, hex: '#0000ff', alpha: 0 }];
    const r = gradientRamp(st, hexToRgb, false, 101);
    expect([...r.slice(0, 4)]).toEqual([1, 0, 0, 1]);
    expect(r[50 * 4 + 1]).toBeCloseTo(1);
    expect(r[100 * 4 + 3]).toBe(0);
    expect(gradientRamp(st, hexToRgb, true, 101)[100 * 4]).toBe(1);
  });
  it('boxSum telt de omgeving op, ook aan de rand', () => {
    expect([...boxSum(new Float32Array(12).fill(1), 4, 3, 1)]).toEqual([4, 6, 6, 4, 6, 9, 9, 6, 4, 6, 6, 4]);
  });
  it('de basis volgt een harde rand en vlakt fijne structuur af', () => {
    const w = 80, h = 40;
    const d = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([0, 0, 0, 1].map((v, k) => (k < 3 ? (x < 40 ? 0.2 : 0.8) + ((x + y) % 2 ? 0.03 : -0.03) : v)), (y * w + x) * 4);
    const g = buildGuide({ w, h, data: d }, 'luma', 0.05, 0.012);
    const base = (x: number) => { const i = 20 * w + x; return g.ab[i * 2] * d[i * 4] + g.ab[i * 2 + 1]; };
    expect(base(38)).toBeLessThan(0.3);
    expect(base(41)).toBeGreaterThan(0.7);
    expect(Math.abs(base(10) - base(11))).toBeLessThan(0.02);
  });
  it('nevelkaart: grijze waas geeft veel nevel, een heldere kleur weinig', () => {
    const w = 60, h = 30;
    const d = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set(i % w < 30 ? [0.8, 0.82, 0.85, 1] : [0.6, 0.3, 0.02, 1], i * 4);
    const g = buildGuide({ w, h, data: d }, 'haze', 0.03, 0.0005);
    const haze = (x: number) => { const i = 15 * w + x; return g.ab[i * 2] * (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) + g.ab[i * 2 + 1]; };
    expect(haze(10)).toBeGreaterThan(0.9);
    expect(haze(50)).toBeLessThan(0.2);
    expect(g.air[2]).toBeCloseTo(0.85, 1);
  });
});
