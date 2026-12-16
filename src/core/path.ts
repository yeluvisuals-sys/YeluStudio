// Vectorpaden (pentool): ankerpunten met twee handgrepen, open of gesloten subpaden.
// Alle coördinaten in documentpixels. Een handgreep gelijk aan het ankerpunt = hoekpunt zonder kromming.

export type Vec = [number, number];

export interface Anchor {
  p: Vec;
  /** handgreep naar het vorige punt */
  i: Vec;
  /** handgreep naar het volgende punt */
  o: Vec;
}

export interface SubPath {
  closed: boolean;
  anchors: Anchor[];
}

export interface VectorPath {
  id: string;
  name: string;
  subpaths: SubPath[];
}

export const corner = (p: Vec): Anchor => ({ p: [p[0], p[1]], i: [p[0], p[1]], o: [p[0], p[1]] });

/** Glad ankerpunt: de uitgaande handgreep op `o`, de inkomende gespiegeld. */
export const smooth = (p: Vec, o: Vec): Anchor => ({ p: [p[0], p[1]], o: [o[0], o[1]], i: [2 * p[0] - o[0], 2 * p[1] - o[1]] });

/** De segmenten van een subpad als kubische béziercurven [p0, c1, c2, p1]. */
export function segments(sp: SubPath): [Vec, Vec, Vec, Vec][] {
  const a = sp.anchors;
  const out: [Vec, Vec, Vec, Vec][] = [];
  const n = sp.closed ? a.length : a.length - 1;
  for (let k = 0; k < n; k++) {
    const s = a[k], e = a[(k + 1) % a.length];
    out.push([s.p, s.o, e.i, e.p]);
  }
  return out;
}

export function bez(s: [Vec, Vec, Vec, Vec], t: number): Vec {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * s[0][0] + b * s[1][0] + c * s[2][0] + d * s[3][0], a * s[0][1] + b * s[1][1] + c * s[2][1] + d * s[3][1]];
}

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Benadert een subpad met een veelhoek; `tol` = maximale afwijking in pixels. */
export function flatten(sp: SubPath, tol = 0.25): Vec[] {
  const a = sp.anchors;
  if (!a.length) return [];
  const pts: Vec[] = [[a[0].p[0], a[0].p[1]]];
  for (const s of segments(sp)) {
    // aantal stappen uit de lengte van het controleveelhoek en de kromming
    const len = dist(s[0], s[1]) + dist(s[1], s[2]) + dist(s[2], s[3]);
    const straight = dist(s[0], s[3]);
    const curved = len - straight > 1e-6;
    const n = curved ? Math.max(2, Math.min(1000, Math.ceil(Math.sqrt((len - straight + 1e-6) / tol) * 2 + len / 64))) : 1;
    for (let k = 1; k <= n; k++) pts.push(bez(s, k / n));
  }
  if (sp.closed && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts.pop();
  return pts;
}

/** Gesloten veelhoeken voor een selectie of vulling; open subpaden worden recht gesloten (zoals gebruikelijk). */
export function pathPolygons(path: VectorPath, tol = 0.25): Vec[][] {
  return path.subpaths.map((sp) => flatten(sp, tol)).filter((p) => p.length >= 3);
}

export type PathHit =
  | { kind: 'anchor'; sub: number; idx: number }
  | { kind: 'in' | 'out'; sub: number; idx: number }
  | { kind: 'segment'; sub: number; idx: number; t: number };

/** Wat ligt er onder het punt (binnen r documentpixels)? Handgrepen eerst, dan ankers, dan segmenten. */
export function hitTest(path: VectorPath, q: Vec, r: number, handlesOf?: { sub: number; idx: number }[]): PathHit | null {
  if (handlesOf)
    for (const h of handlesOf) {
      const a = path.subpaths[h.sub]?.anchors[h.idx];
      if (!a) continue;
      if (dist(a.o, a.p) > 1e-6 && dist(a.o, q) <= r) return { kind: 'out', sub: h.sub, idx: h.idx };
      if (dist(a.i, a.p) > 1e-6 && dist(a.i, q) <= r) return { kind: 'in', sub: h.sub, idx: h.idx };
    }
  for (let s = 0; s < path.subpaths.length; s++) {
    const an = path.subpaths[s].anchors;
    for (let k = an.length - 1; k >= 0; k--) if (dist(an[k].p, q) <= r) return { kind: 'anchor', sub: s, idx: k };
  }
  let best: PathHit | null = null;
  let bestD = r;
  path.subpaths.forEach((sp, s) =>
    segments(sp).forEach((seg, k) => {
      const N = 48;
      let prev = seg[0];
      for (let j = 1; j <= N; j++) {
        const cur = bez(seg, j / N);
        const [d, f] = segDist(q, prev, cur);
        if (d < bestD) {
          bestD = d;
          best = { kind: 'segment', sub: s, idx: k, t: (j - 1 + f) / N };
        }
        prev = cur;
      }
    }),
  );
  return best;
}

function segDist(q: Vec, a: Vec, b: Vec): [number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const f = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
  return [Math.hypot(q[0] - a[0] - f * dx, q[1] - a[1] - f * dy), f];
}

/** Voegt een ankerpunt in op segment idx bij parameter t, zonder de vorm te veranderen (De Casteljau). */
export function insertAnchor(sp: SubPath, idx: number, t: number): SubPath {
  const a = sp.anchors.map((x) => ({ p: [...x.p], i: [...x.i], o: [...x.o] }) as Anchor);
  const s = a[idx], e = a[(idx + 1) % a.length];
  const lerp = (u: Vec, v: Vec): Vec => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const p01 = lerp(s.p, s.o), p12 = lerp(s.o, e.i), p23 = lerp(e.i, e.p);
  const p012 = lerp(p01, p12), p123 = lerp(p12, p23);
  const m = lerp(p012, p123);
  s.o = p01;
  e.i = p23;
  const n: Anchor = { p: m, i: p012, o: p123 };
  a.splice(idx + 1, 0, n);
  return { closed: sp.closed, anchors: a };
}

/** Verplaatst een ankerpunt met zijn handgrepen. */
export function moveAnchor(a: Anchor, dx: number, dy: number): Anchor {
  return { p: [a.p[0] + dx, a.p[1] + dy], i: [a.i[0] + dx, a.i[1] + dy], o: [a.o[0] + dx, a.o[1] + dy] };
}

/** Verplaatst één handgreep; `linked` houdt de andere handgreep in lijn (lengte blijft). */
export function moveHandle(a: Anchor, which: 'in' | 'out', to: Vec, linked: boolean): Anchor {
  const key = which === 'in' ? 'i' : 'o';
  const other = which === 'in' ? 'o' : 'i';
  const next: Anchor = { p: a.p, i: a.i, o: a.o, [key]: [to[0], to[1]] } as Anchor;
  if (linked && dist(a[other], a.p) > 1e-6) {
    const len = dist(a[other], a.p);
    const d = dist(to, a.p);
    if (d > 1e-6) next[other] = [a.p[0] - ((to[0] - a.p[0]) / d) * len, a.p[1] - ((to[1] - a.p[1]) / d) * len];
  }
  return next;
}

/** Hoekpunt ↔ glad punt (Alt+klik op een ankerpunt). */
export function toggleCorner(sp: SubPath, idx: number): SubPath {
  const a = sp.anchors[idx];
  const isCorner = dist(a.i, a.p) < 1e-6 && dist(a.o, a.p) < 1e-6;
  let next: Anchor;
  if (!isCorner) next = corner(a.p);
  else {
    const n = sp.anchors.length;
    const prev = sp.anchors[(idx - 1 + n) % n].p, nxt = sp.anchors[(idx + 1) % n].p;
    let dx = nxt[0] - prev[0], dy = nxt[1] - prev[1];
    const l = Math.hypot(dx, dy) || 1;
    const len = Math.min(dist(a.p, prev), dist(a.p, nxt)) / 3 || 20;
    dx = (dx / l) * len;
    dy = (dy / l) * len;
    next = { p: a.p, i: [a.p[0] - dx, a.p[1] - dy], o: [a.p[0] + dx, a.p[1] + dy] };
  }
  const anchors = [...sp.anchors];
  anchors[idx] = next;
  return { closed: sp.closed, anchors };
}

export function deleteAnchor(sp: SubPath, idx: number): SubPath | null {
  const anchors = sp.anchors.filter((_, k) => k !== idx);
  if (!anchors.length) return null;
  return { closed: sp.closed && anchors.length > 2, anchors };
}

export function pathBounds(path: VectorPath): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const sp of path.subpaths)
    for (const p of flatten(sp, 1)) {
      x0 = Math.min(x0, p[0]);
      y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]);
      y1 = Math.max(y1, p[1]);
    }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/** Ramer–Douglas–Peucker: laat punten weg die minder dan `tol` van de lijn liggen. */
export function simplifyPoints(pts: Vec[], tol: number): Vec[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    let best = -1, far = tol;
    for (let k = a + 1; k < b; k++) {
      const d = len < 1e-9 ? Math.hypot(pts[k][0] - ax, pts[k][1] - ay) : Math.abs(dy * pts[k][0] - dx * pts[k][1] + bx * ay - by * ax) / len;
      if (d > far) {
        far = d;
        best = k;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/**
 * Een vloeiende lijn door alle punten (Catmull-Rom als Bézier), zoals de krommingspen.
 * `corners[k]` maakt van punt k een hoekpunt.
 */
export function throughPoints(pts: Vec[], closed: boolean, corners: boolean[] = []): Anchor[] {
  const n = pts.length;
  return pts.map((p, k) => {
    if (corners[k] || n < 2) return corner(p);
    const prev = closed ? pts[(k - 1 + n) % n] : pts[Math.max(0, k - 1)];
    const next = closed ? pts[(k + 1) % n] : pts[Math.min(n - 1, k + 1)];
    if (!closed && (k === 0 || k === n - 1)) {
      // uiteinde: handgreep naar de buur toe, een derde van de afstand, zodat de lijn vloeiend vertrekt
      if (n === 2) return corner(p);
      return k === 0 ? { p: [p[0], p[1]], i: [p[0], p[1]], o: [p[0] + (next[0] - p[0]) / 3, p[1] + (next[1] - p[1]) / 3] } : { p: [p[0], p[1]], i: [p[0] + (prev[0] - p[0]) / 3, p[1] + (prev[1] - p[1]) / 3], o: [p[0], p[1]] };
    }
    const tx = (next[0] - prev[0]) / 6, ty = (next[1] - prev[1]) / 6;
    return { p: [p[0], p[1]], i: [p[0] - tx, p[1] - ty], o: [p[0] + tx, p[1] + ty] };
  });
}

/** Een uit de vrije hand getekende lijn als pad met weinig punten (`tol` = toegestane afwijking). */
export function fitFreehand(pts: Vec[], tol: number, closed: boolean): SubPath | null {
  const clean: Vec[] = [];
  for (const p of pts) if (!clean.length || Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) > 1e-6) clean.push(p);
  if (clean.length < 2) return null;
  let keep = simplifyPoints(clean, tol);
  if (closed && keep.length > 3 && Math.hypot(keep[0][0] - keep[keep.length - 1][0], keep[0][1] - keep[keep.length - 1][1]) < tol * 4) keep = keep.slice(0, -1);
  // scherpe knikken blijven hoekpunten
  const n = keep.length;
  const corners = keep.map((p, k) => {
    if (!closed && (k === 0 || k === n - 1)) return false;
    const a = keep[(k - 1 + n) % n], b = keep[(k + 1) % n];
    const v1 = [p[0] - a[0], p[1] - a[1]], v2 = [b[0] - p[0], b[1] - p[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1);
    return cos < 0.2;
  });
  return { closed: closed && n > 2, anchors: throughPoints(keep, closed && n > 2, corners) };
}
