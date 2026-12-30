// Contouren (Contour): een kromme die bepaalt hoe een effect van een laagstijl van binnen naar buiten verloopt.
// De ingebouwde vormen zijn gemeten aan die van Photoshop. Een eigen contour gaat als punten mee in de laagstijl.

/** Punt: plaats, waarde (0..1) en of de kromme er een hoek maakt in plaats van vloeiend door te lopen. */
export type ContourPt = [number, number] | [number, number, boolean];
export interface CustomContour {
  name: string;
  pts: ContourPt[];
}
/** De naam van een ingebouwde contour, of een eigen kromme. */
export type Contour = string | CustomContour;

interface ContourDef {
  id: string;
  nl: string;
  en: string;
  pts: ContourPt[];
}

export const CONTOURS: ContourDef[] = [
  { id: 'linear', nl: 'Recht', en: 'Linear', pts: [[0, 0], [1, 1]] },
  { id: 'cone', nl: 'Kegel', en: 'Cone', pts: [[0, 0], [0.5, 1], [1, 0]] },
  { id: 'coneInv', nl: 'Kegel, omgekeerd', en: 'Cone - Inverted', pts: [[0, 1], [0.5, 0], [1, 1]] },
  { id: 'coveDeep', nl: 'Holle kant, diep', en: 'Cove - Deep', pts: [[0, 0.258], [0.25, 0.281], [0.41, 0.312], [0.565, 0.426], [0.69, 0.665], [0.77, 0.987], [0.8, 1, true], [1, 1]] },
  { id: 'coveShallow', nl: 'Holle kant, ondiep', en: 'Cove - Shallow', pts: [[0, 0], [0.016, 0.477, true], [0.172, 0.57], [0.33, 0.717], [0.523, 1, true], [1, 1]] },
  { id: 'gaussian', nl: 'Zacht begin en eind', en: 'Gaussian', pts: [[0, 0], [0.314, 0.254], [0.361, 0.363], [0.706, 0.893], [1, 1]] },
  { id: 'halfRound', nl: 'Halfrond', en: 'Half Round', pts: [[0, 0], [0.047, 0.121], [0.737, 0.931], [1, 1]] },
  { id: 'ring', nl: 'Ring', en: 'Ring', pts: [[0, 0], [0.141, 0.482], [0.22, 0.81], [0.314, 0.998], [0.361, 0.962], [0.518, 0.484], [0.565, 0.302], [0.659, 0.065], [0.72, 0.02], [0.784, 0.093], [0.878, 0.405], [1, 1]] },
  { id: 'ringDouble', nl: 'Dubbele ring', en: 'Ring - Double', pts: [[0, 0], [0.128, 0.29], [0.25, 0.861], [0.375, 0.733], [0.5, 0], [0.628, 0.685], [0.75, 0.792], [0.875, 0.005], [1, 1]] },
  { id: 'rolling', nl: 'Glooiend omlaag', en: 'Rolling Slope - Descending', pts: [[0, 1], [0.047, 0.85], [0.141, 0.539], [0.24, 0.365], [0.33, 0.376], [0.48, 0.535], [0.627, 0.615], [0.74, 0.563], [0.863, 0.329], [0.957, 0.083], [1, 0]] },
  { id: 'steps', nl: 'Trapjes', en: 'Rounded Steps', pts: [[0, 0.234], [0.094, 0.43], [0.188, 0.485], [0.235, 0.493], [0.377, 0.703], [0.471, 0.732], [0.58, 0.91], [0.722, 0.984], [0.88, 0.892], [1, 1]] },
  { id: 'sawtooth', nl: 'Zaagtand', en: 'Sawtooth 1', pts: [[0, 0], [0.235, 0.441], [0.266, 0.485], [0.329, 0.358], [0.423, 0.16], [0.496, 0.04], [0.549, 0.104], [0.706, 0.401], [0.758, 0.46], [0.86, 0.29], [1, 0]] },
];

export const CONTOUR_N = 1024;
const named = new Map<string, Float32Array>();
const own = new WeakMap<object, Float32Array>();

export const contourPoints = (c: Contour | undefined): ContourPt[] => (c && typeof c === 'object' ? c.pts : (CONTOURS.find((x) => x.id === c) ?? CONTOURS[0]).pts);
export const contourName = (c: Contour | undefined) => (c && typeof c === 'object' ? c.name : (CONTOURS.find((x) => x.id === c) ?? CONTOURS[0]).nl);
/** Doet deze contour niets? */
export const isLinear = (c: Contour | undefined) => !contourTable(c);

/** Natuurlijke kubische kromme door de punten (zonder hoeken): tweede afgeleiden per punt. */
function spline(p: ContourPt[]): number[] {
  const n = p.length, m = new Array<number>(n).fill(0);
  if (n < 3) return m;
  const c = new Array<number>(n).fill(0), d = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = p[i][0] - p[i - 1][0], h1 = p[i + 1][0] - p[i][0];
    const r = 6 * ((p[i + 1][1] - p[i][1]) / h1 - (p[i][1] - p[i - 1][1]) / h0);
    const w = 2 * (h0 + h1) - h0 * c[i - 1];
    c[i] = h1 / w;
    d[i] = (r - h0 * d[i - 1]) / w;
  }
  for (let i = n - 2; i > 0; i--) m[i] = d[i] - c[i] * m[i + 1];
  return m;
}

/** De kromme door deze punten als tabel van `n` + 1 waarden, begrensd op 0..1. */
export function curveTable(pts: ContourPt[], n = CONTOUR_N): Float32Array {
  const p: ContourPt[] = [];
  for (const q of [...pts].sort((a, b) => a[0] - b[0])) if (!p.length || q[0] - p[p.length - 1][0] > 1e-4) p.push(q);
  const out = new Float32Array(n + 1);
  if (!p.length) return out;
  // elk stuk tussen twee hoeken is een eigen kromme
  const segs: { p: ContourPt[]; m: number[] }[] = [];
  let from = 0;
  for (let i = 1; i < p.length; i++)
    if (i === p.length - 1 || p[i][2]) {
      const s = p.slice(from, i + 1);
      segs.push({ p: s, m: spline(s) });
      from = i;
    }
  let s = 0, k = 0;
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    if (x <= p[0][0] || p.length === 1) out[i] = p[0][1];
    else if (x >= p[p.length - 1][0]) out[i] = p[p.length - 1][1];
    else {
      while (s < segs.length - 1 && x > segs[s].p[segs[s].p.length - 1][0]) {
        s++;
        k = 0;
      }
      const g = segs[s];
      while (k < g.p.length - 2 && x > g.p[k + 1][0]) k++;
      const h = g.p[k + 1][0] - g.p[k][0], b = (x - g.p[k][0]) / h, a = 1 - b;
      out[i] = a * g.p[k][1] + b * g.p[k + 1][1] + (((a ** 3 - a) * g.m[k] + (b ** 3 - b) * g.m[k + 1]) * h * h) / 6;
    }
    out[i] = Math.min(1, Math.max(0, out[i]));
  }
  return out;
}

/** De contour als tabel van CONTOUR_N + 1 waarden; null = recht (doet niets). */
export function contourTable(c: Contour | undefined): Float32Array | null {
  if (!c || c === 'linear') return null;
  if (typeof c === 'object') {
    const p = c.pts;
    if (p.length < 2 || (p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 1 && p[1][1] === 1)) return null;
    let t = own.get(c);
    if (!t) own.set(c, (t = curveTable(p)));
    return t;
  }
  const hit = named.get(c);
  if (hit) return hit;
  const def = CONTOURS.find((x) => x.id === c);
  if (!def) return null;
  const t = curveTable(def.pts);
  named.set(c, t);
  return t;
}

/** De waarde van de tabel op 0..1, met tussenwaarden. */
export function contourAt(t: Float32Array, v: number): number {
  const x = (v <= 0 ? 0 : v >= 1 ? 1 : v) * CONTOUR_N, i = Math.min(CONTOUR_N - 1, x | 0);
  return t[i] + (t[i + 1] - t[i]) * (x - i);
}

/** Lopende som van een tabel: daarmee is het gemiddelde over een stuk van de kromme direct te nemen. */
function sums(t: Float32Array): Float64Array {
  const s = new Float64Array(t.length + 1);
  for (let i = 0; i < t.length; i++) s[i + 1] = s[i] + t[i];
  return s;
}

/**
 * Past een contour toe op alle waarden (0..1), ter plaatse. Met `smooth` (de breedte van het beeld) telt per
 * pixel het hele stuk van de kromme dat binnen die pixel valt: zo krijgen steile contouren gladde randen.
 */
export function applyTable(a: Float32Array, t: Float32Array, keepZero = false, smooth = 0) {
  if (!smooth) {
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (keepZero && v <= 0) continue; // buiten het bereik van het effect komt er niets bij
      a[i] = contourAt(t, v);
    }
    return;
  }
  const w = smooth, s = sums(t), src = a.map((v) => (v < 0 ? 0 : v > 1 ? 1 : v));
  for (let i = 0; i < a.length; i++) {
    const v = src[i];
    if (keepZero && v <= 0) continue; // buiten het bereik van het effect komt er niets bij
    const x = i % w;
    const l = x ? src[i - 1] : v, r = x < w - 1 ? src[i + 1] : v, u = i >= w ? src[i - w] : v, d = i + w < a.length ? src[i + w] : v;
    // half verschil met de buren aan beide kanten
    const half = Math.min(0.5, Math.max(Math.abs(r - l), Math.abs(d - u)) / 4);
    if (half * CONTOUR_N < 1) {
      a[i] = contourAt(t, v);
      continue;
    }
    const lo = Math.max(0, Math.round((v - half) * CONTOUR_N)), hi = Math.min(CONTOUR_N, Math.round((v + half) * CONTOUR_N));
    a[i] = (s[hi + 1] - s[lo]) / (hi + 1 - lo);
  }
}

export function applyContour(a: Float32Array, c: Contour | undefined, keepZero = false, smooth = 0) {
  const t = contourTable(c);
  if (t) applyTable(a, t, keepZero, smooth);
}
