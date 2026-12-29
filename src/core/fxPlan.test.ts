import { describe, expect, it } from 'vitest';
import { FX_DEFAULTS as D } from '../renderer/doc/layerStyles';
import type { LayerStyle } from './document';
import { computeFx, type FxInput, type FxSink } from './fxCompute';
import { fxCollector, planFx } from './fxPlan';
import { fromHalf, toHalf } from './half';

type Tile = Parameters<FxSink['tile']>[1];
type Out = { name: string; tiles: Map<string, Tile> }[];
const W = 2560, H = 1536, T = 512;
/** een foto met een marge, een gat en een schuine zachte rand */
const input = (style: LayerStyle, shaped = false, cov = false): FxInput => {
  const alpha = new Uint16Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const hole = Math.hypot(x - 1900, y - 700) - 60, slant = (x - 30 - y * 0.05) / 1.1;
      alpha[y * W + x] = toHalf(Math.max(0, Math.min(1, Math.min(hole, slant, W - 40 - x, H - 25 - y, y - 20) + 0.5)));
    }
  const keys = Array.from({ length: 15 }, (_, i) => `${i % 5},${Math.floor(i / 5)}`);
  return { alpha, cov: cov ? Float32Array.from({ length: W * H }, (_, i) => (i % W > 1200 ? 1 : 0.5)) : null, R: { x: 0, y: 0, w: W, h: H }, lod: 0, doc: { width: W, height: H }, space: 'srgb', style, keys, shaped };
};
const whole = (o: FxInput): Out => {
  const out: Out = [];
  computeFx(o, { part: (w, n) => void out.push({ name: `${w} ${n}`, tiles: new Map() }), tile: (k, t) => void out.at(-1)!.tiles.set(k, t) });
  return out;
};
const split = (o: FxInput) => {
  const plan = planFx(o, 4), out: Out = [];
  const sink = fxCollector(plan, { part: (n, w, name) => void (out[n] = { name: `${w} ${name}`, tiles: new Map() }), tile: (n, k, t) => void out[n].tiles.set(k, t) });
  // in omgekeerde volgorde: de draden worden ook niet netjes na elkaar klaar
  for (let i = plan.jobs.length - 1; i >= 0; i--) computeFx(plan.jobs[i], sink(i));
  return { plan, out };
};
const at = (t: Tile | undefined, o: number, c: number) => (!t ? 0 : t instanceof Uint16Array ? fromHalf(t[o * 4 + c]) : t.solid[c]);
function worst(a: Out, b: Out) {
  expect(b.map((p) => p.name)).toEqual(a.map((p) => p.name));
  let d = 0;
  a.forEach((p, i) => {
    for (const k of new Set([...p.tiles.keys(), ...b[i].tiles.keys()])) {
      const s = p.tiles.get(k), t = b[i].tiles.get(k);
      for (let o = 0; o < T * T; o += 3) {
        const u = at(s, o, 3), v = at(t, o, 3);
        d = Math.max(d, Math.abs(u - v));
        if (u > 0.01) for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(at(s, o, c) - at(t, o, c)));
      }
    }
  });
  return d;
}
const on = <K extends keyof typeof D>(k: K, x: object = {}) => ({ [k]: { ...D[k], enabled: true, ...x } });
const CASES: [string, LayerStyle, boolean?, boolean?][] = [
  ['schaduw en schuine kant', { ...on('dropShadow', { distance: 12, size: 16 }), ...on('bevel', { size: 12 }) } as LayerStyle],
  ['gebeiteld met glans en verzachten', on('bevel', { size: 30, soften: 8, technique: 'chiselHard', gloss: 'ringDouble' }) as LayerStyle],
  ['kussen, gebeiteld zacht', on('bevel', { size: 24, kind: 'pillow', technique: 'chiselSoft' }) as LayerStyle],
  ['lijn met reliëf en gloed', { ...on('stroke', { size: 14, position: 'center' }), ...on('bevel', { kind: 'stroke', size: 9 }), ...on('innerGlow', { size: 20, source: 'center' }), ...on('outerGlow', { size: 25, technique: 'precise' }) } as LayerStyle],
  ['satijn, verloop en schaduw binnen, lagere vuldekking', { ...on('satin', { distance: 20, size: 25 }), ...on('gradientOverlay', { angle: 35 }), ...on('innerShadow', { distance: 9, size: 18, noise: 0.3 }) } as LayerStyle, true],
  ['masker met harde rand', { ...on('colorOverlay'), ...on('dropShadow', { distance: 30, size: 20, spread: 0.4 }) } as LayerStyle, false, true],
];

describe('laagstijl in stukken', () => {
  for (const [name, style, shaped, cov] of CASES)
    it(`${name}: zelfde beeld als in één keer`, () => {
      const o = input(style, shaped, cov);
      const { plan, out } = split(o);
      expect(plan.jobs.length).toBeGreaterThan(1);
      expect(worst(whole(o), out)).toBeLessThan(0.002);
    }, 60000);
  it('het egale midden wordt maar één keer berekend', () => {
    const o = input(CASES[0][1]);
    expect(planFx(o, 4).copies.reduce((n, c) => n + c.to.length, 0)).toBeGreaterThan(0);
  });
});
