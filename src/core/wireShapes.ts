// Gevonden kabels: stukken van dezelfde kabel aan elkaar zetten, en een masker ervan tekenen.
export interface Wire {
  width: number;
  points: [number, number][];
}
interface Rect { x: number; y: number; w: number; h: number }

const dir = (a: [number, number], b: [number, number]) => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
/** Richting aan het einde, gemeten over het laatste stuk. */
function tail(p: [number, number][], len: number) {
  const e = p[p.length - 1];
  let i = p.length - 2;
  while (i > 0 && Math.hypot(e[0] - p[i][0], e[1] - p[i][1]) < len) i--;
  return dir(p[Math.max(0, i)], e);
}

/** Voegt stukken samen die in elkaars verlengde liggen (bv. onderbroken waar twee kabels kruisen). */
export function joinWires(wires: Wire[], gap: number): Wire[] {
  const list = wires.filter((w) => w.points.length > 1).map((w) => ({ width: w.width, points: [...w.points] }));
  for (;;) {
    let best: { i: number; j: number; a: [number, number][]; b: [number, number][]; cost: number } | null = null;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) for (const ra of [0, 1]) for (const rb of [0, 1]) {
      const a = ra ? [...list[i].points].reverse() : list[i].points, b = rb ? [...list[j].points].reverse() : list[j].points;
      const e = a[a.length - 1], s = b[0], d = Math.hypot(s[0] - e[0], s[1] - e[1]);
      if (d > gap) continue;
      const ta = tail(a, gap / 2), tb = tail([...b].reverse(), gap / 2).map((v) => -v), g = d > 6 ? dir(e, s) : ta;
      const turn = Math.min(ta[0] * tb[0] + ta[1] * tb[1], ta[0] * g[0] + ta[1] * g[1], tb[0] * g[0] + tb[1] * g[1]);
      // hoogstens ongeveer 11 graden knik
      if (turn < 0.98) continue;
      const cost = (1 - turn) * 20 + d / gap;
      if (!best || cost < best.cost) best = { i, j, a, b, cost };
    }
    if (!best) return list;
    const { i, j, a, b } = best;
    list[i] = { width: Math.max(list[i].width, list[j].width), points: [...a, ...b] };
    list.splice(j, 1);
  }
}

/** Tekent kabels als masker (0..1) in gebied R. */
export function drawWires(wires: Wire[], R: Rect, extra: number): Float32Array {
  const m = new Float32Array(R.w * R.h);
  for (const { points: p, width } of wires) {
    const r = width / 2 + extra;
    for (let i = 0; i + 1 < p.length; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const x0 = Math.max(R.x, Math.floor(Math.min(ax, bx) - r - 1)), x1 = Math.min(R.x + R.w, Math.ceil(Math.max(ax, bx) + r + 1));
      const y0 = Math.max(R.y, Math.floor(Math.min(ay, by) - r - 1)), y1 = Math.min(R.y + R.h, Math.ceil(Math.max(ay, by) + r + 1));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const t = Math.min(1, Math.max(0, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / l2)), q = Math.hypot(x + 0.5 - ax - t * dx, y + 0.5 - ay - t * dy);
        const o = (y - R.y) * R.w + x - R.x;
        m[o] = Math.max(m[o], Math.min(1, Math.max(0, r + 0.5 - q)));
      }
    }
  }
  return m;
}
