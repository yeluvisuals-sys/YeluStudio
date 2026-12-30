// Pipetten in Niveaus en Curven: een kleur uit de foto zwart, neutraal of wit maken (Set Black/Gray/White Point).
import { curveFn, levelsFn, lum, type Channel, type Levels, type Pt } from './adjust';

export type PickKind = 'black' | 'gray' | 'white';
type RGB = [number, number, number];
const CH = ['r', 'g', 'b'] as const;
const STEP = 2 / 255;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** `c` is de kleur onder de aanpassingslaag (0…1). Alleen de losse kanalen veranderen; de RGB-regel blijft zoals ze is. */
export function pickLevels(levels: Record<Channel, Levels>, kind: PickKind, c: RGB): Record<Channel, Levels> {
  const m = levelsFn(levels.rgb);
  const v = c.map(m) as RGB;
  const out = { ...levels };
  if (kind === 'black') CH.forEach((k, i) => (out[k] = { ...levels[k], inBlack: clamp(v[i], 0, levels[k].inWhite - STEP) }));
  else if (kind === 'white') CH.forEach((k, i) => (out[k] = { ...levels[k], inWhite: clamp(v[i], levels[k].inBlack + STEP, 1) }));
  else {
    const goal = CH.reduce((s, k, i) => s + levelsFn(levels[k])(v[i]), 0) / 3;
    CH.forEach((k, i) => {
      const l = levels[k], t = (v[i] - l.inBlack) / (l.inWhite - l.inBlack), to = (goal - l.outBlack) / (l.outWhite - l.outBlack);
      // helemaal zwart of wit is met een gamma niet te verschuiven
      if (t > 0.002 && t < 0.998 && to > 0.002 && to < 0.998) out[k] = { ...l, gamma: clamp(Math.log(t) / Math.log(to), 0.1, 9.99) };
    });
  }
  return out;
}

/** Een punt in de curve zetten; punten die er te dicht bij liggen, maken plaats. Begin en einde blijven. */
export function putPoint(pts: Pt[], x: number, y: number): Pt[] {
  const last = pts.length - 1;
  const keep = pts.filter((p, i) => i === 0 || i === last || Math.abs(p[0] - x) > 0.03);
  const end = [0, keep.length - 1].find((i) => Math.abs(keep[i][0] - x) <= 0.01);
  if (end !== undefined) return keep.map((p, i) => (i === end ? [p[0], clamp(y)] : p));
  return [...keep, [x, clamp(y)] as Pt].sort((a, b) => a[0] - b[0]);
}

export function pickCurves(curves: Record<Channel, Pt[]>, kind: PickKind, c: RGB): Record<Channel, Pt[]> {
  const m = curveFn(curves.rgb);
  const v = c.map((q) => clamp(m(q))) as RGB;
  const out = { ...curves };
  const goal = CH.reduce((s, k, i) => s + clamp(curveFn(curves[k])(v[i])), 0) / 3;
  CH.forEach((k, i) => {
    if (kind === 'black') {
      const x = Math.min(v[i], 0.98);
      out[k] = [[x, 0], ...curves[k].slice(1).filter((p, j, a) => p[0] > x + 0.01 || j === a.length - 1)];
    } else if (kind === 'white') {
      const x = Math.max(v[i], 0.02);
      out[k] = [...curves[k].slice(0, -1).filter((p, j) => p[0] < x - 0.01 || j === 0), [x, 1]];
    } else out[k] = putPoint(curves[k], v[i], goal);
  });
  return out;
}

/** Waar op de curve van kanaal `ch` een kleur uit de foto ligt. */
export function curveX(curves: Record<Channel, Pt[]>, ch: Channel, c: RGB): number {
  if (ch === 'rgb') return clamp(lum(...c));
  return clamp(curveFn(curves.rgb)(c[CH.indexOf(ch)]));
}
