import { describe, expect, it } from 'vitest';
import { NO_DYN, applySymmetry, builtinTipPixels, BUILTIN_TIPS, dabsAt, rng, shrinkGray, trimGray, type Dab } from './brushDabs';
import { BUILTIN_BRUSHES, makeTip, presetsFromAbr, tipOutline } from './brushPresets';
import { readAbr } from 'ag-psd/dist-es/abr';

const dab = (o: Partial<Dab> = {}): Dab => ({ x: 30, y: 40, r: 5, angle: 0.3, round: 1, flow: 1, fx: false, fy: false, ...o });
/** waar een punt van de penseelpunt op het blad terechtkomt */
const place = (d: Dab, u: number, v: number) => {
  const x = (d.fx ? -u : u) * d.r, y = (d.fy ? -v : v) * d.r;
  return [d.x + x * Math.cos(d.angle) - y * Math.sin(d.angle), d.y + x * Math.sin(d.angle) + y * Math.cos(d.angle)];
};

describe('stempels', () => {
  it('zonder variatie precies één stempel op de plek', () => {
    const out: Dab[] = [];
    dabsAt(10, 20, 1, 60, 0.5, NO_DYN, rng(1), out);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ x: 10, y: 20, r: 30, round: 1, flow: 0.5, fx: false });
    expect(Math.abs(out[0].angle)).toBe(0);
  });
  it('variatie blijft binnen de grenzen en is herhaalbaar', () => {
    const run = () => {
      const out: Dab[] = [], r = rng(9);
      for (let i = 0; i < 200; i++) dabsAt(0, 0, 0, 100, 1, { ...NO_DYN, sizeJitter: 1, minSize: 0.3, scatter: 2, count: 3, countJitter: 0.5, flowJitter: 0.5 }, r, out);
      return out;
    };
    const a = run();
    expect(a).toEqual(run());
    expect(a.length).toBeGreaterThan(300);
    for (const d of a) {
      expect(d.r).toBeGreaterThanOrEqual(15);
      expect(d.r).toBeLessThanOrEqual(50);
      expect(Math.abs(d.y)).toBeLessThanOrEqual(200);
      expect(Math.abs(d.x)).toBeLessThan(1e-9); // zonder "langs de streek" alleen dwars
      expect(d.flow).toBeGreaterThanOrEqual(0.5);
    }
  });
  it('symmetrie spiegelt plaats en punt', () => {
    const s = { n: 6, cx: 100, cy: 100 };
    const d = dab();
    const v = applySymmetry([d], { ...s, type: 'vertical' });
    expect(v).toHaveLength(2);
    for (const [u, w] of [[1, 0], [0, 1], [0.5, -0.7]]) {
      const [x, y] = place(d, u, w), [mx, my] = place(v[1], u, w);
      expect(mx).toBeCloseTo(200 - x);
      expect(my).toBeCloseTo(y);
    }
    const h = applySymmetry([dab({ fx: true })], { ...s, type: 'horizontal' });
    const [x, y] = place(h[0], 0.4, 0.9), [mx, my] = place(h[1], 0.4, 0.9);
    expect(mx).toBeCloseTo(x);
    expect(my).toBeCloseTo(200 - y);
    expect(applySymmetry([d], { ...s, type: 'both' })).toHaveLength(4);
    expect(applySymmetry([d], { ...s, type: 'radial' })).toHaveLength(6);
    expect(applySymmetry([d], { ...s, type: 'mandala' })).toHaveLength(12);
  });
});

describe('penseelpunten', () => {
  it('ingebouwde punten en penselen kloppen', () => {
    for (const t of BUILTIN_TIPS) {
      const px = builtinTipPixels(t.id)!;
      expect(px.length).toBe(t.w * t.h);
      const sum = px.reduce((a, b) => a + b, 0) / px.length;
      expect(sum).toBeGreaterThan(3);
      expect(tipOutline(t).length).toBeGreaterThan(8);
    }
    expect(BUILTIN_BRUSHES.every((b) => b.tip === null || b.tip.w > 0)).toBe(true);
  });
  it('knipt lege randen weg en verkleint', () => {
    const px = new Uint8Array(100);
    px[33] = 200;
    px[45] = 100;
    const t = trimGray(px, 10, 10)!;
    expect([t.w, t.h]).toEqual([3, 2]);
    expect(trimGray(new Uint8Array(100), 10, 10)).toBeNull();
    expect(shrinkGray(new Uint8Array(400).fill(80), 20, 20, 5)).toMatchObject({ w: 5, h: 5 });
    expect(makeTip('x', 'x', px, 10, 10)!.tip).toMatchObject({ w: 3, h: 2 });
  });
});

describe('.abr', () => {
  // versie 1: een berekende ronde punt en een geschetste punt van 4 × 2
  const abr = () => {
    const b: number[] = [];
    const u16 = (v: number) => b.push((v >> 8) & 255, v & 255);
    const u32 = (v: number) => { u16(v >>> 16); u16(v & 65535); };
    u16(1); u16(2);
    u16(1); u32(14); u32(0); u16(25); u16(40); u16(50); u16(30); u16(80);
    u16(2); u32(4 + 2 + 1 + 8 + 16 + 2 + 1 + 8); u32(0); u16(50); b.push(1); u32(0); u32(0);
    u32(0); u32(0); u32(2); u32(4); u16(8); b.push(0, 255, 255, 0, 255, 255, 255, 0, 255);
    return new Uint8Array(b);
  };
  it('leest een oud bestand', () => {
    let n = 0;
    const r = presetsFromAbr(readAbr(abr()), 'Oud', () => 'id' + n++);
    expect(r.presets).toHaveLength(2);
    expect(r.presets[0]).toMatchObject({ size: 40, hardness: 0.8, spacing: 0.25, tip: null, dyn: { angle: 30, roundness: 0.5 }, group: 'Oud' });
    expect(r.presets[1]).toMatchObject({ size: 4, spacing: 0.5, tip: { w: 4, h: 2 } });
    expect([...r.tips[0].px]).toEqual([255, 255, 0, 255, 255, 255, 0, 255]);
    expect(() => readAbr(new Uint8Array([0, 99, 0, 0]))).toThrow();
  });
});
