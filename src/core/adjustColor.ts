// De kleurfuncties van de aanpassingen uit fase 10 (helderheid/contrast, levendigheid, fotofilter,
// kanaalmixer, selectieve kleur, kleur afstemmen) en het automatisch bepalen van niveaus.
// Eigen formules; adjust.ts maakt er opzoektabellen van.
import { decode, encode, hexToRgb, convertColor, linearMatrix, SPACES } from './color';
import type { SpaceId } from '../shared/api';
import { lum, rgbToHsl, withLum, type Adjustment, type Levels } from './adjust';

export type C3 = [number, number, number];
type Fn = (c: C3) => C3;
type Of<T extends Adjustment['type']> = Extract<Adjustment, { type: T }>;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Helderheid schuift de middentonen (zwart en wit blijven staan), contrast is een S-curve rond het midden. */
export function brightnessContrastFn(a: Of<'brightnessContrast'>): (x: number) => number {
  const g = Math.pow(2, (-a.brightness / 100) * 1.3);
  const c = a.contrast / 100;
  const p = 1 + c * 1.2;
  return (x) => {
    const v = Math.pow(clamp01(x), g);
    if (c < 0) return 0.5 + (v - 0.5) * (1 + c * 0.7);
    return v < 0.5 ? 0.5 * Math.pow(2 * v, p) : 1 - 0.5 * Math.pow(2 - 2 * v, p);
  };
}

/** Levendigheid versterkt vooral bleke kleuren en spaart huidtinten; verzadiging werkt op alles evenveel. */
export function vibranceFn(a: Of<'vibrance'>): Fn {
  const v = a.vibrance / 100;
  const s = a.saturation / 100;
  return (c) => {
    const L = lum(...c);
    const mx = Math.max(...c);
    const mn = Math.min(...c);
    if (mx - mn < 1e-6) return c;
    const sat = (mx - mn) / Math.max(1e-6, mx);
    const h = rgbToHsl(...c)[0];
    const skin = Math.max(0, 1 - Math.abs(h - 27) / 25);
    const f = (1 + v * (v > 0 ? 1.4 * (1 - sat) * (1 - 0.6 * skin) : 1 - 0.55 * sat)) * (1 + s);
    return withLum([L + (c[0] - L) * f, L + (c[1] - L) * f, L + (c[2] - L) * f], L);
  };
}

/** Fotofilter: licht door gekleurd glas. */
export function photoFilterFn(a: Of<'photoFilter'>, space: SpaceId): Fn {
  const col = convertColor(hexToRgb(a.color), 'srgb', space);
  const d = a.density / 100;
  return (c) => {
    const out = c.map((v, i) => v * (1 - d + d * col[i])) as C3;
    return a.preserveLum ? withLum(out, lum(...c)) : out;
  };
}

/** Kanaalmixer: elk uitvoerkanaal is een optelsom van de drie invoerkanalen plus een vaste waarde (in %). */
export function channelMixerFn(a: Of<'channelMixer'>): Fn {
  const row = (r: number[], c: C3) => clamp01((r[0] * c[0] + r[1] * c[1] + r[2] * c[2] + r[3]) / 100);
  if (a.mono) return (c) => { const v = row(a.gray, c); return [v, v, v]; };
  return (c) => [row(a.rows[0], c), row(a.rows[1], c), row(a.rows[2], c)];
}

export const SELECTIVE_RANGES = ['Rood', 'Geel', 'Groen', 'Cyaan', 'Blauw', 'Magenta', 'Wit', 'Neutraal', 'Zwart'];
export const SELECTIVE_RANGES_EN = ['Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas', 'Whites', 'Neutrals', 'Blacks'];

/** Hoeveel een kleur bij elk van de negen bereiken hoort (volgorde van SELECTIVE_RANGES). */
export function selectiveWeights(c: C3): number[] {
  const [r, g, b] = c;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const md = r + g + b - mx - mn;
  const w = Array(9).fill(0);
  const pri = mx - md; // zuivere kleur: hoogste kanaal steekt uit
  const sec = md - mn; // mengkleur: laagste kanaal blijft achter
  if (pri > 0) w[mx === r ? 0 : mx === g ? 2 : 4] = pri;
  if (sec > 0) w[mn === b ? 1 : mn === r ? 3 : 5] = sec;
  if (mn > 0.5) w[6] = (mn - 0.5) * 2;
  if (mx < 0.5) w[8] = (0.5 - mx) * 2;
  w[7] = Math.max(0, 1 - (Math.abs(mx - 0.5) + Math.abs(mn - 0.5)));
  return w;
}

/** Selectieve kleur: inkt (cyaan, magenta, geel, zwart) toevoegen of weghalen per kleurbereik. */
export function selectiveColorFn(a: Of<'selectiveColor'>): Fn {
  const active = a.values.map((v, i) => [i, v] as const).filter(([, v]) => v.some((x) => x));
  return (c) => {
    if (!active.length) return c;
    const w = selectiveWeights(c);
    const out: C3 = [...c];
    for (const [i, v] of active) {
      if (!w[i]) continue;
      const k = v[3] / 100;
      for (let ch = 0; ch < 3; ch++) {
        const ink = v[ch] / 100;
        let d = -ink - k - ink * k;
        if (a.relative) d *= 1 - c[ch]; // relatief: naar de inkt die er al is
        out[ch] += Math.min(1 - c[ch], Math.max(-c[ch], d)) * w[i];
      }
    }
    return out.map(clamp01) as C3;
  };
}

// ---------- kleur van een andere foto overnemen ----------

/** Gemiddelde en spreiding in Oklab (L, a, b). */
export interface LabStats {
  mean: C3;
  std: C3;
}

function labFns(space: SpaceId): { to: Fn; from: Fn } {
  const trc = SPACES[space].trc;
  const m = linearMatrix(space, 'srgb');
  const im = linearMatrix('srgb', space);
  const ap = (k: number[], c: C3): C3 => [k[0] * c[0] + k[1] * c[1] + k[2] * c[2], k[3] * c[0] + k[4] * c[1] + k[5] * c[2], k[6] * c[0] + k[7] * c[1] + k[8] * c[2]];
  const M1 = [0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005];
  const M2 = [0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.8086757660];
  const I2 = [1, 0.3963377774, 0.2158037573, 1, -0.1055613458, -0.0638541728, 1, -0.0894841775, -1.291485548];
  const I1 = [4.0767416621, -3.3077115913, 0.2309699292, -1.2684380046, 2.6097574011, -0.3413193965, -0.0041960863, -0.7034186147, 1.707614701];
  return {
    to: (c) => ap(M2, ap(M1, ap(m, c.map((v) => decode(trc, clamp01(v))) as C3)).map(Math.cbrt) as C3),
    from: (l) => ap(im, ap(I1, ap(I2, l).map((v) => v * v * v) as C3)).map((v) => clamp01(encode(trc, Math.max(0, v)))) as C3,
  };
}

/** Kleurstatistiek van een (klein) beeld: RGBA in de werkruimte, doorzichtige pixels tellen minder mee. */
export function labStats(px: Float32Array, space: SpaceId): LabStats | null {
  const { to } = labFns(space);
  const s = [0, 0, 0], q = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const w = px[i + 3];
    if (w < 0.01) continue;
    const l = to([px[i], px[i + 1], px[i + 2]]);
    for (let k = 0; k < 3; k++) { s[k] += l[k] * w; q[k] += l[k] * l[k] * w; }
    n += w;
  }
  if (n < 1) return null;
  const mean = s.map((v) => v / n) as C3;
  return { mean, std: q.map((v, k) => Math.sqrt(Math.max(0, v / n - mean[k] * mean[k]))) as C3 };
}

export function matchColorFn(a: Of<'matchColor'>, space: SpaceId): Fn {
  const { source: S, target: T } = a;
  if (!S || !T || a.amount <= 0) return (c) => c;
  const { to, from } = labFns(space);
  // de spreiding mag hooguit halveren of verdubbelen: anders gaan ruis en vlakken schreeuwen
  const gain = S.std.map((v, k) => Math.min(2, Math.max(0.5, v / Math.max(1e-4, T.std[k]))));
  const k = a.amount / 100;
  const kl = k * (a.luminance / 100);
  const ci = a.intensity / 100;
  return (c) => {
    const l = to(c);
    const L = (l[0] - T.mean[0]) * gain[0] + S.mean[0];
    const A = ((l[1] - T.mean[1]) * gain[1] + S.mean[1]) * ci;
    const B = ((l[2] - T.mean[2]) * gain[2] + S.mean[2]) * ci;
    return from([l[0] + (L - l[0]) * kl, l[1] + (A - l[1]) * k, l[2] + (B - l[2]) * k]);
  };
}

// ---------- automatisch ----------

export type AutoKind = 'tone' | 'contrast' | 'color';

/** Zwart- en witpunt waarbij aan elke kant `clip` van de pixels wegvalt. */
function ends(h: Float64Array, total: number, clip: number): [number, number] {
  const n = h.length;
  let lo = 0, hi = n - 1, s = 0;
  while (lo < n - 1 && s + h[lo] <= total * clip) s += h[lo++];
  s = 0;
  while (hi > 0 && s + h[hi] <= total * clip) s += h[hi--];
  return hi - lo < 4 ? [0, 1] : [lo / (n - 1), hi / (n - 1)];
}

/**
 * Niveaus uit het beeld zelf: `tone` rekt elk kanaal apart uit, `contrast` alle kanalen samen (de
 * kleuren blijven), `color` rekt uit en maakt de middentonen neutraal.
 */
export function autoLevels(px: Float32Array, kind: AutoKind, clip = 0.001): Of<'levels'> {
  const N = 1024;
  const h = [0, 1, 2].map(() => new Float64Array(N));
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    const w = px[i + 3];
    if (w < 0.5) continue;
    for (let k = 0; k < 3; k++) h[k][Math.round(clamp01(px[i + k]) * (N - 1))]++;
    total++;
  }
  const lv = (): Levels => ({ inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 });
  const out: Of<'levels'> = { type: 'levels', levels: { rgb: lv(), r: lv(), g: lv(), b: lv() } };
  if (!total) return out;
  const e = h.map((x) => ends(x, total, clip));
  if (kind === 'contrast') {
    out.levels.rgb.inBlack = Math.min(...e.map((x) => x[0]));
    out.levels.rgb.inWhite = Math.max(...e.map((x) => x[1]));
    return out;
  }
  const ch = ['r', 'g', 'b'] as const;
  ch.forEach((c, k) => { [out.levels[c].inBlack, out.levels[c].inWhite] = e[k]; });
  if (kind === 'color') {
    // bijna-grijze middentonen horen grijs te zijn: hun gemiddelde per kanaal gelijktrekken
    const s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 0.5) continue;
      const c = [0, 1, 2].map((k) => clamp01((px[i + k] - e[k][0]) / (e[k][1] - e[k][0])));
      const mx = Math.max(...c), mn = Math.min(...c), m = (mx + mn) / 2;
      const w = Math.max(0, 1 - (mx - mn) / 0.35) * Math.max(0, 1 - Math.abs(m - 0.5) / 0.4);
      if (w <= 0) continue;
      for (let k = 0; k < 3; k++) s[k] += c[k] * w;
      n += w;
    }
    if (n > total * 0.005) {
      const mean = s.map((v) => clamp01(v / n));
      const t = (mean[0] + mean[1] + mean[2]) / 3;
      ch.forEach((c, k) => { out.levels[c].gamma = Math.min(2, Math.max(0.5, Math.log(Math.max(0.01, mean[k])) / Math.log(Math.min(0.99, Math.max(0.01, t))))); });
    }
  }
  return out;
}
