// Contouren (Contour): een kromme die bepaalt hoe een effect van een laagstijl van binnen naar buiten verloopt.
type Pts = [number, number][];
interface ContourDef {
  id: string;
  nl: string;
  en: string;
  pts: Pts;
  /** rechte stukken in plaats van een vloeiende kromme */
  sharp?: boolean;
}

export const CONTOURS: ContourDef[] = [
  { id: 'linear', nl: 'Recht', en: 'Linear', pts: [[0, 0], [1, 1]], sharp: true },
  { id: 'cone', nl: 'Kegel', en: 'Cone', pts: [[0, 0], [0.5, 1], [1, 0]], sharp: true },
  { id: 'coneInv', nl: 'Kegel, omgekeerd', en: 'Cone - Inverted', pts: [[0, 1], [0.5, 0], [1, 1]], sharp: true },
  { id: 'coveDeep', nl: 'Holle kant, diep', en: 'Cove - Deep', pts: [[0, 0], [0.35, 0.03], [0.7, 0.2], [0.9, 0.55], [1, 1]] },
  { id: 'halfRound', nl: 'Halfrond', en: 'Half Round', pts: [[0, 0], [0.1, 0.44], [0.3, 0.72], [0.6, 0.92], [1, 1]] },
  { id: 'gaussian', nl: 'Zacht begin en eind', en: 'Gaussian', pts: [[0, 0], [0.25, 0.08], [0.5, 0.5], [0.75, 0.92], [1, 1]] },
  { id: 'ring', nl: 'Ring', en: 'Ring', pts: [[0, 0], [0.45, 0.05], [0.7, 1], [0.95, 0.05], [1, 0]] },
  { id: 'ringDouble', nl: 'Dubbele ring', en: 'Ring - Double', pts: [[0, 0], [0.22, 1], [0.45, 0.02], [0.72, 1], [0.95, 0.05], [1, 0]] },
  { id: 'steps', nl: 'Trapjes', en: 'Rounded Steps', pts: [[0, 0], [0.06, 0.25], [0.25, 0.25], [0.31, 0.5], [0.5, 0.5], [0.56, 0.75], [0.75, 0.75], [0.81, 1], [1, 1]], sharp: true },
  { id: 'sawtooth', nl: 'Zaagtand', en: 'Sawtooth', pts: [[0, 0], [0.33, 1], [0.34, 0], [0.66, 1], [0.67, 0], [1, 1]], sharp: true },
];

export const CONTOUR_N = 1024;
const cache = new Map<string, Float32Array>();

/** De contour als tabel van CONTOUR_N + 1 waarden; null = recht (doet niets). */
export function contourTable(id: string | undefined): Float32Array | null {
  if (!id || id === 'linear') return null;
  const hit = cache.get(id);
  if (hit) return hit;
  const c = CONTOURS.find((x) => x.id === id);
  if (!c) return null;
  const p = c.pts, n = p.length;
  // hellingen per punt (monotoon: geen doorschieten)
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const m = p.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  const out = new Float32Array(CONTOUR_N + 1);
  let k = 0;
  for (let i = 0; i <= CONTOUR_N; i++) {
    const x = i / CONTOUR_N;
    while (k < n - 2 && x > p[k + 1][0]) k++;
    const h = p[k + 1][0] - p[k][0], t = (x - p[k][0]) / h;
    const v = c.sharp ? p[k][1] + (p[k + 1][1] - p[k][1]) * t : (2 * t ** 3 - 3 * t * t + 1) * p[k][1] + (t ** 3 - 2 * t * t + t) * h * m[k] + (3 * t * t - 2 * t ** 3) * p[k + 1][1] + (t ** 3 - t * t) * h * m[k + 1];
    out[i] = Math.min(1, Math.max(0, v));
  }
  cache.set(id, out);
  return out;
}

/** Past een contour toe op alle waarden (0..1), ter plaatse. */
export function applyContour(a: Float32Array, id: string | undefined, keepZero = false) {
  const t = contourTable(id);
  if (!t) return;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (keepZero && v <= 0) continue; // buiten het bereik van het effect komt er niets bij
    a[i] = t[v <= 0 ? 0 : v >= 1 ? CONTOUR_N : Math.round(v * CONTOUR_N)];
  }
}
