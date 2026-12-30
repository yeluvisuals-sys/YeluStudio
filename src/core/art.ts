// Kleurverlopen met vorm (zijde, golven, vloeibaar, gloed ...), met of zonder ruis: instellingen,
// stijlen en kleurenpaletten. De vormen zelf rekent de videokaart uit (renderer/gpu/art.ts).
import { convertColor, hexToRgb, rgbToHex } from './color';
import type { SpaceId } from '../shared/api';

export type ArtLook = 'silk' | 'wave' | 'melt' | 'glow' | 'lines' | 'soft' | 'swirl' | 'mesh' | 'glass';

export interface ArtFill {
  type: 'fillArt';
  look: ArtLook;
  /** 2 tot 6 kleuren in sRGB, van donker (diepte) naar licht (glans) */
  colors: string[];
  /** elk getal geeft een andere vorm */
  seed: number;
  /** graden */
  angle: number;
  /** % */
  scale: number;
  /** midden in % van de foto */
  x: number;
  y: number;
  /** vervorming 0..100 */
  warp: number;
  /** zachtheid 0..100; 50 = zoals de stijl bedoeld is */
  soft: number;
  /** met of zonder ruis; de sterkte blijft bewaard als je de ruis even uitzet */
  noise: boolean;
  /** sterkte van de ruis 0..100 */
  grain: number;
  /** korrelgrootte 1..10 */
  grainSize: number;
  grainColor: boolean;
}

/** De nummers (volgorde) komen terug in de shader: alleen achteraan toevoegen. */
export const ART_LOOKS: { id: ArtLook; nl: string; en: string; set: Pick<ArtFill, 'angle' | 'scale' | 'warp' | 'soft'> }[] = [
  { id: 'silk', nl: 'Zijde', en: 'Silk folds', set: { angle: -30, scale: 100, warp: 50, soft: 50 } },
  { id: 'wave', nl: 'Golven', en: 'Gradient waves', set: { angle: 0, scale: 100, warp: 50, soft: 50 } },
  { id: 'melt', nl: 'Vloeibaar', en: 'Liquify', set: { angle: 0, scale: 100, warp: 50, soft: 50 } },
  { id: 'glow', nl: 'Gloed', en: 'Radial glow', set: { angle: 0, scale: 100, warp: 40, soft: 50 } },
  { id: 'lines', nl: 'Lagen', en: 'Contour bands', set: { angle: 20, scale: 100, warp: 50, soft: 50 } },
  { id: 'soft', nl: 'Zacht', en: 'Soft linear', set: { angle: 60, scale: 100, warp: 25, soft: 50 } },
  { id: 'swirl', nl: 'Draai', en: 'Angle swirl', set: { angle: 0, scale: 100, warp: 40, soft: 50 } },
  { id: 'mesh', nl: 'Kleurvlekken', en: 'Mesh gradient', set: { angle: 0, scale: 100, warp: 50, soft: 50 } },
  { id: 'glass', nl: 'Ribbelglas', en: 'Fluted glass', set: { angle: 0, scale: 100, warp: 50, soft: 50 } },
];

export const ART_PALETTES: { nl: string; en: string; colors: string[] }[] = [
  { nl: 'Neonroze', en: 'Neon pink', colors: ['#0d0714', '#2b1a3e', '#a31651', '#ff4d6d', '#ffe3ea'] },
  { nl: 'Hitte', en: 'Heat', colors: ['#050308', '#2a1a8c', '#e0261b', '#ff9a1f', '#fff3c4'] },
  { nl: 'Zonsondergang', en: 'Sunset', colors: ['#1b0b2e', '#7a1f5c', '#f0543c', '#ffb347', '#ffe9b8'] },
  { nl: 'Oceaan', en: 'Ocean', colors: ['#04102b', '#0b3c8c', '#1590c9', '#4fe0c8', '#e6fff6'] },
  { nl: 'Aurora', en: 'Aurora', colors: ['#07111f', '#0f5e5a', '#34d399', '#a78bfa', '#f0e9ff'] },
  { nl: 'Paars', en: 'Violet', colors: ['#0c0620', '#3b1a9e', '#7c4dff', '#d58cff', '#fdeaff'] },
  { nl: 'Oranje', en: 'Orange glow', colors: ['#000000', '#5a1500', '#e8500a', '#ffa41b', '#ffe25c'] },
  { nl: 'Zilver', en: 'Silver', colors: ['#060607', '#34363b', '#8e9299', '#d9dce1', '#ffffff'] },
  { nl: 'Elektrisch', en: 'Electric', colors: ['#030014', '#1b1bff', '#00b3ff', '#8dfff2'] },
  { nl: 'Woud', en: 'Forest', colors: ['#06120c', '#14532d', '#4d9f4a', '#c9e265', '#fbffe0'] },
  { nl: 'Pastel', en: 'Pastel', colors: ['#a9c7ff', '#d5c2ff', '#ffc9de', '#ffe3c2', '#fffaf0'] },
  { nl: 'Zand', en: 'Sand', colors: ['#3a2a20', '#8a6246', '#cda07a', '#ecd6bd', '#fbf5ec'] },
];

export const MAX_ART_COLORS = 6;
export const lookNumber = (l: ArtLook) => Math.max(0, ART_LOOKS.findIndex((x) => x.id === l));

export const defaultArt = (look: ArtLook = 'silk'): ArtFill => ({
  type: 'fillArt', look, colors: [...ART_PALETTES[0].colors], seed: 1, x: 50, y: 50, noise: true, grain: 20, grainSize: 1, grainColor: false,
  ...ART_LOOKS[lookNumber(look)].set,
});

/** Een andere stijl met haar eigen vorm; kleuren en ruis blijven zoals ze waren. */
export const withLook = (a: ArtFill, look: ArtLook): ArtFill => ({ ...a, look, x: 50, y: 50, ...ART_LOOKS[lookNumber(look)].set });

/** "Verras me": andere vorm en ander palet. De ruis blijft zoals gekozen. */
export function surprise(a: ArtFill, rnd: () => number = Math.random): ArtFill {
  const pick = <T,>(l: T[]) => l[Math.min(l.length - 1, Math.floor(rnd() * l.length))];
  const look = pick(ART_LOOKS.filter((l) => l.id !== a.look));
  const pal = pick(ART_PALETTES.filter((p) => p.colors.join() !== a.colors.join()));
  const about = (v: number, d: number) => Math.round(v + (rnd() * 2 - 1) * d);
  return {
    ...withLook(a, look.id), colors: [...pal.colors], seed: 1 + Math.floor(rnd() * 9999),
    angle: about(look.set.angle, 40), scale: about(100, 25), warp: about(look.set.warp, 20),
  };
}

type V3 = [number, number, number];
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const enc = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
function toOklab(hex: string): V3 {
  const [r, g, b] = hexToRgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: V3): V3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => enc(Math.min(1, Math.max(0, v)))) as V3;
}

/** De kleuren als vloeiende tabel (RGBA). Gemengd in Oklab: geen grauwe tinten tussen twee felle kleuren. */
export function artRamp(colors: string[], space: SpaceId, n = 1024): Float32Array {
  const c = (colors.length > 1 ? colors : [colors[0] ?? '#000000', colors[0] ?? '#000000']).map(toOklab), k = c.length - 1;
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * k, j = Math.min(k - 1, Math.floor(t)), f = t - j;
    const p1 = c[j], p2 = c[j + 1], p0 = c[Math.max(0, j - 1)], p3 = c[Math.min(k, j + 2)];
    // vloeiende lijn door de kleuren (Catmull-Rom), binnen de twee buren gehouden zodat niets doorschiet
    const v = [0, 1, 2].map((q) => {
      const y = 0.5 * (2 * p1[q] + (p2[q] - p0[q]) * f + (2 * p0[q] - 5 * p1[q] + 4 * p2[q] - p3[q]) * f * f + (3 * p1[q] - p0[q] - 3 * p2[q] + p3[q]) * f ** 3);
      return Math.min(Math.max(p1[q], p2[q]), Math.max(Math.min(p1[q], p2[q]), y));
    }) as V3;
    out.set([...convertColor(fromOklab(v), 'srgb', space), 1], i * 4);
  }
  return out;
}

/** Vijf kleuren uit een klein beeld (sRGB, RGBA 0..1), van donker naar licht. */
export function paletteFrom(px: ArrayLike<number>, n = 5): string[] | null {
  const pts: { lab: V3 }[] = [];
  const step = Math.max(1, Math.floor(px.length / 4 / 6000));
  for (let i = 0; i < px.length; i += 4 * step) {
    if (px[i + 3] < 0.5) continue;
    pts.push({ lab: toOklab(rgbToHex([0, 1, 2].map((k) => Math.min(1, Math.max(0, px[i + k]))) as V3)) });
  }
  if (!pts.length) return null;
  // groepen van gelijkende kleuren; felle kleuren wegen zwaarder, anders wint het grijs
  pts.sort((a, b) => a.lab[0] - b.lab[0]);
  let c = Array.from({ length: n }, (_, i) => [...pts[Math.min(pts.length - 1, Math.round(((i + 0.5) / n) * pts.length))].lab] as V3);
  for (let r = 0; r < 12; r++) {
    const s = c.map(() => [0, 0, 0, 0]);
    for (const { lab } of pts) {
      let best = 0, bd = Infinity;
      c.forEach((q, k) => {
        const d = (q[0] - lab[0]) ** 2 + 2 * ((q[1] - lab[1]) ** 2 + (q[2] - lab[2]) ** 2);
        if (d < bd) { bd = d; best = k; }
      });
      const w = 0.05 + Math.hypot(lab[1], lab[2]);
      s[best][0] += lab[0] * w; s[best][1] += lab[1] * w; s[best][2] += lab[2] * w; s[best][3] += w;
    }
    c = c.map((q, k) => (s[k][3] ? ([s[k][0] / s[k][3], s[k][1] / s[k][3], s[k][2] / s[k][3]] as V3) : q));
  }
  // bijna dezelfde kleur telt één keer; een effen beeld krijgt er een donkere tint bij
  const out = c.sort((a, b) => a[0] - b[0]).filter((q, i, l) => !l.slice(0, i).some((x) => Math.hypot(x[0] - q[0], x[1] - q[1], x[2] - q[2]) < 0.03));
  if (out.length < 2) out.unshift([out[0][0] * 0.4, out[0][1] * 0.6, out[0][2] * 0.6]);
  return out.map((q) => rgbToHex(fromOklab(q)));
}
