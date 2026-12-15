// Overvloeimodi. De WGSL-versie in renderer/gpu/shaders.ts volgt exact deze formules;
// deze TypeScript-versie dient als referentie voor de automatische tests.

export type BlendMode =
  | 'normal' | 'dissolve'
  | 'darken' | 'multiply' | 'colorBurn' | 'linearBurn' | 'darkerColor'
  | 'lighten' | 'screen' | 'colorDodge' | 'linearDodge' | 'lighterColor'
  | 'overlay' | 'softLight' | 'hardLight' | 'vividLight' | 'linearLight' | 'pinLight' | 'hardMix'
  | 'difference' | 'exclusion' | 'subtract' | 'divide'
  | 'hue' | 'saturation' | 'color' | 'luminosity';

export interface BlendInfo {
  id: BlendMode;
  code: number;
  nl: string;
  en: string;
}

// Groepen worden in de keuzelijst door een scheidingslijn gescheiden.
export const BLEND_GROUPS: BlendInfo[][] = [
  [
    { id: 'normal', code: 0, nl: 'Normaal', en: 'Normal' },
    { id: 'dissolve', code: 1, nl: 'Verspreiden', en: 'Dissolve' },
  ],
  [
    { id: 'darken', code: 2, nl: 'Donkerder', en: 'Darken' },
    { id: 'multiply', code: 3, nl: 'Vermenigvuldigen', en: 'Multiply' },
    { id: 'colorBurn', code: 4, nl: 'Kleur doordrukken', en: 'Color Burn' },
    { id: 'linearBurn', code: 5, nl: 'Lineair doordrukken', en: 'Linear Burn' },
    { id: 'darkerColor', code: 6, nl: 'Donkerdere kleur', en: 'Darker Color' },
  ],
  [
    { id: 'lighten', code: 7, nl: 'Lichter', en: 'Lighten' },
    { id: 'screen', code: 8, nl: 'Bleken', en: 'Screen' },
    { id: 'colorDodge', code: 9, nl: 'Kleur tegenhouden', en: 'Color Dodge' },
    { id: 'linearDodge', code: 10, nl: 'Lineair tegenhouden (toevoegen)', en: 'Linear Dodge (Add)' },
    { id: 'lighterColor', code: 11, nl: 'Lichtere kleur', en: 'Lighter Color' },
  ],
  [
    { id: 'overlay', code: 12, nl: 'Bedekken', en: 'Overlay' },
    { id: 'softLight', code: 13, nl: 'Zacht licht', en: 'Soft Light' },
    { id: 'hardLight', code: 14, nl: 'Fel licht', en: 'Hard Light' },
    { id: 'vividLight', code: 15, nl: 'Levendig licht', en: 'Vivid Light' },
    { id: 'linearLight', code: 16, nl: 'Lineair licht', en: 'Linear Light' },
    { id: 'pinLight', code: 17, nl: 'Puntlicht', en: 'Pin Light' },
    { id: 'hardMix', code: 18, nl: 'Harde mix', en: 'Hard Mix' },
  ],
  [
    { id: 'difference', code: 19, nl: 'Verschil', en: 'Difference' },
    { id: 'exclusion', code: 20, nl: 'Uitsluiting', en: 'Exclusion' },
    { id: 'subtract', code: 21, nl: 'Aftrekken', en: 'Subtract' },
    { id: 'divide', code: 22, nl: 'Delen', en: 'Divide' },
  ],
  [
    { id: 'hue', code: 23, nl: 'Kleurtoon', en: 'Hue' },
    { id: 'saturation', code: 24, nl: 'Verzadiging', en: 'Saturation' },
    { id: 'color', code: 25, nl: 'Kleur', en: 'Color' },
    { id: 'luminosity', code: 26, nl: 'Lichtsterkte', en: 'Luminosity' },
  ],
];

export const BLEND_MODES: BlendInfo[] = BLEND_GROUPS.flat();
export const BLEND_BY_ID: Record<BlendMode, BlendInfo> = Object.fromEntries(BLEND_MODES.map((b) => [b.id, b])) as any;

type V3 = [number, number, number];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lum = (c: V3) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

function clipColor(c: V3): V3 {
  const l = lum(c);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  let r: V3 = [...c];
  if (n < 0) r = r.map((v) => l + ((v - l) * l) / Math.max(l - n, 1e-6)) as V3;
  if (x > 1) r = r.map((v) => l + ((v - l) * (1 - l)) / Math.max(x - l, 1e-6)) as V3;
  return r;
}
function setLum(c: V3, l: number): V3 {
  const d = l - lum(c);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
}
const sat = (c: V3) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function setSat(c: V3, s: number): V3 {
  const mx = Math.max(c[0], c[1], c[2]);
  const mn = Math.min(c[0], c[1], c[2]);
  if (mx - mn < 1e-6) return [0, 0, 0];
  return c.map((v) => ((v - mn) * s) / (mx - mn)) as V3;
}

function sep(mode: BlendMode, b: number, s: number): number {
  switch (mode) {
    case 'darken': return Math.min(b, s);
    case 'multiply': return b * s;
    case 'colorBurn': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'linearBurn': return Math.max(0, b + s - 1);
    case 'lighten': return Math.max(b, s);
    case 'screen': return b + s - b * s;
    case 'colorDodge': return b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'linearDodge': return Math.min(1, b + s);
    case 'overlay': return sep('hardLight', s, b);
    case 'softLight': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'hardLight': return s <= 0.5 ? b * 2 * s : sep('screen', b, 2 * s - 1);
    case 'vividLight': return s <= 0.5 ? sep('colorBurn', b, 2 * s) : sep('colorDodge', b, 2 * s - 1);
    case 'linearLight': return clamp01(b + 2 * s - 1);
    case 'pinLight': return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case 'hardMix': return b + s >= 1 ? 1 : 0;
    case 'difference': return Math.abs(b - s);
    case 'exclusion': return b + s - 2 * b * s;
    case 'subtract': return Math.max(0, b - s);
    case 'divide': return s <= 0 ? (b > 0 ? 1 : 0) : Math.min(1, b / s);
    default: return s;
  }
}

/** De mengfunctie B(Cb, Cs) uit de W3C-compositingspecificatie, met de extra Photoshop-modi. */
export function blendColor(mode: BlendMode, cb: V3, cs: V3): V3 {
  if (mode === 'normal' || mode === 'dissolve') return [...cs];
  const b = cb.map(clamp01) as V3;
  const s = cs.map(clamp01) as V3;
  switch (mode) {
    case 'darkerColor': return lum(s) < lum(b) ? s : b;
    case 'lighterColor': return lum(s) > lum(b) ? s : b;
    case 'hue': return setLum(setSat(s, sat(b)), lum(b));
    case 'saturation': return setLum(setSat(b, sat(s)), lum(b));
    case 'color': return setLum(s, lum(b));
    case 'luminosity': return setLum(b, lum(s));
    default: return [sep(mode, b[0], s[0]), sep(mode, b[1], s[1]), sep(mode, b[2], s[2])];
  }
}

/** Bron (Cs, as) over achtergrond (Cb, ab), niet-voorvermenigvuldigd. */
export function composite(mode: BlendMode, cb: V3, ab: number, cs: V3, as: number): { c: V3; a: number } {
  const ao = as + ab * (1 - as);
  if (ao <= 0) return { c: [0, 0, 0], a: 0 };
  const bl = blendColor(mode, cb, cs);
  const c = [0, 1, 2].map((i) => {
    const mixed = (1 - ab) * cs[i] + ab * bl[i];
    return (as * mixed + ab * cb[i] * (1 - as)) / ao;
  }) as V3;
  return { c, a: ao };
}
