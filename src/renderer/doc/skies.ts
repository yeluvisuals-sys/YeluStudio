// Ingebouwde luchten (zelf berekend, geen foto's van derden): kleurverloop plus wolken uit ruis.
import { convertColor } from '../../core/color';
import { toHalf } from '../../core/half';

type RGB = [number, number, number];
export interface SkyPreset {
  id: string;
  nl: string;
  en: string;
  /** verloop van boven (0) naar de horizon (1), sRGB */
  stops: [number, RGB][];
  /** hoeveel wolken (0 = geen, 1 = dicht) */
  clouds: number;
  cloudColor: RGB;
  /** schaduwkant van de wolken */
  cloudShade: RGB;
}

export const SKY_PRESETS: SkyPreset[] = [
  { id: 'clear', nl: 'Helder blauw', en: 'Clear Blue', stops: [[0, [0.16, 0.36, 0.72]], [0.6, [0.38, 0.6, 0.88]], [1, [0.75, 0.86, 0.96]]], clouds: 0, cloudColor: [1, 1, 1], cloudShade: [0.8, 0.84, 0.9] },
  { id: 'fair', nl: 'Blauw met stapelwolken', en: 'Fair Weather Clouds', stops: [[0, [0.18, 0.4, 0.76]], [0.65, [0.42, 0.63, 0.9]], [1, [0.78, 0.88, 0.97]]], clouds: 0.42, cloudColor: [1, 1, 1], cloudShade: [0.72, 0.76, 0.84] },
  { id: 'golden', nl: 'Gouden uur', en: 'Golden Hour', stops: [[0, [0.3, 0.45, 0.72]], [0.55, [0.7, 0.68, 0.7]], [0.85, [0.98, 0.78, 0.5]], [1, [1, 0.86, 0.6]]], clouds: 0.3, cloudColor: [1, 0.88, 0.7], cloudShade: [0.78, 0.6, 0.55] },
  { id: 'sunset', nl: 'Zonsondergang', en: 'Sunset', stops: [[0, [0.14, 0.16, 0.38]], [0.4, [0.55, 0.3, 0.45]], [0.75, [0.98, 0.5, 0.3]], [1, [1, 0.75, 0.35]]], clouds: 0.38, cloudColor: [1, 0.62, 0.42], cloudShade: [0.42, 0.24, 0.36] },
  { id: 'dusk', nl: 'Blauw uur (avond)', en: 'Blue Hour', stops: [[0, [0.05, 0.08, 0.25]], [0.35, [0.16, 0.18, 0.42]], [0.62, [0.45, 0.32, 0.52]], [0.82, [0.9, 0.5, 0.42]], [1, [1, 0.72, 0.4]]], clouds: 0, cloudColor: [0.7, 0.55, 0.65], cloudShade: [0.2, 0.18, 0.32] },
  { id: 'overcast', nl: 'Zacht bewolkt', en: 'Soft Overcast', stops: [[0, [0.62, 0.66, 0.72]], [1, [0.86, 0.88, 0.9]]], clouds: 0.75, cloudColor: [0.93, 0.94, 0.95], cloudShade: [0.66, 0.68, 0.72] },
  { id: 'dramatic', nl: 'Dramatisch', en: 'Dramatic', stops: [[0, [0.1, 0.16, 0.3]], [0.6, [0.3, 0.4, 0.55]], [1, [0.7, 0.74, 0.78]]], clouds: 0.6, cloudColor: [0.95, 0.95, 0.96], cloudShade: [0.2, 0.22, 0.28] },
];

// waardenruis met vloeiende interpolatie, herhaalbaar via een vaste tabel
const PERM = (() => {
  let s = 1234567;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (s * 1103515245 + 12345) >>> 0;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return new Uint8Array([...p, ...p]);
})();
const hash = (x: number, y: number) => PERM[(PERM[x & 255] + y) & 511] / 255;
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = smooth(x - xi), yf = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
function fbm(x: number, y: number) {
  let v = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 6; o++) {
    v += amp * noise(x * f, y * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return v;
}

/** Een lucht als halve floats (RGBA), in de werkruimte `space`. */
export function renderSky(p: SkyPreset, space: Parameters<typeof convertColor>[2], w = 2048, h = 1024): { px: Uint16Array; w: number; h: number } {
  const px = new Uint16Array(w * h * 4);
  const one = toHalf(1);
  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    let i = 0;
    while (i < p.stops.length - 2 && t > p.stops[i + 1][0]) i++;
    const [t0, a] = p.stops[i], [t1, b] = p.stops[i + 1];
    const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    const base: RGB = [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * k) as RGB;
    // perspectief: wolken worden kleiner en platter naar de horizon
    const persp = 1 / (0.25 + 0.75 * (1 - t) + 0.05);
    for (let x = 0; x < w; x++) {
      let c = base;
      if (p.clouds > 0) {
        const u = (x / w) * 3 * persp, v = (t * 6 + 1) * persp * 0.9;
        const n = fbm(u, v);
        const cover = Math.min(1, Math.max(0, (n - (1 - p.clouds) * 0.75 - 0.2) * 3.2));
        if (cover > 0) {
          const shade = Math.min(1, Math.max(0, (fbm(u + 0.07, v + 0.11) - n) * 6 + 0.5));
          const cc: RGB = [0, 1, 2].map((j) => p.cloudColor[j] * (1 - shade * 0.6) + p.cloudShade[j] * shade * 0.6) as RGB;
          c = [0, 1, 2].map((j) => base[j] * (1 - cover) + cc[j] * cover) as RGB;
        }
      }
      const o = (y * w + x) * 4;
      const cs = space !== 'srgb' ? convertColor(c, 'srgb', space) : c;
      px[o] = toHalf(cs[0]);
      px[o + 1] = toHalf(cs[1]);
      px[o + 2] = toHalf(cs[2]);
      px[o + 3] = one;
    }
  }
  return { px, w, h };
}
