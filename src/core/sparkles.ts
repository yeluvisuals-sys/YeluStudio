// Glinsteringen: lichtsterretjes op de punten en hoeken van letters of een logo.
// Rekent alleen met getallen: de vorm (alfa) erin, plaatsen of pixels eruit.
import { distance2, tent } from './fxCompute';

export interface Sparkle {
  x: number;
  y: number;
  /** lengte van de langste straal */
  r: number;
  /** draaiing in graden; 0 = recht kruis */
  angle: number;
}

/** Gemiddelde dikte van de streken: bij een rechte streep is dat vier keer de gemiddelde afstand tot de rand. */
export function strokeWidth(A: ArrayLike<number>, w: number, h: number): number {
  const D = distance2(w, h, (i) => A[i] < 0.5 || i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1));
  let sum = 0, n = 0;
  for (let i = 0; i < D.length; i++) if (D[i] > 0) { sum += Math.sqrt(D[i]) - 0.5; n++; }
  return n ? Math.max(1, (4 * sum) / n) : 1;
}

/** Vaste toevalsgetallen: dezelfde letters geven telkens dezelfde glinsteringen. */
function random(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SparkleOpts {
  count: number;
  /** straal, in keren de dikte van de streken */
  size: number;
  angle: number;
  seed?: number;
}

/** Zoekt de scherpste uitstekende hoeken, met een lichte voorkeur voor bovenaan, en nooit te dicht bij elkaar. */
export function placeSparkles(A: Float32Array, w: number, h: number, stem: number, o: SparkleOpts): Sparkle[] {
  const soft = Float32Array.from(A), rnd = random(o.seed ?? 1);
  tent(soft, w, h, Math.max(3, stem * 0.9));
  let y0 = h, y1 = 0;
  const edge: { x: number; y: number; s: number }[] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (A[i] < 0.5) continue;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (A[i - 1] >= 0.5 && A[i + 1] >= 0.5 && A[i - w] >= 0.5 && A[i + w] >= 0.5) continue;
      // op een rechte rand is de helft gevuld; hoe minder, hoe scherper de punt
      if (soft[i] < 0.46) edge.push({ x, y, s: 0.5 - soft[i] });
    }
  const high = Math.max(1, y1 - y0);
  for (const e of edge) e.s += 0.12 * (1 - (e.y - y0) / high) + 0.05 * rnd();
  edge.sort((a, b) => b.s - a.s);
  const out: Sparkle[] = [], gap = stem * 1.7;
  for (const e of edge) {
    if (out.length >= o.count) break;
    if (out.some((q) => Math.hypot(q.x - e.x, q.y - e.y) < gap)) continue;
    out.push({ x: e.x + 0.5, y: e.y + 0.5, r: stem * o.size * (out.length ? 0.55 + 0.45 * rnd() : 1), angle: o.angle });
  }
  return out;
}

/** Hoe fel een glinstering is op een punt (0..1): een heldere kern, twee lange en twee kortere stralen, en een zachte gloed. */
export function sparkleAt(s: Sparkle, x: number, y: number): number {
  const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy) / s.r;
  if (d >= 1) return 0;
  const a = (s.angle * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  const u = Math.abs(dx * c - dy * n) / s.r, v = Math.abs(dx * n + dy * c) / s.r;
  const ray = (along: number, across: number, len: number) => {
    const t = along / len;
    // een straal is minstens een pixel dik, anders verdwijnt ze op een klein document
    const wide = Math.max(0.6 / s.r, 0.017 * (1 - t));
    return t >= 1 ? 0 : (1 - t) ** 1.6 * Math.exp(-((across / wide) ** 2));
  };
  return Math.min(1, ray(u, v, 1) + ray(v, u, 0.72) + 1.1 * Math.exp(-((d / 0.045) ** 2)) + 0.3 * Math.exp(-((d / 0.15) ** 2)));
}
