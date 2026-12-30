// Projectieve afbeeldingen (homografie) tussen rechthoeken en vierhoeken.
export type Pt = [number, number];
interface Box { x: number; y: number; w: number; h: number }

/** Homografie van het eenheidsvierkant naar de vierhoek (hoeken LB, RB, RO, LO). */
export function squareToQuad(q: Pt[]): number[] | null {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-12) return null;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export const corners = (b: Box): Pt[] => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];

export const applyH = (m: number[], [x, y]: Pt): Pt => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

/** Omgekeerde matrix, op een factor na (dat maakt projectief niet uit). */
export function invertH(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
}

/** De afbeelding die vierhoek `from` op vierhoek `to` legt; null als een van beide platgedrukt is. */
export function quadToQuad(from: Pt[], to: Pt[]): ((p: Pt) => Pt) | null {
  const t = translation(from, to);
  if (t) return (p) => [p[0] + t[0], p[1] + t[1]];
  const a = squareToQuad(from), b = squareToQuad(to);
  if (!a || !b) return null;
  const ia = invertH(a);
  return (p) => applyH(b, applyH(ia, p));
}

/** De verschuiving als alle punten evenveel opschuiven, anders null. */
export function translation(from: Pt[], to: Pt[]): Pt | null {
  if (from.length !== to.length || !from.length) return null;
  const dx = to[0][0] - from[0][0], dy = to[0][1] - from[0][1];
  return from.every((p, i) => Math.abs(to[i][0] - p[0] - dx) < 1e-6 && Math.abs(to[i][1] - p[1] - dy) < 1e-6) ? [dx, dy] : null;
}

/** Matrixproduct a·b (eerst b, dan a). */
export function mulH(a: number[], b: number[]): number[] {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
