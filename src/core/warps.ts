// Vaste vervormingen (Warp presets) en vervormen in perspectief (Perspective Warp).
import { bez, segments, type SubPath, type Vec } from './path';
import { applyH, invertH, mulH, squareToQuad, type Pt } from './homography';

// ---------- vaste vervormingen ----------

export const WARP_STYLES = [
  ['arc', 'Boog', 'Arc'],
  ['arcLower', 'Boog onder', 'Arc Lower'],
  ['arcUpper', 'Boog boven', 'Arc Upper'],
  ['arch', 'Brug', 'Arch'],
  ['bulge', 'Bolling', 'Bulge'],
  ['shellLower', 'Schelp onder', 'Shell Lower'],
  ['shellUpper', 'Schelp boven', 'Shell Upper'],
  ['flag', 'Vlag', 'Flag'],
  ['wave', 'Golf', 'Wave'],
  ['fish', 'Vis', 'Fish'],
  ['rise', 'Stijgend', 'Rise'],
  ['fisheye', 'Visoog', 'Fisheye'],
  ['inflate', 'Opgeblazen', 'Inflate'],
  ['squeeze', 'Ingeknepen', 'Squeeze'],
  ['twist', 'Gedraaid', 'Twist'],
] as const;

export type WarpStyle = (typeof WARP_STYLES)[number][0];

export interface WarpPreset {
  style: WarpStyle;
  /** buiging −1..1 */
  bend: number;
  /** vervorming in de breedte en de hoogte, −1..1 */
  h: number;
  v: number;
  /** de buiging loopt van boven naar onder in plaats van van links naar rechts */
  vertical: boolean;
}

/** Waar (x, y) in −1..1 terechtkomt; `r` = hoogte gedeeld door breedte van het vak. */
function shape(style: WarpStyle, b: number, x: number, y: number, r: number): Pt {
  const dome = 1 - x * x, side = 1 - y * y, sin = Math.sin(Math.PI * x);
  switch (style) {
    case 'arc': {
      // een stuk van een ring: de middellijn houdt haar lengte
      if (Math.abs(b) < 1e-4) return [x, y];
      const half = (b * Math.PI) / 2, R = 1 / half;
      const k = R - y * r, a = x * half;
      return [k * Math.sin(a), (R - k * Math.cos(a)) / r];
    }
    case 'arcLower': return [x, y + b * dome * ((1 + y) / 2)];
    case 'arcUpper': return [x, y - b * dome * ((1 - y) / 2)];
    case 'arch': return [x, y - b * dome];
    case 'bulge': return [x, y * (1 + b * dome)];
    case 'shellLower': return [x * (1 + (b * (1 + y)) / 4), y + b * dome * ((1 + y) / 2)];
    case 'shellUpper': return [x * (1 + (b * (1 - y)) / 4), y - b * dome * ((1 - y) / 2)];
    case 'flag': return [x, y + b * sin];
    case 'wave': return [x, y + b * sin * side * 0.8];
    case 'fish': return [x, y * (1 - b * 0.8 * sin)];
    case 'rise': return [x, y - b * Math.sin((Math.PI / 2) * x)];
    case 'fisheye': return [x * (1 + b * dome * side), y * (1 + b * dome * side)];
    case 'inflate': return [x * (1 + b * 0.5 * side), y * (1 + b * 0.5 * dome)];
    case 'squeeze': return [x * (1 - b * 0.5 * side), y * (1 + b * 0.3 * dome)];
    case 'twist': {
      const a = b * Math.PI * 0.75 * dome * side, c = Math.cos(a), s = Math.sin(a);
      return [x * c - (y * r * s), (x * s) / r + y * c];
    }
  }
}

// van de waarden op 0, 1/3, 2/3 en 1 naar de vier controlepunten van de kromme
const toBezier = (p: number[]) => [p[0], (-5 * p[0] + 18 * p[1] - 9 * p[2] + 2 * p[3]) / 6, (2 * p[0] - 9 * p[1] + 18 * p[2] - 5 * p[3]) / 6, p[3]];

/** De 4×4 controlepunten, in 0..1 van het vak (breedte w, hoogte h). */
export function presetMesh(p: WarpPreset, w: number, h: number): Pt[] {
  const r = p.vertical ? w / Math.max(h, 1e-6) : h / Math.max(w, 1e-6);
  const val: Pt[] = [];
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 4; i++) {
      const x = (i / 3) * 2 - 1, y = (j / 3) * 2 - 1;
      let [u, v] = p.vertical ? (shape(p.style, p.bend, y, x, r).reverse() as Pt) : shape(p.style, p.bend, x, y, r);
      // naar één kant toe groter of kleiner
      const sy = 1 + p.h * x, sx = 1 + p.v * y;
      u *= sx;
      v *= sy;
      val.push([(u + 1) / 2, (v + 1) / 2]);
    }
  for (let c = 0; c < 2; c++) {
    for (let j = 0; j < 4; j++) toBezier([0, 1, 2, 3].map((i) => val[j * 4 + i][c])).forEach((q, i) => (val[j * 4 + i][c] = q));
    for (let i = 0; i < 4; i++) toBezier([0, 1, 2, 3].map((j) => val[j * 4 + i][c])).forEach((q, j) => (val[j * 4 + i][c] = q));
  }
  return val;
}

/** Waar een punt van het vak terechtkomt, zonder de omweg langs een net. */
export function presetPoint(p: WarpPreset, box: { x: number; y: number; w: number; h: number }, q: Pt): Pt {
  const r = p.vertical ? box.w / box.h : box.h / box.w;
  const x = ((q[0] - box.x) / box.w) * 2 - 1, y = ((q[1] - box.y) / box.h) * 2 - 1;
  let [u, v] = p.vertical ? (shape(p.style, p.bend, y, x, r).reverse() as Pt) : shape(p.style, p.bend, x, y, r);
  u *= 1 + p.v * y;
  v *= 1 + p.h * x;
  return [box.x + ((u + 1) / 2) * box.w, box.y + ((v + 1) / 2) * box.h];
}

/** Een contour mee vervormen: elk stuk in delen, zodat ook rechte lijnen mooi buigen. */
export function warpSubPath(sp: SubPath, p: WarpPreset, box: { x: number; y: number; w: number; h: number }): SubPath {
  const f = (q: Vec) => presetPoint(p, box, q);
  const step = Math.max(box.w, box.h) / 24;
  const out: SubPath = { closed: sp.closed, anchors: [] };
  const segs = segments(sp);
  // richting op de vervormde kromme: het verschil over een heel klein stukje
  const dir = (s: [Vec, Vec, Vec, Vec], t: number, len: number): Vec => {
    const e = 1e-4, a = f(bez(s, Math.max(0, t - e))), b = f(bez(s, Math.min(1, t + e)));
    const d = Math.min(1, t + e) - Math.max(0, t - e);
    return [((b[0] - a[0]) / d) * (len / 3), ((b[1] - a[1]) / d) * (len / 3)];
  };
  segs.forEach((s, k) => {
    const straight = Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) + Math.hypot(s[3][0] - s[2][0], s[3][1] - s[2][1]) < 1e-9;
    // een rechte lijn heeft geen handgrepen; geef ze die, anders is de snelheid niet gelijkmatig
    const g: [Vec, Vec, Vec, Vec] = straight ? [s[0], [s[0][0] + (s[3][0] - s[0][0]) / 3, s[0][1] + (s[3][1] - s[0][1]) / 3], [s[0][0] + ((s[3][0] - s[0][0]) * 2) / 3, s[0][1] + ((s[3][1] - s[0][1]) * 2) / 3], s[3]] : s;
    const n = Math.max(1, Math.min(24, Math.ceil(Math.hypot(s[3][0] - s[0][0], s[3][1] - s[0][1]) / step)));
    for (let i = 0; i < n; i++) {
      const a = f(bez(g, i / n)), b = f(bez(g, (i + 1) / n)), da = dir(g, i / n, 1 / n), db = dir(g, (i + 1) / n, 1 / n);
      if (!out.anchors.length) out.anchors.push({ p: a, i: a, o: a });
      out.anchors[out.anchors.length - 1].o = [a[0] + da[0], a[1] + da[1]];
      const inn: Vec = [b[0] - db[0], b[1] - db[1]];
      if (sp.closed && k === segs.length - 1 && i === n - 1) out.anchors[0].i = inn;
      else out.anchors.push({ p: b, i: inn, o: b });
    }
  });
  return out;
}

// ---------- vervormen in perspectief ----------

/** Een vlak in de foto: waar het lag (p) en waar het komt (q), hoeken met de klok mee. */
export interface WarpPlane {
  p: Pt[];
  q: Pt[];
}

const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
const inside = (m: Pt) => m[0] >= -1e-9 && m[0] <= 1 + 1e-9 && m[1] >= -1e-9 && m[1] <= 1 + 1e-9;
// punt op rand k (0 boven, 1 rechts, 2 onder, 3 links) recht tegenover (u, v), en hoe zwaar die rand daar weegt
const EDGE: ((u: number, v: number) => [Pt, number])[] = [
  (u, v) => [[u, 0], 1 - v],
  (u, v) => [[1, v], u],
  (u, v) => [[u, 1], v],
  (u, v) => [[0, v], 1 - u],
];

/**
 * De afbeelding voor de hele foto. Elk vlak volgt zijn eigen perspectief; op een gedeelde rand sluiten
 * twee vlakken naadloos aan. Buiten de vlakken gaat de foto vloeiend mee met de dichtstbijzijnde vlakken.
 * Houd gelijk met `planes_map` in engine/src/xform.rs.
 */
export function planesMap(planes: WarpPlane[]): ((p: Pt) => Pt) | null {
  const U: number[][] = [], H: number[][] = [], S: number[][] = [];
  for (const { p, q } of planes) {
    const a = squareToQuad(p), b = squareToQuad(q);
    if (!a || !b) return null;
    const ia = invertH(a);
    S.push(a);
    U.push(ia);
    H.push(mulH(b, ia));
  }
  if (!planes.length) return null;
  // gedeelde randen
  const share = planes.map((A, i) =>
    [0, 1, 2, 3].map((k) => {
      const a = A.p[k], b = A.p[(k + 1) % 4];
      return planes.findIndex((B, j) => j !== i && [0, 1, 2, 3].some((m) => (same(B.p[m], a) && same(B.p[(m + 1) % 4], b)) || (same(B.p[m], b) && same(B.p[(m + 1) % 4], a))));
    }),
  );
  const at = (i: number, x: Pt): Pt => {
    const o = applyH(H[i], x);
    const [u, v] = applyH(U[i], x);
    for (let k = 0; k < 4; k++) {
      const j = share[i][k];
      if (j < 0) continue;
      const [e, w] = EDGE[k](u, v);
      const c = applyH(S[i], e);
      const mine = applyH(H[i], c), theirs = applyH(H[j], c);
      o[0] += ((theirs[0] - mine[0]) / 2) * w;
      o[1] += ((theirs[1] - mine[1]) / 2) * w;
    }
    return o;
  };
  return (x) => {
    for (let i = 0; i < planes.length; i++) if (inside(applyH(U[i], x)) && inPoly(planes[i].p, x)) return at(i, x);
    let sx = 0, sy = 0, sw = 0;
    for (let i = 0; i < planes.length; i++) {
      const c = nearest(planes[i].p, x);
      const dx = x[0] - c[0], dy = x[1] - c[1];
      const d2 = dx * dx + dy * dy;
      const base = at(i, c);
      // recht doortrekken vanaf de rand
      const e = 0.5, m = applyH(H[i], c), mx = applyH(H[i], [c[0] + e, c[1]]), my = applyH(H[i], [c[0], c[1] + e]);
      const X = base[0] + ((mx[0] - m[0]) * dx + (my[0] - m[0]) * dy) / e;
      const Y = base[1] + ((mx[1] - m[1]) * dx + (my[1] - m[1]) * dy) / e;
      const w = 1 / Math.max(d2, 1e-9);
      sx += X * w;
      sy += Y * w;
      sw += w;
    }
    return [sx / sw, sy / sw];
  };
}

export function inPoly(q: Pt[], p: Pt): boolean {
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i], [xj, yj] = q[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Dichtstbijzijnde punt op de rand van een vierhoek. */
export function nearest(q: Pt[], p: Pt): Pt {
  let best = Infinity;
  let out: Pt = q[0];
  for (let k = 0; k < q.length; k++) {
    const a = q[k], b = q[(k + 1) % q.length];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
    const c: Pt = [a[0] + vx * t, a[1] + vy * t];
    const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
    if (d < best) {
      best = d;
      out = c;
    }
  }
  return out;
}

/**
 * Randen die bijna verticaal (of horizontaal) staan, helemaal recht zetten. `edges` zijn paren van
 * hoekpunten; punten die via zulke randen aan elkaar hangen, komen op één lijn.
 */
export function straighten(pts: Pt[], edges: [number, number][], axis: 'v' | 'h', only?: [number, number]): Pt[] {
  const c = axis === 'v' ? 0 : 1;
  const group = pts.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (const [a, b] of only ? [only] : edges) {
    const across = Math.abs(pts[a][c] - pts[b][c]), along = Math.abs(pts[a][1 - c] - pts[b][1 - c]);
    if (across < along * 0.7) group[root(a)] = root(b);
  }
  return pts.map((p, i) => {
    const g = pts.filter((_, j) => root(j) === root(i));
    const m = g.reduce((s, q) => s + q[c], 0) / g.length;
    return c === 0 ? [m, p[1]] : [p[0], m];
  });
}
