// Een ingeplakt voorwerp in licht en kleur laten passen bij de foto eronder: de kleur van het licht
// (niet de kleur van het voorwerp zelf), en hoe donker en licht de foto is. Het resultaat zijn gewone curven.
import { fromLinear, toLinear } from './planes';
import type { Pt } from './adjust';

export interface Look {
  /** kleur van het licht, gemiddeld 1 */
  light: [number, number, number];
  /** helderheid (0..1, zoals bewaard) van het 2e, 50e en 98e percentiel */
  tone: [number, number, number];
}

/** Meet licht en tonen van een beeld (w × h × 3), gewogen: alleen waar `on` groter is dan 0,5. */
export function measureLook(rgb: Float32Array, on: Float32Array): Look | null {
  const s = [0, 0, 0], all = [0, 0, 0], ys: number[] = [];
  let n = 0;
  for (let i = 0; i < on.length; i++) {
    if (on[i] <= 0.5) continue;
    const l = [0, 1, 2].map((c) => toLinear(Math.min(1, Math.max(0, rgb[i * 3 + c]))));
    ys.push(fromLinear(0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]));
    // uitgebrande plekken zeggen niets over de kleur
    const burnt = Math.max(...l) > 0.95;
    for (let c = 0; c < 3; c++) {
      all[c] += l[c] ** 5;
      if (!burnt) s[c] += l[c] ** 5;
    }
    if (!burnt) n++;
  }
  if (ys.length < 20) return null;
  const e = (n > 50 ? s : all).map((v) => Math.max(1e-4, (v / Math.max(1, n > 50 ? n : ys.length)) ** 0.2)), m = (e[0] + e[1] + e[2]) / 3;
  const q = Float32Array.from(ys).sort(), at = (f: number) => q[Math.min(q.length - 1, Math.floor(f * q.length))];
  return { light: [e[0] / m, e[1] / m, e[2] / m], tone: [at(0.02), at(0.5), at(0.98)] };
}

/** Curve per kanaal die het voorwerp naar de foto brengt. `color` en `tone` zijn 0..1 (sterkte). */
export function matchCurves(from: Look, to: Look, color: number, tone: number): Pt[][] {
  const [lo, mid, hi] = from.tone;
  const nlo = lo + (to.tone[0] - lo) * 0.6 * tone;
  const nhi = Math.max(nlo + 0.1, hi + (to.tone[2] - hi) * 0.5 * tone);
  const nmid = Math.min(nhi - 0.03, Math.max(nlo + 0.03, mid + Math.min(0.25, Math.max(-0.25, to.tone[1] - mid)) * 0.35 * tone));
  const X = [0, lo, mid, hi, 1], Y = [Math.max(0, nlo - lo), nlo, nmid, nhi, Math.min(1, nhi + (1 - hi))];
  for (let i = 1; i < 5; i++) (X[i] = Math.max(X[i], X[i - 1] + 1e-3)), (Y[i] = Math.max(Y[i], Y[i - 1]));
  const curve = (v: number) => {
    let i = 1;
    while (i < 4 && v > X[i]) i++;
    const t = Math.min(1, Math.max(0, (v - X[i - 1]) / (X[i] - X[i - 1])));
    return Y[i - 1] + (Y[i] - Y[i - 1]) * t;
  };
  return [0, 1, 2].map((c) => {
    const g = Math.min(1.4, Math.max(0.7, to.light[c] / from.light[c])) ** (0.8 * color);
    const pts: Pt[] = [];
    for (const v of [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1]) pts.push([v, Math.min(1, Math.max(0, curve(Math.min(1, fromLinear(toLinear(v) * g)))))]);
    return pts;
  });
}
