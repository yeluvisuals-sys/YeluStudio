// Zelf lampen zetten in een foto: uit een dieptekaart volgt welke kant elk vlak op kijkt, en dus hoeveel
// licht het van een lamp vangt. Alles op een klein raster; het resultaat is een lichtkaart per kleur.
import { blurPlane, fromLinear, toLinear } from './planes';

export interface Lamp {
  /** plaats in de foto, 0..1 */
  x: number;
  y: number;
  /** hoe ver voor de foto: 0 = tussen de dingen op de foto, 1 = ver voor de foto */
  z: number;
  /** 0..5 */
  power: number;
  /** hoe ver het licht reikt, 0,05..1,5 (deel van de lange zijde) */
  reach: number;
  /** sRGB #rrggbb */
  color: string;
}

export interface Scene {
  w: number;
  h: number;
  /** per pixel: normaal (x, y, z) en diepte (groter = dichterbij) */
  n: Float32Array;
  z: Float32Array;
}

/** `depth`: 1 = dichtbij, 0 = ver weg. */
export function makeScene(depth: Float32Array, w: number, h: number, relief = 1): Scene {
  const D = Math.max(w, h), far = 1 / 0.25, near = 1 / 1.25;
  const z = new Float32Array(w * h);
  for (let i = 0; i < z.length; i++) z[i] = (-0.9 * (1 / (0.25 + depth[i]) - near)) / (far - near);
  const s = blurPlane(z, w, h, Math.max(0.8, D / 500));
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), k = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const a = ((s[y * w + Math.min(w - 1, x + 1)] - s[y * w + Math.max(0, x - 1)]) / 2) * D, b = ((s[Math.min(h - 1, y + 1) * w + x] - s[Math.max(0, y - 1) * w + x]) / 2) * D;
    // op de rand tussen dichtbij en ver is er geen echt vlak: daar tellen de buren
    const g = Math.hypot(a, b), c = Math.exp(-((g / 6) ** 2)) + 1e-3;
    gx[i] = a * c;
    gy[i] = b * c;
    k[i] = c;
  }
  const r = Math.max(0.8, D / 400), GX = blurPlane(gx, w, h, r), GY = blurPlane(gy, w, h, r), K = blurPlane(k, w, h, r);
  const n = new Float32Array(w * h * 3), m = 2.2 * relief;
  for (let i = 0; i < z.length; i++) {
    const a = (-GX[i] / K[i]) * m, b = (-GY[i] / K[i]) * m, l = 1 / Math.hypot(a, b, 1);
    n[i * 3] = a * l;
    n[i * 3 + 1] = b * l;
    n[i * 3 + 2] = l;
  }
  return { w, h, n, z: s };
}

const rgbOf = (hex: string) => [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));

/** Lichtkaart (w × h × 3): hoeveel keer lichter elke kleur wordt. `ambient` = wat er van het licht op de foto overblijft. */
export function lightMap(s: Scene, lamps: Lamp[], ambient: number): Float32Array {
  const { w, h, n, z } = s, D = Math.max(w, h), out = new Float32Array(w * h * 3).fill(ambient);
  for (const l of lamps) {
    if (l.power <= 0) continue;
    const c = rgbOf(l.color), m = Math.max(...c, 1e-3), col = c.map((v) => v / m), lx = (l.x * w) / D, ly = (l.y * h) / D, lz = -0.35 + l.z * 1.1, R2 = l.reach * l.reach;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, vx = lx - x / D, vy = ly - y / D, vz = lz - z[i], r2 = vx * vx + vy * vy + vz * vz, q = 1 / Math.sqrt(r2 + 1e-6);
      const nl = Math.min(1, Math.max(0, (vx * n[i * 3] + vy * n[i * 3 + 1] + vz * n[i * 3 + 2]) * q * 0.85 + 0.15));
      const k = (l.power * nl) / Math.sqrt((1 + r2 / R2) ** 3);
      out[i * 3] += k * col[0];
      out[i * 3 + 1] += k * col[1];
      out[i * 3 + 2] += k * col[2];
    }
  }
  return out;
}

/** Belicht één kleur (zoals bewaard) met een waarde uit de lichtkaart; heel licht loopt zacht dicht in plaats van uit te branden. */
export function litColor(r: number, g: number, b: number, lr: number, lg: number, lb: number): [number, number, number] {
  let x = toLinear(r) * lr, y = toLinear(g) * lg, z = toLinear(b) * lb;
  const m = Math.max(x, y, z);
  if (m > 0.7) {
    const k = (0.7 + 0.3 * (1 - Math.exp(-(m - 0.7) / 0.3))) / m;
    x *= k;
    y *= k;
    z *= k;
  }
  return [fromLinear(x), fromLinear(y), fromLinear(z)];
}
