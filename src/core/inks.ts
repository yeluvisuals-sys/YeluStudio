// Werken in inkten (CMYK) of in Lab, terwijl de pixels zelf RGB in 16-bit kommagetallen blijven.
// De omrekening RGB → inkt → RGB komt als tabel uit de beeldmotor (via het ICC-profiel van de
// drukker); Lab is gewone wiskunde. Curven per inkt worden als verschil toegepast: een rechte
// lijn verandert dus niets, ook niet bij kleuren die de drukker niet kan maken.
import { adapt, apply, D50, decode, encode, inv, mul, rgbToXyz, SPACES } from './color';
import type { SpaceId } from '../shared/api';

export type ColorMode = 'rgb' | 'gray' | 'cmyk' | 'lab';
export type InkModel = 'cmyk' | 'lab';
type RGB = [number, number, number];
type Ink = [number, number, number, number];

export interface InkTable {
  /** rasterpunten per as: RGB → CMYK */
  n: number;
  /** rasterpunten per as: CMYK → RGB */
  m: number;
  /** n³ × 4 (r het snelst), daarna m⁴ × 3 (cyaan het snelst) */
  data: Float32Array;
}

export const DEFAULT_INK_NAME = 'Gestreken papier (FOGRA39)';
const tables = new Map<string, InkTable>();
const asked = new Set<string>();
let rev = 0;
let loader: ((space: SpaceId, profile: string) => void) | null = null;

const keyOf = (space: SpaceId, profile: string) => `${space}|${profile}`;
/** Telt op als er een tabel bij komt: kleurtabellen die erop steunen, worden dan opnieuw gemaakt. */
export const inkRev = () => rev;
export function setInkLoader(f: typeof loader) {
  loader = f;
}
export function setInkTable(space: SpaceId, profile: string, t: InkTable) {
  tables.set(keyOf(space, profile), t);
  rev++;
}
/** De tabel, of null als ze nog geladen wordt. */
export function inkTable(space: SpaceId, profile = ''): InkTable | null {
  const k = keyOf(space, profile), t = tables.get(k);
  if (!t && !asked.has(k) && loader) {
    asked.add(k);
    loader(space, profile);
  }
  return t ?? null;
}
/** Nog eens proberen na een fout (bv. een profiel dat verplaatst was). */
export const forgetInkTable = (space: SpaceId, profile: string) => asked.delete(keyOf(space, profile));

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Tussenliggende waarde uit een tabel met `dims` assen (de eerste as het snelst). */
function lookup(data: Float32Array, base: number, size: number, dims: number, out: number, at: number[], res: number[]) {
  const i0: number[] = [], f: number[] = [];
  for (let d = 0; d < dims; d++) {
    const p = clamp01(at[d]) * (size - 1), i = Math.min(size - 2, Math.floor(p));
    i0.push(i);
    f.push(p - i);
  }
  for (let o = 0; o < out; o++) res[o] = 0;
  for (let c = 0; c < 1 << dims; c++) {
    let w = 1, idx = 0, stride = 1;
    for (let d = 0; d < dims; d++) {
      const hi = (c >> d) & 1;
      w *= hi ? f[d] : 1 - f[d];
      idx += (i0[d] + hi) * stride;
      stride *= size;
    }
    if (w === 0) continue;
    const q = base + idx * out;
    for (let o = 0; o < out; o++) res[o] += data[q + o] * w;
  }
}

export function rgbToInk(t: InkTable, c: RGB): Ink {
  const r: number[] = [];
  lookup(t.data, 0, t.n, 3, 4, c, r);
  return r as Ink;
}
export function inkToRgb(t: InkTable, k: Ink): RGB {
  const r: number[] = [];
  lookup(t.data, t.n ** 3 * 4, t.m, 4, 3, k, r);
  return r as RGB;
}

const white = [D50[0] / D50[1], 1, (1 - D50[0] - D50[1]) / D50[1]];
/** CIE Lab met wit D50, zoals in Photoshop: L 0..100, a en b ongeveer -128..127. */
export function labFn(space: SpaceId): { to: (c: RGB) => RGB; from: (l: RGB) => RGB } {
  const s = SPACES[space];
  const m = mul(adapt(s.white, D50), rgbToXyz(s)), mi = inv(m);
  const e = 216 / 24389, k = 24389 / 27;
  const f = (t: number) => (t > e ? Math.cbrt(t) : (k * t + 16) / 116);
  const g = (t: number) => (t ** 3 > e ? t ** 3 : (116 * t - 16) / k);
  return {
    to: (c) => {
      const x = apply(m, [decode(s.trc, c[0]), decode(s.trc, c[1]), decode(s.trc, c[2])]);
      const [fx, fy, fz] = [f(x[0] / white[0]), f(x[1]), f(x[2] / white[2])];
      return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    },
    from: (l) => {
      const fy = (l[0] + 16) / 116;
      const v = apply(mi, [g(fy + l[1] / 500) * white[0], g(fy), g(fy - l[2] / 200) * white[2]]);
      return [encode(s.trc, v[0]), encode(s.trc, v[1]), encode(s.trc, v[2])];
    },
  };
}

/** De grijswaarde van een kleur zoals de grijswaardenexport ze maakt (helderheid, neutraal). */
export function grayFn(space: SpaceId): (c: RGB) => RGB {
  const s = SPACES[space], { to } = labFn(space);
  return (c) => {
    const L = to(c)[0], y = L > 8 ? ((L + 16) / 116) ** 3 : L / (24389 / 27);
    const v = encode(s.trc, Math.max(0, y));
    return [v, v, v];
  };
}

export const INK_CURVES: Record<InkModel, { id: string; nl: string; en: string; color: string; ramp: [string, string] }[]> = {
  cmyk: [
    { id: 'all', nl: 'CMYK', en: 'CMYK', color: '#d8d8d8', ramp: ['#ffffff', '#000000'] },
    { id: 'c', nl: 'Cyaan', en: 'Cyan', color: '#27c4e8', ramp: ['#ffffff', '#00aeef'] },
    { id: 'm', nl: 'Magenta', en: 'Magenta', color: '#ee4fa5', ramp: ['#ffffff', '#ec008c'] },
    { id: 'y', nl: 'Geel', en: 'Yellow', color: '#e8d53a', ramp: ['#ffffff', '#fff200'] },
    { id: 'k', nl: 'Zwart', en: 'Black', color: '#9a9a9a', ramp: ['#ffffff', '#000000'] },
  ],
  lab: [
    { id: 'l', nl: 'Helderheid (L)', en: 'Lightness', color: '#d8d8d8', ramp: ['#000000', '#ffffff'] },
    { id: 'a', nl: 'Groen naar magenta (a)', en: 'a', color: '#ff6fae', ramp: ['#00a37a', '#e8378b'] },
    { id: 'b', nl: 'Blauw naar geel (b)', en: 'b', color: '#e8d53a', ramp: ['#2b6fd6', '#e6c800'] },
  ],
};

/** Curven per inkt of per Lab-kanaal als functie van kleur naar kleur. */
export function modelCurvesFn(model: InkModel, fns: Record<string, (x: number) => number>, space: SpaceId, profile?: string): (c: RGB) => RGB {
  if (model === 'lab') {
    const { to, from } = labFn(space);
    return (c) => {
      const q = to(c);
      const r: RGB = [fns.l(clamp01(q[0] / 100)) * 100, fns.a(clamp01((q[1] + 128) / 256)) * 256 - 128, fns.b(clamp01((q[2] + 128) / 256)) * 256 - 128];
      return from(r);
    };
  }
  const t = inkTable(space, profile);
  if (!t) return (c) => c;
  return (c) => {
    const k = rgbToInk(t, c);
    const k2 = [fns.c(fns.all(k[0])), fns.m(fns.all(k[1])), fns.y(fns.all(k[2])), fns.k(fns.all(k[3]))].map(clamp01) as Ink;
    const a = inkToRgb(t, k), b = inkToRgb(t, k2);
    return [c[0] + b[0] - a[0], c[1] + b[1] - a[1], c[2] + b[2] - a[2]];
  };
}
