// Getekende onderdelen voor de kant-en-klare ontwerpen: vlekken, krabbels, penseelstreken, stralen, randen, takken.
// Alles is een pad (geen plaatje), dus scherp op elke grootte en van kleur te veranderen. Zelfde getal = zelfde tekening.
import { corner, type Anchor, type SubPath, type Vec } from './path';

export type Rnd = () => number;
export function rng(seed: number): Rnd {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const poly = (pts: Vec[], closed = true): SubPath => ({ closed, anchors: pts.map(corner) });
export const line = (x0: number, y0: number, x1: number, y1: number) => poly([[x0, y0], [x1, y1]], false);
export const box = (x: number, y: number, w: number, h: number) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

/** Vloeiende lijn door de punten. */
export function curve(pts: Vec[], closed = false, tight = 1 / 6): SubPath {
  const n = pts.length, at = (i: number) => (closed ? pts[(i + n) % n] : pts[Math.min(n - 1, Math.max(0, i))]);
  return {
    closed,
    anchors: pts.map((p, i): Anchor => {
      const a = at(i - 1), b = at(i + 1), dx = (b[0] - a[0]) * tight, dy = (b[1] - a[1]) * tight;
      return { p, i: [p[0] - dx, p[1] - dy], o: [p[0] + dx, p[1] + dy] };
    }),
  };
}

export const circle = (x: number, y: number, r: number, ry = r): SubPath => {
  const k = 0.5523;
  return { closed: true, anchors: [
    { p: [x + r, y], i: [x + r, y - ry * k], o: [x + r, y + ry * k] }, { p: [x, y + ry], i: [x + r * k, y + ry], o: [x - r * k, y + ry] },
    { p: [x - r, y], i: [x - r, y + ry * k], o: [x - r, y - ry * k] }, { p: [x, y - ry], i: [x - r * k, y - ry], o: [x + r * k, y - ry] },
  ] };
};

/** Ster met grillige punten (een knal). */
export function burst(x: number, y: number, rx: number, ry: number, n: number, deep: number, seed: number, wild = 0.35): SubPath {
  const r = rng(seed), pts: Vec[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = ((i + (r() - 0.5) * wild) / (n * 2)) * Math.PI * 2 - Math.PI / 2, k = i % 2 ? deep * (1 + (r() - 0.5) * wild) : 1 - r() * wild;
    pts.push([x + Math.cos(a) * rx * k, y + Math.sin(a) * ry * k]);
  }
  return poly(pts);
}

/** Zachte vlek. */
export function blob(x: number, y: number, rx: number, ry: number, seed: number, n = 8, wild = 0.35): SubPath {
  const r = rng(seed);
  return curve(Array.from({ length: n }, (_, i): Vec => { const a = (i / n) * Math.PI * 2, k = 1 - r() * wild; return [x + Math.cos(a) * rx * k, y + Math.sin(a) * ry * k]; }), true);
}

/** Vorm met om beurten bolle en holle bochten, zoals een uitgeknipte knijpvorm. */
export function lobes(x: number, y: number, rx: number, ry: number, n: number, deep: number, turn = 0): SubPath {
  return curve(Array.from({ length: n * 2 }, (_, i): Vec => { const a = ((i + turn) / (n * 2)) * Math.PI * 2, k = i % 2 ? 1 - deep : 1; return [x + Math.cos(a) * rx * k, y + Math.sin(a) * ry * k]; }), true, 0.2);
}

/** Band met een golvende boven- en onderrand. */
export function wave(x: number, y: number, w: number, h: number, amp: number, n: number, seed: number): SubPath {
  const r = rng(seed), top: Vec[] = [], bot: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const u = x + (w * i) / n;
    top.push([u, y + (i % 2 ? amp : -amp) * (0.5 + r())]);
    bot.unshift([u, y + h + (i % 2 ? -amp : amp) * (0.5 + r())]);
  }
  const a = curve(top), b = curve(bot);
  return { closed: true, anchors: [...a.anchors, ...b.anchors] };
}

/** Heen en weer gekrabbeld vlak, als één open lijn. */
export function scribble(x: number, y: number, w: number, h: number, n: number, seed: number, angle = 0): SubPath {
  const r = rng(seed), a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), pts: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const u = (i % 2 ? 1 : 0) + (r() - 0.5) * 0.22 - 0.5, v = i / n - 0.5 + (r() - 0.5) * (0.8 / n);
    pts.push([x + w / 2 + u * w * c - v * h * s, y + h / 2 + u * w * s + v * h * c]);
  }
  return curve(pts, false, 0.09);
}

/** Met de hand getrokken lijn langs punten: een paar keer licht verschoven. */
export function sketch(pts: Vec[], seed: number, off: number, times = 2, closed = false): SubPath[] {
  const r = rng(seed);
  return Array.from({ length: times }, () => curve(pts.map(([x, y]): Vec => [x + (r() - 0.5) * off, y + (r() - 0.5) * off]), closed));
}

/** Droge penseelstreek: veel haren naast elkaar, met rafels aan de uiteinden. */
export function brush(x: number, y: number, w: number, h: number, angle: number, seed: number, hairs = 26): SubPath[] {
  const r = rng(seed), a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), out: SubPath[] = [];
  const at = (u: number, v: number): Vec => [x + u * w * c - v * h * s, y + u * w * s + v * h * c];
  const bow = (r() - 0.5) * 0.5;
  for (let i = 0; i < hairs; i++) {
    const v = (i + 0.5) / hairs - 0.5, t = (0.5 + r() * 0.75) / hairs, l = -0.5 + r() ** 2 * 0.22, q = 0.5 - r() ** 2 * 0.3;
    const f = (u: number) => v + bow * (0.25 - u * u), mid = l + (q - l) * (0.4 + r() * 0.3);
    if (r() < 0.32) { // hier liet het penseel los
      const g = 0.04 + r() * 0.12;
      out.push(strand(at, f, l, mid - g, t), strand(at, f, mid + g, q, t));
    } else out.push(strand(at, f, l, q, t));
  }
  return out;
}
function strand(at: (u: number, v: number) => Vec, f: (u: number) => number, a: number, b: number, t: number): SubPath {
  const n = 6, up: Vec[] = [], dn: Vec[] = [];
  for (let i = 0; i <= n; i++) { const u = a + ((b - a) * i) / n, k = t * Math.sin(Math.PI * Math.min(1, 0.15 + (i / n) * 0.8)); up.push(at(u, f(u) - k)); dn.unshift(at(u, f(u) + k)); }
  return curve([...up, ...dn], true);
}

/** Krans van streepjes rond een punt. */
export function rays(x: number, y: number, r0: number, r1: number, n: number, thick = 0.5, from = 0, to = 360): SubPath[] {
  return Array.from({ length: n }, (_, i) => {
    const a = ((from + ((to - from) * i) / n - 90) * Math.PI) / 180, d = (((to - from) / n) * thick * Math.PI) / 360;
    const p = (r: number, b: number): Vec => [x + Math.cos(b) * r, y + Math.sin(b) * r];
    return poly([p(r0, a - d), p(r1, a - d), p(r1, a + d), p(r0, a + d)]);
  });
}

/** Lange scherven uit één punt. */
export function shards(x: number, y: number, reach: number, n: number, thick: number, seed: number): SubPath[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + r() * 0.8) / n) * Math.PI * 2, l = reach * (0.5 + r() * 0.5), w = thick * (0.3 + r()), s = reach * 0.03 * r();
    const c = Math.cos(a), q = Math.sin(a);
    return poly([[x + c * s, y + q * s], [x + c * l - q * w, y + q * l + c * w], [x + c * l + q * w * 0.4, y + q * l - c * w * 0.4]]);
  });
}

/** Takken die zich blijven splitsen, met kleine blaadjes. */
export function coral(x: number, y: number, size: number, seed: number, depth = 7): SubPath[] {
  const r = rng(seed), out: SubPath[] = [];
  const grow = (px: number, py: number, a: number, l: number, w: number, d: number) => {
    const b = a + (r() - 0.5) * 0.5, qx = px + Math.cos(b) * l, qy = py + Math.sin(b) * l, nx = -Math.sin(b), ny = Math.cos(b), e = w * 0.72;
    out.push(poly([[px + nx * w, py + ny * w], [qx + nx * e, qy + ny * e], [qx + Math.cos(b) * e, qy + Math.sin(b) * e], [qx - nx * e, qy - ny * e], [px - nx * w, py - ny * w]]));
    if (d <= 0) return;
    for (let i = d > 3 ? 1 : 2; i > 0; i--) { // kleine zijblaadjes
      const t = 0.3 + r() * 0.6, sx = px + (qx - px) * t, sy = py + (qy - py) * t, c = b + (r() < 0.5 ? -1 : 1) * (0.7 + r() * 0.5), k = l * (0.18 + r() * 0.22);
      out.push(poly([[sx, sy], [sx + Math.cos(c - 0.25) * k * 0.6, sy + Math.sin(c - 0.25) * k * 0.6], [sx + Math.cos(c) * k, sy + Math.sin(c) * k], [sx + Math.cos(c + 0.25) * k * 0.6, sy + Math.sin(c + 0.25) * k * 0.6]]));
    }
    const n = r() < 0.35 ? 3 : 2;
    for (let i = 0; i < n; i++) grow(qx, qy, b + (i - (n - 1) / 2) * (0.62 + r() * 0.35), l * (0.72 + r() * 0.14), e, d - 1);
  };
  for (let i = 0; i < 3; i++) grow(x, y, -Math.PI / 2 + (i - 1) * 0.75, size * 0.2, size * 0.011, depth);
  return out;
}

/** Sierrand: ruiten en krullen tussen twee lijnen, rond een rechthoek. */
export function border(x: number, y: number, w: number, h: number, t: number): { lines: SubPath[]; fills: SubPath[] } {
  const lines: SubPath[] = [], fills: SubPath[] = [], in_ = (k: number) => box(x + t * k, y + t * k, w - 2 * t * k, h - 2 * t * k);
  lines.push(in_(0), in_(0.09), in_(0.91), in_(1));
  const run = (len: number, at: (u: number, v: number) => Vec) => {
    const n = Math.max(1, Math.round(len / (t * 1.05))), s = len / n;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * s, m = 0.5 * t, k = 0.34 * t;
      lines.push(poly([at(u - s / 2, m), at(u, m - k), at(u + s / 2, m), at(u, m + k)]));
      fills.push(poly([at(u - s * 0.2, m), at(u, m - k * 0.42), at(u + s * 0.2, m), at(u, m + k * 0.42)]));
      for (const g of [-1, 1]) {
        lines.push(curve([at(u - s / 2, m + g * k * 0.35), at(u - s * 0.36, m + g * k * 1.02), at(u - s * 0.1, m + g * k * 1.1), at(u - s * 0.18, m + g * k * 0.75)]));
        lines.push(curve([at(u + s / 2, m + g * k * 0.35), at(u + s * 0.36, m + g * k * 1.02), at(u + s * 0.1, m + g * k * 1.1), at(u + s * 0.18, m + g * k * 0.75)]));
      }
    }
  };
  run(w - 2 * t, (u, v) => [x + t + u, y + v]);
  run(w - 2 * t, (u, v) => [x + t + u, y + h - v]);
  run(h - 2 * t, (u, v) => [x + v, y + t + u]);
  run(h - 2 * t, (u, v) => [x + w - v, y + t + u]);
  for (const [cx, cy] of [[x + t / 2, y + t / 2], [x + w - t / 2, y + t / 2], [x + t / 2, y + h - t / 2], [x + w - t / 2, y + h - t / 2]] as Vec[]) {
    lines.push(box(cx - t * 0.41, cy - t * 0.41, t * 0.82, t * 0.82), circle(cx, cy, t * 0.3));
    fills.push(lobes(cx, cy, t * 0.24, t * 0.24, 4, 0.55));
  }
  return { lines, fills };
}

/** Evenwijdige lijnen over een vak, onder een hoek. */
export function hatch(x: number, y: number, w: number, h: number, step: number, angle = 0): SubPath[] {
  const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), R = Math.hypot(w, h) / 2, out: SubPath[] = [];
  for (let v = -R; v <= R; v += step) {
    const p = (u: number): Vec => [x + w / 2 + u * c - v * s, y + h / 2 + u * s + v * c], k = clip(p(-R), p(R), x, y, x + w, y + h);
    if (k) out.push(poly(k, false));
  }
  return out;
}
function clip(a: Vec, b: Vec, x0: number, y0: number, x1: number, y1: number): [Vec, Vec] | null {
  let t0 = 0, t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  for (const [p, q] of [[-d[0], a[0] - x0], [d[0], x1 - a[0]], [-d[1], a[1] - y0], [d[1], y1 - a[1]]]) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
  }
  return t0 < t1 ? [[a[0] + d[0] * t0, a[1] + d[1] * t0], [a[0] + d[0] * t1, a[1] + d[1] * t1]] : null;
}
