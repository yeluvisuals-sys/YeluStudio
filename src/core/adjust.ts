// Aanpassingslagen: kleur- en toonbewerkingen die als laag boven de foto liggen en de pixels
// zelf nooit veranderen. Elke aanpassing is een functie van kleur naar kleur; de videokaart
// gebruikt die als 3D-opzoektabel (LUT), zodat alles live meebeweegt.
// Alle formules hier zijn eigen werk; ze werken op de waarden zoals ze in de werkruimte staan,
// behalve Belichting, die in lineair licht rekent.
import { decode, encode, SPACES } from './color';
import type { SpaceId } from '../shared/api';
import { modelCurvesFn, INK_CURVES, type InkModel } from './inks';
import type { GradientStop } from './gradient';
import { defaultArt, type ArtFill } from './art';
import { brightnessContrastFn, channelMixerFn, matchColorFn, photoFilterFn, selectiveColorFn, vibranceFn, type LabStats } from './adjustColor';

export type Pt = [number, number];
export type Channel = 'rgb' | 'r' | 'g' | 'b';

export interface Levels {
  inBlack: number;
  inWhite: number;
  gamma: number;
  outBlack: number;
  outWhite: number;
}

export type Adjustment =
  | { type: 'curves'; curves: Record<Channel, Pt[]> }
  | { type: 'levels'; levels: Record<Channel, Levels> }
  | { type: 'exposure'; exposure: number; offset: number; gamma: number }
  | { type: 'hsl'; master: { hue: number; sat: number; lum: number }; hue: number[]; sat: number[]; lum: number[]; /** alles in één tint (Colorize) */ tint?: { hue: number; sat: number; lum: number } | null }
  | { type: 'colorBalance'; shadows: [number, number, number]; midtones: [number, number, number]; highlights: [number, number, number]; preserveLum: boolean }
  | { type: 'blackWhite'; weights: [number, number, number, number, number, number]; tint: boolean; tintHue: number; tintSat: number }
  | { type: 'lut'; name: string; size: number; /** base64 van half floats, RGB, r het snelst */ data: string }
  | { type: 'modelCurves'; model: InkModel; /** per inkt (all, c, m, y, k) of Lab-kanaal (l, a, b) */ curves: Record<string, Pt[]>; /** pad van het CMYK-profiel; leeg = ingebouwd */ profile?: string }
  | { type: 'brightnessContrast'; brightness: number; contrast: number }
  | { type: 'vibrance'; vibrance: number; saturation: number }
  | { type: 'photoFilter'; color: string; density: number; preserveLum: boolean }
  | { type: 'channelMixer'; /** per uitvoerkanaal: rood, groen, blauw, vaste waarde (%) */ rows: [number, number, number, number][]; mono: boolean; gray: [number, number, number, number] }
  | { type: 'selectiveColor'; /** negen bereiken × cyaan, magenta, geel, zwart */ values: number[][]; relative: boolean }
  | { type: 'gradientMap'; stops: GradientStop[]; reverse: boolean; dither: boolean }
  | { type: 'invert' }
  | { type: 'posterize'; levels: number }
  | { type: 'threshold'; /** 0..1 */ level: number }
  | { type: 'clarity'; amount: number; /** % van de lange zijde */ radius: number }
  | { type: 'dehaze'; amount: number }
  | { type: 'shadowsHighlights'; shadows: number; shadowTone: number; highlights: number; highlightTone: number; radius: number; color: number; midtone: number }
  | { type: 'grain'; amount: number; size: number; roughness: number; color: boolean }
  | { type: 'matchColor'; sourceName: string; source: LabStats | null; target: LabStats | null; amount: number; luminance: number; intensity: number }
  | { type: 'fillColor'; color: string }
  | { type: 'fillGradient'; stops: GradientStop[]; shape: FillShape; angle: number; scale: number; x: number; y: number; reverse: boolean; dither: boolean }
  | { type: 'fillPattern'; pattern: PatternRef; scale: number; angle: number }
  | ArtFill;

export type FillShape = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';

/** Een tegelbaar patroon: ingebouwd (alleen de naam) of eigen (RGBA 8 bit in sRGB, base64). */
export interface PatternRef {
  id: string;
  name: string;
  w: number;
  h: number;
  data: string;
}

export type AdjustType = Adjustment['type'];

export const ADJUST_INFO: Record<AdjustType, { nl: string; en: string }> = {
  curves: { nl: 'Curven', en: 'Curves' },
  levels: { nl: 'Niveaus', en: 'Levels' },
  exposure: { nl: 'Belichting', en: 'Exposure' },
  hsl: { nl: 'Kleurtoon/verzadiging (HSL)', en: 'Hue/Saturation (HSL)' },
  colorBalance: { nl: 'Kleurbalans', en: 'Color Balance' },
  blackWhite: { nl: 'Zwart-wit', en: 'Black & White' },
  lut: { nl: 'Kleur opzoeken (3D-LUT)', en: 'Color Lookup (3D LUT)' },
  modelCurves: { nl: 'Curven in CMYK of Lab', en: 'Curves (CMYK/Lab channels)' },
  brightnessContrast: { nl: 'Helderheid/contrast', en: 'Brightness/Contrast' },
  vibrance: { nl: 'Levendigheid', en: 'Vibrance' },
  photoFilter: { nl: 'Fotofilter', en: 'Photo Filter' },
  channelMixer: { nl: 'Kanaalmixer', en: 'Channel Mixer' },
  selectiveColor: { nl: 'Selectieve kleur', en: 'Selective Color' },
  gradientMap: { nl: 'Verlooptoewijzing', en: 'Gradient Map' },
  invert: { nl: 'Omkeren', en: 'Invert' },
  posterize: { nl: 'Posteriseren', en: 'Posterize' },
  threshold: { nl: 'Drempel', en: 'Threshold' },
  clarity: { nl: 'Lokale helderheid', en: 'Clarity' },
  dehaze: { nl: 'Nevel verwijderen', en: 'Dehaze' },
  shadowsHighlights: { nl: 'Schaduwen/hooglichten', en: 'Shadows/Highlights' },
  grain: { nl: 'Korrel', en: 'Grain' },
  matchColor: { nl: 'Kleur afstemmen', en: 'Match Color' },
  fillColor: { nl: 'Kleurvulling', en: 'Solid Color' },
  fillGradient: { nl: 'Verloopvulling', en: 'Gradient Fill' },
  fillPattern: { nl: 'Patroonvulling', en: 'Pattern Fill' },
  fillArt: { nl: 'Kleurverloop', en: 'Gradient Art' },
};

/** Volgorde in de menu's; een streepje scheidt de groepen. */
export const ADJUST_MENU: (AdjustType | '-')[] = [
  'brightnessContrast', 'levels', 'curves', 'modelCurves', 'exposure', 'shadowsHighlights', '-',
  'vibrance', 'hsl', 'colorBalance', 'blackWhite', 'photoFilter', 'channelMixer', 'selectiveColor', 'matchColor', 'lut', '-',
  'invert', 'posterize', 'threshold', 'gradientMap', '-',
  'clarity', 'dehaze', 'grain',
];
export const FILL_TYPES: AdjustType[] = ['fillColor', 'fillGradient', 'fillArt', 'fillPattern'];
/** Vullagen dekken ook doorzichtige delen; gewone aanpassingen veranderen alleen wat er al ligt. */
export const isFill = (a: { type: AdjustType }) => FILL_TYPES.includes(a.type);
/** Aanpassingen die naar de omgeving van een pixel kijken: nodig is een kaart (zie guide.ts). */
export function guideSpec(a: Adjustment): { kind: 'luma' | 'haze'; radius: number; eps: number } | null {
  switch (a.type) {
    case 'clarity': return { kind: 'luma', radius: a.radius / 100, eps: 0.012 };
    case 'shadowsHighlights': return { kind: 'luma', radius: a.radius / 100, eps: 0.02 };
    case 'dehaze': return { kind: 'haze', radius: 0.03, eps: 0.0005 };
    default: return null;
  }
}
/** Berekent de videokaart deze aanpassing met een eigen formule (dus zonder 3D-tabel)? */
const SHADER_TYPES: AdjustType[] = ['posterize', 'threshold', 'gradientMap', 'clarity', 'dehaze', 'shadowsHighlights', 'grain', 'fillColor', 'fillGradient', 'fillPattern', 'fillArt'];
export const usesLut = (a: Adjustment) => !SHADER_TYPES.includes(a.type);

export const HSL_BANDS = ['Rood', 'Oranje', 'Geel', 'Groen', 'Aqua', 'Blauw', 'Paars', 'Magenta'];
export const HSL_BANDS_EN = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
/** middens van de kleurbanden in graden */
const BAND_HUE = [0, 30, 60, 120, 180, 240, 270, 300];
export const BW_NAMES = ['Rood', 'Geel', 'Groen', 'Cyaan', 'Blauw', 'Magenta'];
export const BW_NAMES_EN = ['Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas'];

const ident = (): Pt[] => [
  [0, 0],
  [1, 1],
];
const lv = (): Levels => ({ inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 });

/** Rechte curven voor CMYK of Lab. */
export const inkCurves = (model: InkModel, profile?: string): Extract<Adjustment, { type: 'modelCurves' }> => ({
  type: 'modelCurves', model, curves: Object.fromEntries(INK_CURVES[model].map((c) => [c.id, ident()])), ...(profile && { profile }),
});

export function defaultAdjustment(type: AdjustType): Adjustment {
  switch (type) {
    case 'curves':
      return { type, curves: { rgb: ident(), r: ident(), g: ident(), b: ident() } };
    case 'modelCurves':
      return inkCurves('cmyk');
    case 'levels':
      return { type, levels: { rgb: lv(), r: lv(), g: lv(), b: lv() } };
    case 'exposure':
      return { type, exposure: 0, offset: 0, gamma: 1 };
    case 'hsl':
      return { type, master: { hue: 0, sat: 0, lum: 0 }, hue: Array(8).fill(0), sat: Array(8).fill(0), lum: Array(8).fill(0) };
    case 'colorBalance':
      return { type, shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLum: true };
    case 'blackWhite':
      return { type, weights: [40, 60, 40, 60, 20, 80], tint: false, tintHue: 35, tintSat: 25 };
    case 'lut':
      return { type, name: '', size: 2, data: '' };
    case 'brightnessContrast':
      return { type, brightness: 0, contrast: 0 };
    case 'vibrance':
      return { type, vibrance: 0, saturation: 0 };
    case 'photoFilter':
      return { type, color: '#ec8a00', density: 25, preserveLum: true };
    case 'channelMixer':
      return { type, rows: [[100, 0, 0, 0], [0, 100, 0, 0], [0, 0, 100, 0]], mono: false, gray: [40, 40, 20, 0] };
    case 'selectiveColor':
      return { type, values: Array.from({ length: 9 }, () => [0, 0, 0, 0]), relative: true };
    case 'gradientMap':
      return { type, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }], reverse: false, dither: true };
    case 'invert':
      return { type };
    case 'posterize':
      return { type, levels: 4 };
    case 'threshold':
      return { type, level: 0.5 };
    case 'clarity':
      return { type, amount: 30, radius: 2 };
    case 'dehaze':
      return { type, amount: 30 };
    case 'shadowsHighlights':
      return { type, shadows: 35, shadowTone: 50, highlights: 0, highlightTone: 50, radius: 2, color: 20, midtone: 0 };
    case 'grain':
      return { type, amount: 25, size: 25, roughness: 50, color: false };
    case 'matchColor':
      return { type, sourceName: '', source: null, target: null, amount: 100, luminance: 100, intensity: 100 };
    case 'fillColor':
      return { type, color: '#808080' };
    case 'fillGradient':
      return { type, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#000000', alpha: 0 }], shape: 'linear', angle: 90, scale: 100, x: 50, y: 50, reverse: false, dither: true };
    case 'fillPattern':
      return { type, pattern: { id: 'dots', name: 'Stippen', w: 0, h: 0, data: '' }, scale: 100, angle: 0 };
    case 'fillArt':
      return defaultArt();
  }
}

// ---------- curven: monotone kubische interpolatie (Fritsch-Carlson) ----------

/** Zet één curvepunt terug: een tussenpunt verdwijnt, een uiteinde gaat terug naar zijn hoek. */
export function resetCurvePoint(pts: Pt[], i: number): Pt[] {
  if (i === 0) return [[0, 0], ...pts.slice(1)];
  if (i === pts.length - 1) return [...pts.slice(0, -1), [1, 1]];
  return pts.filter((_, k) => k !== i);
}

/** Maakt een functie van een lijst punten (x oplopend, 0..1). Buiten de punten: vlak. */
export function curveFn(pts: Pt[]): (x: number) => number {
  const p = [...pts].sort((a, b) => a[0] - b[0]).filter((q, i, a) => i === 0 || q[0] > a[i - 1][0] + 1e-6);
  if (p.length < 2) return (x) => x;
  const n = p.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (i < n - 2 && x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0];
    const t = (x - p[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

export function levelsFn(l: Levels): (x: number) => number {
  const span = Math.max(1e-4, l.inWhite - l.inBlack);
  const g = Math.max(0.01, l.gamma);
  return (x: number) => {
    const t = Math.min(1, Math.max(0, (x - l.inBlack) / span));
    return l.outBlack + Math.pow(t, 1 / g) * (l.outWhite - l.outBlack);
  };
}

// ---------- HSL-hulpfuncties ----------

export const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx - mn < 1e-7) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / Math.max(1e-7, 2 - mx - mn) : d / Math.max(1e-7, mx + mn);
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = ((t % 360) + 360) % 360;
    if (t < 60) return p + ((q - p) * t) / 60;
    if (t < 180) return q;
    if (t < 240) return p + ((q - p) * (240 - t)) / 60;
    return p;
  };
  return [f(h + 120), f(h), f(h - 120)];
}

/** Hoeveel een tint bij elk van de acht banden hoort (driehoeken tussen de buren, som 1). */
export function bandWeights(h: number): number[] {
  const w = Array(8).fill(0);
  h = ((h % 360) + 360) % 360;
  for (let i = 0; i < 8; i++) {
    const a = BAND_HUE[i];
    const b = i === 7 ? 360 : BAND_HUE[i + 1];
    if (h >= a && h < b) {
      const t = (h - a) / (b - a);
      w[i] = 1 - t;
      w[(i + 1) % 8] = t;
      break;
    }
  }
  return w;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Zet een kleur naar de gegeven helderheid zonder de tint te verliezen (binnen 0..1). */
export function withLum(c: [number, number, number], target: number): [number, number, number] {
  const d = target - lum(...c);
  let r: [number, number, number] = [c[0] + d, c[1] + d, c[2] + d];
  const l = lum(...r);
  const mn = Math.min(...r);
  const mx = Math.max(...r);
  if (mn < 0) r = r.map((v) => l + ((v - l) * l) / Math.max(1e-7, l - mn)) as typeof r;
  if (mx > 1) r = r.map((v) => l + ((v - l) * (1 - l)) / Math.max(1e-7, mx - l)) as typeof r;
  return r;
}

function base64ToHalf(s: string): Uint16Array {
  if (!s) return new Uint16Array(0);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Uint16Array(out.buffer);
}

function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

/** Trilineaire opzoeking in een LUT (RGB, r het snelst). */
function lutLookup(t: Float32Array, n: number, c: [number, number, number]): [number, number, number] {
  const f = c.map((v) => clamp01(v) * (n - 1));
  const i0 = f.map((v) => Math.min(n - 2, Math.floor(v)));
  const fr = f.map((v, k) => v - i0[k]);
  const at = (r: number, g: number, b: number, ch: number) => t[((b * n + g) * n + r) * 3 + ch];
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    let v = 0;
    for (let dz = 0; dz < 2; dz++)
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const w = (dx ? fr[0] : 1 - fr[0]) * (dy ? fr[1] : 1 - fr[1]) * (dz ? fr[2] : 1 - fr[2]);
          if (w) v += w * at(i0[0] + dx, i0[1] + dy, i0[2] + dz, ch);
        }
    out[ch] = v;
  }
  return out;
}

/**
 * De aanpassing als functie van één kleur (waarden zoals in de werkruimte `space`).
 * Wordt gebruikt om de 3D-LUT voor de videokaart te maken, en in de tests.
 */
export function adjustFn(a: Adjustment, space: SpaceId): (c: [number, number, number]) => [number, number, number] {
  switch (a.type) {
    case 'curves': {
      const m = curveFn(a.curves.rgb);
      const ch = [curveFn(a.curves.r), curveFn(a.curves.g), curveFn(a.curves.b)];
      return (c) => [ch[0](m(c[0])), ch[1](m(c[1])), ch[2](m(c[2]))];
    }
    case 'levels': {
      const m = levelsFn(a.levels.rgb);
      const ch = [levelsFn(a.levels.r), levelsFn(a.levels.g), levelsFn(a.levels.b)];
      return (c) => [ch[0](m(c[0])), ch[1](m(c[1])), ch[2](m(c[2]))];
    }
    case 'exposure': {
      const trc = SPACES[space].trc;
      const k = Math.pow(2, a.exposure);
      const g = 1 / Math.max(0.01, a.gamma);
      return (c) =>
        c.map((v) => {
          const lin = Math.max(0, decode(trc, v) * k + a.offset);
          return encode(trc, Math.pow(lin, g));
        }) as [number, number, number];
    }
    case 'hsl': {
      if (a.tint) {
        const t = a.tint, k = t.lum / 100;
        return (c) => {
          const l = clamp01(lum(...c));
          return hslToRgb(t.hue, clamp01(t.sat / 100), k < 0 ? l * (1 + k) : l + (1 - l) * k);
        };
      }
      return (c) => {
        let [h, s, l] = rgbToHsl(...c);
        const w = s > 1e-5 ? bandWeights(h) : Array(8).fill(0);
        let dh = a.master.hue;
        let ds = a.master.sat / 100;
        let dl = a.master.lum / 100;
        for (let i = 0; i < 8; i++) {
          if (!w[i]) continue;
          dh += (w[i] * a.hue[i] * 30) / 100;
          ds += (w[i] * a.sat[i]) / 100;
          dl += (w[i] * a.lum[i]) / 100;
        }
        h += dh;
        s = ds >= 0 ? s + (1 - s) * ds * s : s * (1 + ds); // meer verzadiging raakt grijs niet
        let rgb = hslToRgb(h, clamp01(s), l);
        if (dl) {
          // lichter/donkerder per kleur: de verzadiging telt mee, grijs blijft grijs
          const sw = dl > 0 ? Math.min(1, s * 1.5 + Math.abs(a.master.lum) / 100) : Math.min(1, s * 1.5 + Math.abs(a.master.lum) / 100);
          const L = lum(...rgb);
          const target = dl > 0 ? L + (1 - L) * dl * sw : L * (1 + dl * sw);
          rgb = withLum(rgb, clamp01(target));
        }
        return rgb;
      };
    }
    case 'colorBalance': {
      const ranges: [number[], (l: number) => number][] = [
        [a.shadows, (l) => 1 - smooth(0.05, 0.55, l)],
        [a.midtones, (l) => 1 - Math.abs(2 * l - 1) ** 1.5],
        [a.highlights, (l) => smooth(0.45, 0.95, l)],
      ];
      return (c) => {
        const L = lum(...c);
        const d = [0, 0, 0];
        for (const [v, wf] of ranges) {
          const w = wf(L) * 0.25;
          for (let k = 0; k < 3; k++) d[k] += (v[k] / 100) * w;
        }
        const mean = (d[0] + d[1] + d[2]) / 3;
        let out: [number, number, number] = [c[0] + d[0] - mean, c[1] + d[1] - mean, c[2] + d[2] - mean];
        if (a.preserveLum) out = withLum(out, L);
        return out.map(clamp01) as [number, number, number];
      };
    }
    case 'blackWhite': {
      const anchors = [0, 60, 120, 180, 240, 300];
      const tint = a.tint ? hslToRgb(a.tintHue, 1, 0.5) : null;
      return (c) => {
        const mn = Math.min(...c);
        const mx = Math.max(...c);
        const chroma = mx - mn;
        let w = 0;
        if (chroma > 1e-6) {
          const h = rgbToHsl(...c)[0];
          const i = Math.min(5, Math.floor(h / 60));
          const t = (h - anchors[i]) / 60;
          w = (a.weights[i] * (1 - t) + a.weights[(i + 1) % 6] * t) / 100;
        }
        // grijs = het neutrale deel + het gekleurde deel gewogen naar zijn tint
        const g = clamp01(mn + chroma * w);
        if (!tint) return [g, g, g];
        const s = a.tintSat / 100;
        const col = withLum([tint[0], tint[1], tint[2]], g);
        return [g + (col[0] - g) * s, g + (col[1] - g) * s, g + (col[2] - g) * s];
      };
    }
    case 'lut': {
      const half = base64ToHalf(a.data);
      const n = a.size;
      if (n < 2 || half.length < n * n * n * 3) return (c) => c;
      const t = new Float32Array(half.length);
      for (let i = 0; i < half.length; i++) t[i] = halfToFloat(half[i]);
      return (c) => lutLookup(t, n, c);
    }
    case 'brightnessContrast': {
      const f = brightnessContrastFn(a);
      return (c) => [f(c[0]), f(c[1]), f(c[2])];
    }
    case 'modelCurves': {
      const fns = Object.fromEntries(INK_CURVES[a.model].map((c) => [c.id, curveFn(a.curves[c.id] ?? ident())]));
      return modelCurvesFn(a.model, fns, space, a.profile);
    }
    case 'vibrance':
      return vibranceFn(a);
    case 'photoFilter':
      return photoFilterFn(a, space);
    case 'channelMixer':
      return channelMixerFn(a);
    case 'selectiveColor':
      return selectiveColorFn(a);
    case 'matchColor':
      return matchColorFn(a, space);
    case 'invert':
      return (c) => [1 - c[0], 1 - c[1], 1 - c[2]];
    default:
      // de overige soorten berekent de videokaart zelf (ADJUST_WGSL)
      return (c) => c;
  }
}

/** Rasterpunten per as van de 3D-LUT op de videokaart. */
export const LUT_N = 49;

/** De 3D-LUT (RGBA, half float bits, r het snelst) voor de videokaart. */
export function buildLut(a: Adjustment, space: SpaceId, n = LUT_N, toHalf: (v: number) => number, draft = false): Uint16Array {
  // tussenversie tijdens het schuiven: op de helft van de punten rekenen, de rest middelen
  if (draft && !separable(a, space) && n % 2 === 1 && n >= 9) return upsampleLut(buildLutF(a, space, (n + 1) / 2), (n + 1) / 2, toHalf);
  const out = new Uint16Array(n * n * n * 4);
  const one = toHalf(1);
  const sep = separable(a, space);
  if (sep) {
    // per kanaal onafhankelijk (curven, niveaus, belichting): 3 × n waarden uitrekenen in plaats van n³
    const t = sep.map((fn) => {
      const v = new Uint16Array(n);
      for (let i = 0; i < n; i++) v[i] = toHalf(fn(i / (n - 1)));
      return v;
    });
    let i = 0;
    for (let b = 0; b < n; b++)
      for (let g = 0; g < n; g++)
        for (let r = 0; r < n; r++) {
          out[i++] = t[0][r];
          out[i++] = t[1][g];
          out[i++] = t[2][b];
          out[i++] = one;
        }
    return out;
  }
  const f = adjustFn(a, space);
  const c: [number, number, number] = [0, 0, 0];
  let i = 0;
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        c[0] = r / (n - 1);
        c[1] = g / (n - 1);
        c[2] = b / (n - 1);
        const o = f(c);
        out[i++] = toHalf(o[0]);
        out[i++] = toHalf(o[1]);
        out[i++] = toHalf(o[2]);
        out[i++] = one;
      }
  return out;
}

/** De tabel in gewone getallen (RGB, r het snelst). */
function buildLutF(a: Adjustment, space: SpaceId, n: number): Float32Array {
  const f = adjustFn(a, space);
  const out = new Float32Array(n * n * n * 3);
  const c: [number, number, number] = [0, 0, 0];
  let i = 0;
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        c[0] = r / (n - 1);
        c[1] = g / (n - 1);
        c[2] = b / (n - 1);
        const o = f(c);
        out[i++] = o[0];
        out[i++] = o[1];
        out[i++] = o[2];
      }
  return out;
}

/** Van m punten per as naar 2m − 1: tussenliggende punten zijn het gemiddelde van de buren (trilineair). */
function upsampleLut(src: Float32Array, m: number, toHalf: (v: number) => number): Uint16Array {
  const n = 2 * m - 1;
  const out = new Uint16Array(n * n * n * 4);
  const one = toHalf(1);
  const at = (r: number, g: number, b: number, ch: number) => src[((b * m + g) * m + r) * 3 + ch];
  let i = 0;
  for (let b = 0; b < n; b++) {
    const b0 = b >> 1, b1 = (b + 1) >> 1;
    for (let g = 0; g < n; g++) {
      const g0 = g >> 1, g1 = (g + 1) >> 1;
      for (let r = 0; r < n; r++) {
        const r0 = r >> 1, r1 = (r + 1) >> 1;
        for (let ch = 0; ch < 3; ch++) {
          const v =
            (at(r0, g0, b0, ch) + at(r1, g0, b0, ch) + at(r0, g1, b0, ch) + at(r1, g1, b0, ch) + at(r0, g0, b1, ch) + at(r1, g0, b1, ch) + at(r0, g1, b1, ch) + at(r1, g1, b1, ch)) /
            8;
          out[i++] = toHalf(v);
        }
        out[i++] = one;
      }
    }
  }
  return out;
}

/** Wordt deze aanpassing per kanaal apart berekend (dan is de tabel altijd snel)? */
export function isSeparable(a: Adjustment): boolean {
  return a.type === 'curves' || a.type === 'levels' || a.type === 'exposure' || a.type === 'brightnessContrast' || a.type === 'invert';
}

/** Voor aanpassingen die elk kanaal apart behandelen: de functie per kanaal (anders null). */
function separable(a: Adjustment, space: SpaceId): [(x: number) => number, (x: number) => number, (x: number) => number] | null {
  switch (a.type) {
    case 'curves': {
      const m = curveFn(a.curves.rgb);
      const ch = [curveFn(a.curves.r), curveFn(a.curves.g), curveFn(a.curves.b)];
      return [(x) => ch[0](m(x)), (x) => ch[1](m(x)), (x) => ch[2](m(x))];
    }
    case 'levels': {
      const m = levelsFn(a.levels.rgb);
      const ch = [levelsFn(a.levels.r), levelsFn(a.levels.g), levelsFn(a.levels.b)];
      return [(x) => ch[0](m(x)), (x) => ch[1](m(x)), (x) => ch[2](m(x))];
    }
    case 'exposure': {
      const f = adjustFn(a, space);
      const one = (x: number) => f([x, x, x])[0];
      return [one, one, one];
    }
    case 'brightnessContrast': {
      const f = brightnessContrastFn(a);
      return [f, f, f];
    }
    case 'invert': {
      const f = (x: number) => 1 - x;
      return [f, f, f];
    }
    default:
      return null;
  }
}

// ---------- .cube-bestanden (3D-LUT) ----------

/** Leest een .cube-bestand (Adobe/Resolve-formaat, 3D). Geeft grootte en RGB-waarden, r het snelst. */
export function parseCube(text: string): { size: number; values: Float32Array; title: string } {
  let size = 0;
  let title = '';
  let dmin = [0, 0, 0];
  let dmax = [1, 1, 1];
  const vals: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (key === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (key === 'LUT_1D_SIZE') throw new Error('1D-LUT\'s worden niet ondersteund; gebruik een 3D-LUT.');
    else if (key === 'DOMAIN_MIN') dmin = parts.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') dmax = parts.slice(1, 4).map(Number);
    else if (/^[-+.\d]/.test(parts[0]) && parts.length >= 3) vals.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!(size >= 2 && size <= 129)) throw new Error('Dit .cube-bestand heeft geen geldige LUT_3D_SIZE.');
  if (vals.length !== size * size * size * 3) throw new Error(`Het .cube-bestand heeft ${vals.length / 3} waarden in plaats van ${size ** 3}.`);
  if (vals.some((v) => !Number.isFinite(v))) throw new Error('Het .cube-bestand bevat ongeldige getallen.');
  if (dmin.some((v) => v !== 0) || dmax.some((v) => v !== 1)) throw new Error('Alleen .cube-bestanden met het bereik 0..1 worden ondersteund.');
  return { size, values: Float32Array.from(vals), title };
}

export function lutFromCube(name: string, text: string, toHalf: (v: number) => number): Adjustment {
  const { size, values, title } = parseCube(text);
  const h = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) h[i] = toHalf(values[i]);
  const bytes = new Uint8Array(h.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const data = btoa(bin);
  return { type: 'lut', name: title || name, size, data };
}

/** Is de aanpassing (vrijwel) zonder effect? */
export function isIdentity(a: Adjustment, space: SpaceId): boolean {
  const f = adjustFn(a, space);
  for (const c of [
    [0.1, 0.2, 0.3],
    [0.8, 0.5, 0.2],
    [0.5, 0.5, 0.5],
    [0.95, 0.1, 0.7],
  ] as [number, number, number][]) {
    const o = f(c);
    if (o.some((v, i) => Math.abs(v - c[i]) > 1e-4)) return false;
  }
  return true;
}
