import { describe, expect, it } from 'vitest';
import { adjustFn, defaultAdjustment, type Adjustment } from '../../core/adjust';
import type { LayerStyle, ShapeInfo, TextInfo } from '../../core/document';
import { builtinPattern } from '../../core/pattern';
import * as map from './psdMap';

const ctx = (): map.MapCtx => ({ space: 'srgb', ppi: 300, notes: new Set() });
/** zoals de beeldmotor kleuren teruggeeft: {rgb, alpha} in plaats van {mode, c, alpha} */
const plain = (v: any): any => {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v;
  if ('mode' in v && 'c' in v) return { rgb: v.c.slice(0, 3), alpha: v.alpha };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
};

describe('PSD-vertaling', () => {
  const list: Adjustment[] = [
    { ...defaultAdjustment('exposure'), exposure: 0.7 } as Adjustment,
    { ...defaultAdjustment('brightnessContrast'), brightness: 20, contrast: -15 } as Adjustment,
    { ...defaultAdjustment('vibrance'), vibrance: 40 } as Adjustment,
    { ...defaultAdjustment('colorBalance'), midtones: [10, -20, 30] } as Adjustment,
    { ...defaultAdjustment('blackWhite'), tint: true, tintHue: 200, tintSat: 40 } as Adjustment,
    { ...defaultAdjustment('photoFilter'), density: 60 } as Adjustment,
    { ...defaultAdjustment('channelMixer'), rows: [[80, 10, 10, 5], [0, 100, 0, 0], [0, 20, 80, 0]] } as Adjustment,
    { type: 'invert' },
    { ...defaultAdjustment('posterize'), levels: 5 } as Adjustment,
    { ...defaultAdjustment('threshold'), level: 0.4 } as Adjustment,
    { type: 'curves', curves: { rgb: [[0, 0], [0.5, 0.7], [1, 1]], r: [[0, 0.1], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 0.9]] } },
  ];
  for (const a of list)
    it(`${a.type} komt gelijk terug`, () => {
      const back = map.adjustIn(JSON.parse(JSON.stringify(plain(map.adjustOut(a, ctx())))), ctx())!;
      expect(back.type).toBe(a.type);
      const f = adjustFn(a, 'srgb'), g = adjustFn(back, 'srgb');
      for (const c of [[0.2, 0.5, 0.8], [0.9, 0.3, 0.1], [0.5, 0.5, 0.5]] as [number, number, number][]) f(c).forEach((v, i) => expect(g(c)[i]).toBeCloseTo(v, 2));
    });

  it('kleurtoon per band, en oranje als kleurtabel', () => {
    const a = defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
    a.master = { hue: 10, sat: 20, lum: -5 };
    a.sat = [30, 0, 0, 0, 0, 0, 0, 0];
    const back = map.adjustIn(map.adjustOut(a, ctx()), ctx()) as typeof a;
    expect(back.master).toEqual(a.master);
    expect(back.sat[0]).toBe(30);
    expect(back.sat[5]).toBe(0);
    const c = ctx(), t = { ...a, sat: [0, 50, 0, 0, 0, 0, 0, 0] };
    const lut = map.adjustOut(t, c);
    expect(lut.ColorLookup.lut.length).toBe(33 ** 3 * 3);
    expect(c.notes.size).toBe(1);
    const f = adjustFn(t, 'srgb')([0.5, 0.25, 0.75]), g = adjustFn(map.adjustIn(lut, ctx())!, 'srgb')([0.5, 0.25, 0.75]);
    f.forEach((v, i) => expect(g[i]).toBeCloseTo(v, 2));
  });

  it('wat een PSD niet kent, is null', () => {
    for (const t of ['clarity', 'dehaze', 'shadowsHighlights', 'grain'] as const) expect(map.adjustOut(defaultAdjustment(t), ctx())).toBeNull();
  });

  it('vullagen', () => {
    const p = builtinPattern('dots');
    const g: Adjustment = { type: 'fillGradient', stops: [{ pos: 0, hex: '#ff0000', alpha: 1 }, { pos: 0.4, hex: '#00ff00', alpha: 0.5 }, { pos: 1, hex: '#0000ff', alpha: 1 }], shape: 'radial', angle: 30, scale: 80, x: 40, y: 70, reverse: true, dither: true };
    const back = map.fillIn(plain(map.fillOut(g, ctx(), () => 'x')), ctx(), () => p) as typeof g;
    expect(back.stops).toEqual(g.stops);
    expect(back.x).toBeCloseTo(40);
    expect(back.y).toBeCloseTo(70);
    expect({ ...back, x: 0, y: 0, stops: 0 }).toEqual({ ...g, x: 0, y: 0, stops: 0 });
  });

  it('laagstijl met dubbele lijn, verloop en contour', () => {
    const s: LayerStyle = {
      dropShadow: { enabled: true, color: '#112233', opacity: 0.6, blend: 'multiply', angle: 120, distance: 8, size: 12, spread: 0.2, contour: 'linear' },
      stroke: { enabled: true, color: '#ff8800', opacity: 1, blend: 'normal', size: 4, position: 'outside' },
      gradientOverlay: { enabled: true, from: '#000000', to: '#ffffff', stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }], opacity: 0.5, blend: 'screen', angle: 45, reverse: false, shape: 'linear', scale: 100 },
      more: { stroke: [{ enabled: true, color: '#0088ff', opacity: 0.5, blend: 'normal', size: 9, position: 'inside' }] },
    };
    expect(map.styleIn(plain(map.styleOut(s, ctx(), () => 'x')), ctx(), () => null)).toEqual(s);
  });

  it('tekst met twee stijlen, een vak en draaiing', () => {
    const t: TextInfo = { content: 'Hallo\nwéreld', x: 100, y: 200, font: 'Arial', size: 50, bold: false, italic: false, color: '#ffffff', align: 'center', leading: 1.2, tracking: 2, runs: [{ n: 6 }, { n: 6, s: { bold: true, color: '#ff0000', size: 80 } }], box: 400, vertical: false };
    const v = plain(map.textOut(t, { base: 40, height: 180, matrix: [1, 0, 0, 1, 0, 0] }, ctx()));
    expect(v.text).toBe('Hallo\rwéreld');
    expect(v.runs.map((r: any) => r.len)).toEqual([6, 7]);
    const b = map.textIn(v, ctx(), (n) => n)!;
    expect(b.matrix).toBeNull();
    expect(b.info).toMatchObject({ content: t.content, font: 'Arial', size: 50, align: 'center', leading: 1.2, tracking: 2, box: 400, x: 100, y: 200 });
    expect(b.info.runs![1]).toMatchObject({ n: 6, s: { bold: true, color: '#ff0000', size: 80 } });
    const r = map.textIn(plain(map.textOut({ ...t, box: undefined }, { base: 40, height: 1, matrix: [0, 2, -2, 0, 500, 0] }, ctx())), ctx(), (n) => n)!;
    expect(r.info.size).toBe(100);
    r.matrix!.slice(0, 4).forEach((x, i) => expect(x).toBeCloseTo([0, 1, -1, 0][i]));
    expect(r.origin).toEqual([500 - 2 * 240, 200]);
  });

  it('vormen: levende rechthoek en eigen pad', () => {
    const s: ShapeInfo = { kind: 'rect', a: [10, 20], b: [110, 70], fill: '#00ff00', stroke: '#000000', strokeWidth: 3, radius: 8, sides: 5, star: false, starDepth: 0.5, custom: '', arrow: false, strokePos: 'inside', dash: [3, 2] };
    const q = map.shapeInMeta(plain(map.shapeOutMeta(s, [], 'nonzero', true, ctx())), ctx())!;
    expect({ ...q.style, ...q.live }).toEqual(s);
  });

  it('lettertypenamen', () => {
    const known = ['Open Sans', 'Montserrat', 'Arial'];
    expect(map.matchFamily('OpenSans', null, known)).toBe('Open Sans');
    expect(map.matchFamily('', 'ArialMT', known)).toBe('Arial');
    expect(map.matchFamily('Onbekend', 'Onbekend-Bold', known)).toBe('Onbekend');
  });

  it('overvloeien op helderheid en vergrendeling', () => {
    const b = map.blendIfIn(map.blendIfOut({ gray: { self: [0, 0, 1, 1], under: [0.2, 0.4, 1, 1] } }))!;
    expect(b.gray!.under![1]).toBeCloseTo(0.4, 2);
    expect(map.locksIn(map.locksOut({ alpha: true, all: true }))).toEqual({ alpha: true, all: true });
  });
});
