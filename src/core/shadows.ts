// Schaduwen: de schaduw (of spiegeling) van een voorwerp terugvinden op de vloer, en er zelf een maken.
import { at, blurPlane, boxOf, growMask, lightness } from './planes';

/**
 * Vergroot een masker met de schaduw of spiegeling die eraan vastzit. De vloer rond de voet van het
 * voorwerp krijgt een vloeiend helderheidsmodel; wat daar duidelijk van afwijkt naar donker en aan het
 * voorwerp vastzit, hoort erbij. `rgb` is w × h × 3 (0..1). Geeft null als er niets bij komt.
 */
export function growShadow(rgb: Float32Array, mask: Uint8Array, w: number, h: number): Uint8Array | null {
  const m = growMask(mask, w, h, 2), b = boxOf(m, w, h);
  if (!b) return null;
  const H = b.y1 - b.y0, W = b.x1 - b.x0, r = Math.round(0.6 * Math.max(H, W * 0.5));
  const top = Math.round(b.y1 - 0.33 * H), X0 = Math.max(0, b.x0 - r), X1 = Math.min(w, b.x1 + r), Y1 = Math.min(h, b.y1 + r);
  let L: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = lightness(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  // het voorwerp zelf mag niet in de vloer uitlopen
  L = blurOutside(L, m, w, h, 1.5);
  const idx: number[] = [];
  for (let y = top; y < Y1; y++) for (let x = X0; x < X1; x++) if (!m[y * w + x]) idx.push(y * w + x);
  if (idx.length < 150) return null;
  const cx = (b.x0 + b.x1) / 2, feat = (q: number) => {
    const u = ((q % w) - cx) / w, v = (Math.floor(q / w) - b.y1) / h;
    return [1, u, v, u * u, v * v, u * v];
  };
  // robuuste kleinste kwadraten: wat donkerder is dan de vloer telt steeds minder mee
  const res = new Float32Array(w * h), wt = new Float32Array(idx.length).fill(1);
  let sigma = 2;
  for (let it = 0; it < 12; it++) {
    const c = solve6(idx, wt, L, feat);
    const keep: number[] = [];
    for (let i = 0; i < idx.length; i++) {
      const f = feat(idx[i]);
      let s = 0;
      for (let k = 0; k < 6; k++) s += f[k] * c[k];
      res[idx[i]] = L[idx[i]] - s;
      if (wt[i] > 0.3) keep.push(res[idx[i]]);
    }
    if (keep.length > 20) {
      const med = median(keep);
      sigma = Math.min(8, Math.max(1.5, 1.48 * median(keep.map((v) => Math.abs(v - med)))));
    }
    for (let i = 0; i < idx.length; i++) {
      const v = res[idx[i]];
      wt[i] = v < 0 ? 1 / (1 + (v / (1.5 * sigma)) ** 4) : 1 / (1 + (v / (4 * sigma)) ** 2);
    }
  }
  const weak = new Uint8Array(w * h);
  for (const q of idx) if (res[q] < -2.4 * sigma) weak[q] = 1;
  // alleen wat aan het voorwerp vastzit; groeien vanaf de rand
  const out = Uint8Array.from(m), start = growMask(m, w, h, 2), stack: number[] = [];
  for (let q = 0; q < w * h; q++) if (weak[q] && start[q]) stack.push(q), (weak[q] = 0);
  let n = 0;
  while (stack.length) {
    const q = stack.pop()!, x = q % w;
    out[q] = 1;
    n++;
    for (const p of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (p >= 0 && p < w * h && weak[p]) (weak[p] = 0), stack.push(p);
  }
  if (n < 0.002 * W * H) return null;
  // gaatjes dicht, en ruim genoeg voor de zachte rand
  return growMask(growMask(growMask(out, w, h, 3), w, h, -3), w, h, 4);
}

function blurOutside(L: Float32Array, m: Uint8Array, w: number, h: number, sigma: number): Float32Array {
  const a = new Float32Array(w * h), k = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) if (!m[i]) (a[i] = L[i]), (k[i] = 1);
  const A = blurPlane(a, w, h, sigma), K = blurPlane(k, w, h, sigma);
  for (let i = 0; i < a.length; i++) A[i] = K[i] > 0.02 ? A[i] / K[i] : L[i];
  return A;
}

function median(v: number[]): number {
  const s = Float32Array.from(v).sort();
  return s[s.length >> 1];
}

function solve6(idx: number[], wt: Float32Array, y: Float32Array, feat: (q: number) => number[]): number[] {
  const n = 6, M = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (let i = 0; i < idx.length; i++) {
    const f = feat(idx[i]), k = wt[i];
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) M[a][b] += k * f[a] * f[b];
      M[a][n] += k * f[a] * y[idx[i]];
    }
  }
  for (let a = 0; a < n; a++) M[a][a] += 1e-6 * idx.length;
  for (let a = 0; a < n; a++) {
    let p = a;
    for (let b = a + 1; b < n; b++) if (Math.abs(M[b][a]) > Math.abs(M[p][a])) p = b;
    [M[a], M[p]] = [M[p], M[a]];
    for (let b = 0; b < n; b++) if (b !== a) {
      const k = M[b][a] / M[a][a];
      for (let c = a; c <= n; c++) M[b][c] -= k * M[a][c];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

export interface Contact {
  /** lijn waar het voorwerp de grond raakt: y = a + b·x */
  a: number;
  b: number;
  /** stuk van die lijn waar het voorwerp echt staat */
  x0: number;
  x1: number;
  /** hoogte van het voorwerp */
  height: number;
}

/** De lijn waarop een voorwerp staat: de langste, vrij vlakke zijde onderaan de omhullende (bij een wagen: van wiel tot wiel). */
export function contactLine(alpha: Float32Array, w: number, h: number): Contact | null {
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = alpha[i] > 0.5 ? 1 : 0;
  const b = boxOf(on, w, h);
  if (!b) return null;
  const H = b.y1 - b.y0, bot = b.y1 - 1, pts: [number, number][] = [];
  for (let x = b.x0; x < b.x1; x++) {
    let y = b.y1 - 1;
    while (y >= b.y0 && !on[y * w + x]) y--;
    if (y < b.y0) continue;
    while (pts.length >= 2) {
      const [p, q] = [pts[pts.length - 2], pts[pts.length - 1]];
      if ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]) < 0) break;
      pts.pop();
    }
    pts.push([x, y]);
  }
  let best: { dx: number; s: number; p: [number, number]; q: [number, number] } | null = null;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i], dx = q[0] - p[0], s = (q[1] - p[1]) / Math.max(1, dx);
    if (Math.abs(s) < 0.6 && Math.max(p[1], q[1]) > bot - 0.3 * H && Math.min(p[1], q[1]) > bot - 0.45 * H && (!best || dx > best.dx)) best = { dx, s, p, q };
  }
  if (!best || best.dx < 0.15 * (b.x1 - b.x0)) return { a: bot, b: 0, x0: b.x0, x1: b.x1 - 1, height: H };
  return { a: best.p[1] - best.s * best.p[0], b: best.s, x0: best.p[0], x1: best.q[0], height: H };
}

export interface ShadowParams {
  /** graden: 0 = naar rechts, 90 = naar de kijker, 180 = naar links, 270 = naar achter */
  angle: number;
  /** 0..1,5 keer de hoogte van het voorwerp */
  length: number;
  /** 0,2..3 */
  soft: number;
  /** 0..1 */
  opacity: number;
}

/** Schaduw (0..1) van een voorwerp op de grond: geworpen schaduw, donker onder het voorwerp en contactschaduw. */
export function castShadow(alpha: Float32Array, w: number, h: number, p: ShadowParams): Float32Array | null {
  const c = contactLine(alpha, w, h);
  if (!c) return null;
  const H = c.height, out = new Float32Array(w * h), t0 = (p.angle * Math.PI) / 180;
  const dx = Math.cos(t0) * p.length, dy = Math.sin(t0) * p.length * 0.45;
  let den = dy - c.b * dx;
  if (Math.abs(den) < 0.02) den = den < 0 ? -0.02 : 0.02;
  // geworpen: hoe verder van de voet, hoe zachter en lichter
  if (p.length > 0.01) {
    const bands: [number, number][] = [[0, 0.12], [0.12, 0.3], [0.3, 0.6], [0.6, 1.2]];
    const band = bands.map(() => new Float32Array(w * h));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = (y - c.a - c.b * x) / den;
      if (t < 0 || t >= 1.2 * H) continue;
      const u = x - t * dx, v = c.a + c.b * u - t;
      if (u < 0 || u > w - 1 || v < 0 || v > h - 1) continue;
      const k = bands.findIndex(([, e]) => t < e * H);
      band[k][y * w + x] = at(alpha, w, h, u, v);
    }
    band.forEach((q, i) => {
      const s = blurPlane(q, w, h, Math.max(0.6, H * 0.008 * p.soft * (1 + 2.5 * i)));
      for (let j = 0; j < s.length; j++) out[j] = Math.max(out[j], s[j] * (1 - 0.17 * i));
    });
  }
  const floor = new Float32Array(w * h), touch = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    const line = c.a + c.b * x;
    if (x >= c.x0 - 0.02 * H && x <= c.x1 + 0.02 * H) for (let y = Math.max(0, Math.ceil(line - 0.2 * H)); y <= Math.min(h - 1, line + 0.012 * H); y++) floor[y * w + x] = 1;
    let y = h - 1;
    while (y >= 0 && alpha[y * w + x] <= 0.5) y--;
    if (y >= 0 && line - y < 0.05 * H) for (let q = Math.max(0, Math.round(y - 0.03 * H)); q <= Math.min(h - 1, y + 0.01 * H + 1); q++) touch[q * w + x] = 1;
  }
  const f = blurPlane(floor, w, h, H * 0.02 * p.soft), t = blurPlane(touch, w, h, Math.max(0.5, H * 0.009 * p.soft));
  for (let i = 0; i < out.length; i++) out[i] = Math.min(0.94, 1 - (1 - out[i] * p.opacity) * (1 - f[i] * p.opacity * 0.95) * (1 - t[i] * Math.min(0.95, p.opacity * 1.2)));
  return out;
}
