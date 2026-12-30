// Een laagstijl op een klein voorbeeldvakje tekenen (voor de stijlenlijst en het venster Laagstijl), zonder videokaart.
import { TILE, parseKey, type LayerStyle } from './document';
import { composite, type BlendMode } from './blend';
import { computeFx, effectsOf, halfTable, scaleStyle, type FxSink, type FxWhere } from './fxCompute';
import { hexToRgb } from './color';
import { toHalf } from './half';
import { adjustFn, lum, type Adjustment } from './adjust';
import { gradientRamp, RAMP_N } from './gradient';

type V3 = [number, number, number];
export interface PreviewInput {
  style: LayerStyle;
  /** vuldekking 0..1 */
  fill?: number;
  /** breedte en hoogte in pixels, hoogstens 512 */
  w: number;
  h: number;
  /** de vorm, 0..1 per pixel */
  shape: Float32Array;
  /** eigen kleur per pixel (rechte RGBA, 8 bit) in plaats van één kleur */
  image?: Uint8ClampedArray;
  /** kleur van de laag zelf */
  color?: string;
  /** hoeveel keer kleiner de effecten getekend worden; ontbreekt = vanzelf passend */
  scale?: number;
}

/** Zo klein moet de stijl getekend worden om in een vakje van n pixels te passen. */
export function fitScale(s: LayerStyle, n: number): number {
  let reach = 0;
  for (const k of ['dropShadow', 'innerShadow'] as const) for (const e of effectsOf(s, k)) reach = Math.max(reach, e.distance + e.size * 0.6);
  for (const k of ['outerGlow', 'innerGlow', 'bevel'] as const) for (const e of effectsOf(s, k)) reach = Math.max(reach, e.size);
  for (const e of effectsOf(s, 'stroke')) reach = Math.max(reach, e.size * 1.6);
  for (const e of effectsOf(s, 'satin')) reach = Math.max(reach, e.distance + e.size * 0.5);
  return Math.min(1, (n * 0.2) / Math.max(1, reach));
}

/** Een afgerond vierkant met zachte randen, als deel `part` van het vakje. */
export function squareShape(w: number, h: number, part = 0.62, round = 0.18): Float32Array {
  const out = new Float32Array(w * h), n = Math.min(w, h) * part, r = n * round;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = Math.abs(x + 0.5 - w / 2) - n / 2 + r, dy = Math.abs(y + 0.5 - h / 2) - n / 2 + r;
      const d = Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - r;
      out[y * w + x] = Math.min(1, Math.max(0, 0.5 - d));
    }
  return out;
}

/** Geeft rechte RGBA, 8 bit. */
export function previewStyle(o: PreviewInput): Uint8ClampedArray<ArrayBuffer> {
  const { w, h, shape } = o, fill = o.fill ?? 1;
  let lod = 0;
  while (TILE >> (lod + 1) >= Math.max(w, h) && lod < 4) lod++;
  const ts = TILE >> lod, k = 1 / 2 ** lod;
  if (Math.max(w, h) > ts) throw new Error('voorbeeld te groot');
  const alpha = new Uint16Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = toHalf(shape[i]);
  const parts: { where: FxWhere; blend: BlendMode; opacity: number; t: { solid: [number, number, number, number] } | Uint16Array | null }[] = [];
  const sink: FxSink = {
    part: (where, _name, blend, opacity) => void parts.push({ where, blend, opacity, t: null }),
    tile: (key, t) => {
      const [x, y] = parseKey(key);
      if (!x && !y) parts[parts.length - 1].t = t;
    },
  };
  computeFx({ alpha, cov: null, R: { x: 0, y: 0, w, h }, lod, doc: { width: w / k, height: h / k }, space: 'srgb', style: scaleStyle(o.style, (o.scale ?? fitScale(o.style, Math.min(w, h))) / k), keys: ['0,0'], shaped: true }, sink);
  const H = halfTable(), base = hexToRgb(o.color ?? '#8c8f96') as V3;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let c: V3 = [0, 0, 0], a = 0;
      const put = (blend: BlendMode, s: V3, sa: number) => {
        if (sa <= 0) return;
        const r = composite(blend, c, a, s, sa);
        c = r.c;
        a = r.a;
      };
      const draw = (where: FxWhere) => {
        for (const p of parts) {
          if (p.where !== where || !p.t) continue;
          if (p.t instanceof Uint16Array) {
            const i = (y * ts + x) * 4;
            put(p.blend, [H[p.t[i]], H[p.t[i + 1]], H[p.t[i + 2]]], H[p.t[i + 3]] * p.opacity);
          } else put(p.blend, p.t.solid.slice(0, 3) as V3, p.t.solid[3] * p.opacity);
        }
      };
      draw('below');
      const j = (y * w + x) * 4;
      put('normal', o.image ? [o.image[j] / 255, o.image[j + 1] / 255, o.image[j + 2] / 255] : base, (o.image ? o.image[j + 3] / 255 : shape[y * w + x]) * fill);
      draw('inner');
      draw('above');
      const i = (y * w + x) * 4;
      out[i] = c[0] * 255; out[i + 1] = c[1] * 255; out[i + 2] = c[2] * 255; out[i + 3] = a * 255;
    }
  return out;
}

/** Een stijl met lagen (chroom): de laagstijl, de aanpassingen erop, en de stijl van de groep, op zwart. */
export function previewLook(o: { style: LayerStyle; rims?: LayerStyle[]; group: LayerStyle; clips: { adjust: Adjustment; opacity?: number }[]; w: number; h: number; shape: Float32Array; scale: number }): Uint8ClampedArray<ArrayBuffer> {
  const { w, h, shape, scale } = o;
  let px = previewStyle({ style: o.style, w, h, shape, scale });
  for (const style of o.rims ?? []) px = previewStyle({ style, w, h, shape, scale, image: px });
  for (const c of o.clips) {
    const f = adjustOnce(c.adjust), k = c.opacity ?? 1;
    for (let i = 0; i < px.length; i += 4) {
      if (!px[i + 3]) continue;
      const v = f([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]);
      for (let j = 0; j < 3; j++) px[i + j] += (v[j] * 255 - px[i + j]) * k;
    }
  }
  const out = previewStyle({ style: o.group, w, h, shape, scale, image: px });
  for (let i = 0; i < out.length; i += 4) {
    for (let j = 0; j < 3; j++) out[i + j] = (out[i + j] * out[i + 3]) / 255;
    out[i + 3] = 255;
  }
  return out;
}

function adjustOnce(a: Adjustment): (c: V3) => V3 {
  if (a.type !== 'gradientMap') return adjustFn(a, 'srgb');
  const ramp = gradientRamp(a.stops, (hex) => hexToRgb(hex) as V3, a.reverse);
  return (c) => {
    const i = Math.round(Math.min(1, Math.max(0, lum(c[0], c[1], c[2]))) * (RAMP_N - 1)) * 4;
    return [ramp[i], ramp[i + 1], ramp[i + 2]];
  };
}
