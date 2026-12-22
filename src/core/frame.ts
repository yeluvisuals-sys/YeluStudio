// Plaatsing van een foto (rechtzetten, perspectief, zoom) als omrekening van punten. Een masker dat onder
// de ene plaatsing getekend is, wordt hiermee getoond en bewerkt onder een andere.
// Punten zijn genormaliseerd 0..1 over breedte en hoogte; intern ligt het midden op 0 en de hoek op afstand 1.
export interface Frame {
  h: number[];
  zoom: number;
  center: [number, number];
  aspect: number;
}
type P = [number, number];

const mulv = (m: number[], x: number, y: number): P | null => {
  const z = m[6] * x + m[7] * y + m[8];
  return z > 1e-6 ? [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z] : null;
};
function inv(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

export const sameFrame = (a: Frame, b: Frame) =>
  Math.abs(a.zoom - b.zoom) < 1e-7 && Math.abs(a.aspect - b.aspect) < 1e-7 && Math.abs(a.center[0] - b.center[0]) < 1e-7 && Math.abs(a.center[1] - b.center[1]) < 1e-7 && a.h.every((v, i) => Math.abs(v - b.h[i]) < 1e-7);

/** Geeft de omrekening van plaatsing `from` naar plaatsing `to`, voor een beeld van w × h. */
export function frameMap(from: Frame | null | undefined, to: Frame | null | undefined, w: number, h: number): (p: P) => P {
  if (!from || !to || sameFrame(from, to)) return (p) => p;
  const hi = inv(from.h);
  if (!hi) return (p) => p;
  const r = Math.hypot(w, h) / 2;
  return ([x, y]) => {
    const px = ((x - 0.5) * w) / r / from.zoom / from.aspect + from.center[0];
    const py = (((y - 0.5) * h) / r / from.zoom) * from.aspect + from.center[1];
    const q = mulv(hi, px, py);
    const o = q && mulv(to.h, q[0], q[1]);
    if (!o) return [x, y];
    return [((o[0] - to.center[0]) * to.zoom * to.aspect * r) / w + 0.5, (((o[1] - to.center[1]) * to.zoom) / to.aspect) * (r / h) + 0.5];
  };
}
