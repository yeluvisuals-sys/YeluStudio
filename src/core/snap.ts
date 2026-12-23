// Magnetisch uitlijnen: punten en kaders klikken vast op hulplijnen, het raster, de randen en middens
// van het document en van andere lagen. Alles in documentpixels.
export interface SnapTargets {
  x: number[];
  y: number[];
  /** afstand tussen de rasterlijnen (0 of ontbreekt = geen raster) */
  grid?: number;
}

export interface Snapped {
  dx: number;
  dy: number;
  /** de lijn waarop vastgeklikt is (null = niet) */
  x: number | null;
  y: number | null;
}

/** De dichtstbijzijnde lijn binnen `tol`, voor een van de waarden. */
function best(values: number[], list: number[], grid: number, tol: number): { d: number; at: number } | null {
  let r: { d: number; at: number } | null = null;
  const test = (v: number, t: number) => {
    const d = t - v;
    if (Math.abs(d) <= tol && (!r || Math.abs(d) < Math.abs(r.d) - 1e-9)) r = { d, at: t };
  };
  for (const v of values) for (const t of list) test(v, t);
  if (grid > 0) for (const v of values) test(v, Math.round(v / grid) * grid);
  return r;
}

export function snapPoint(p: [number, number], t: SnapTargets, tol: number): Snapped {
  const x = best([p[0]], t.x, t.grid ?? 0, tol), y = best([p[1]], t.y, t.grid ?? 0, tol);
  return { dx: x?.d ?? 0, dy: y?.d ?? 0, x: x?.at ?? null, y: y?.at ?? null };
}

/** Een kader: de linker-/bovenrand, het midden en de rechter-/onderrand kunnen vastklikken. */
export function snapBox(pts: [number, number][], t: SnapTargets, tol: number): Snapped {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const v = (a: number[]) => {
    const lo = Math.min(...a), hi = Math.max(...a);
    return [lo, (lo + hi) / 2, hi];
  };
  const x = best(v(xs), t.x, t.grid ?? 0, tol), y = best(v(ys), t.y, t.grid ?? 0, tol);
  return { dx: x?.d ?? 0, dy: y?.d ?? 0, x: x?.at ?? null, y: y?.at ?? null };
}

// ---------- uitlijnen en verdelen ----------

export interface Box { x: number; y: number; w: number; h: number }
export type AlignKind = 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom';
export type DistributeKind = 'h' | 'v' | 'gapsH' | 'gapsV';

export const union = (bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};

/** Verschuiving (hele pixels) per kader om uit te lijnen binnen `ref`. */
export function alignDeltas(bs: Box[], ref: Box, kind: AlignKind): [number, number][] {
  return bs.map((b) => {
    switch (kind) {
      case 'left': return [ref.x - b.x, 0];
      case 'centerH': return [Math.round(ref.x + ref.w / 2 - b.x - b.w / 2), 0];
      case 'right': return [ref.x + ref.w - b.x - b.w, 0];
      case 'top': return [0, ref.y - b.y];
      case 'centerV': return [0, Math.round(ref.y + ref.h / 2 - b.y - b.h / 2)];
      default: return [0, ref.y + ref.h - b.y - b.h];
    }
  });
}

/** Middens (h, v) of tussenruimtes (gapsH, gapsV) gelijk verdelen; de buitenste blijven staan. */
export function distributeDeltas(bs: Box[], kind: DistributeKind): [number, number][] {
  const horizontal = kind === 'h' || kind === 'gapsH';
  const pos = (b: Box) => (horizontal ? b.x : b.y), size = (b: Box) => (horizontal ? b.w : b.h);
  const mid = (b: Box) => pos(b) + size(b) / 2;
  const order = bs.map((_, i) => i).sort((a, b) => mid(bs[a]) - mid(bs[b]));
  const out = bs.map(() => [0, 0] as [number, number]);
  const n = order.length;
  if (n < 3) return out;
  const first = bs[order[0]], last = bs[order[n - 1]];
  const total = order.reduce((s, i) => s + size(bs[i]), 0);
  const gap = (pos(last) + size(last) - pos(first) - total) / (n - 1);
  let at = pos(first);
  order.forEach((i, k) => {
    const b = bs[i];
    const target = kind === 'h' || kind === 'v' ? mid(first) + ((mid(last) - mid(first)) * k) / (n - 1) - size(b) / 2 : at;
    at += size(b) + gap;
    const d = k === 0 || k === n - 1 ? 0 : Math.round(target - pos(b));
    out[i] = horizontal ? [d, 0] : [0, d];
  });
  return out;
}
