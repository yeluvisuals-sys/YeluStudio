// Selecties. Een selectie is een grijswaardenmasker in tegels (0 = niet, 1 = volledig
// geselecteerd, ertussen = zacht). Vormen worden hier op de processor omgezet naar dekking per
// pixel (met anti-aliasing); combineren en verfijnen gebeurt op de videokaart.
import { TILE, tileKey } from './document';
export type { Selection } from './document';

/** Nieuw, toevoegen (Shift), aftrekken (Alt), doorsnede (Shift+Alt). */
export type SelectMode = 'replace' | 'add' | 'subtract' | 'intersect';
export const SELECT_MODES: { id: SelectMode; nl: string; en: string }[] = [
  { id: 'replace', nl: 'Nieuwe selectie', en: 'New Selection' },
  { id: 'add', nl: 'Toevoegen aan selectie (Shift)', en: 'Add to Selection' },
  { id: 'subtract', nl: 'Aftrekken van selectie (Alt)', en: 'Subtract from Selection' },
  { id: 'intersect', nl: 'Doorsnede met selectie (Shift+Alt)', en: 'Intersect with Selection' },
];

export type Pt = [number, number];

/** Rechthoek als veelhoek. */
export function rectPoly(x0: number, y0: number, x1: number, y1: number): Pt[] {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  return [[ax, ay], [bx, ay], [bx, by], [ax, by]];
}

/** Ellips binnen een rechthoek, als veelhoek met genoeg punten voor een gladde rand. */
export function ellipsePoly(x0: number, y0: number, x1: number, y1: number): Pt[] {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  // stappen zodat de afwijking van de echte ellips onder 0,05 pixel blijft
  const r = Math.max(rx, ry, 1);
  const n = Math.max(16, Math.min(20000, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.05 / r)))));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Kubische bezier naar punten (voor paden). */
export function flattenCubic(p0: Pt, c1: Pt, c2: Pt, p3: Pt, out: Pt[], tol = 0.2) {
  const d = Math.hypot(c1[0] - p0[0], c1[1] - p0[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(p3[0] - c2[0], p3[1] - c2[1]);
  const n = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(d / tol))));
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
    out.push([a * p0[0] + b * c1[0] + c * c2[0] + e * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + e * p3[1]]);
  }
}

export type CoverageTile = { key: string; full: true } | { key: string; data: Float32Array };

const SUB = 4; // deelrijen per pixelrij (verticale anti-aliasing)

interface Edge {
  x0: number; y0: number; x1: number; y1: number; dir: number;
}


/**
 * Zet veelhoeken (gesloten, regel "nonzero") om naar dekking per documenttegel.
 * Tegels zonder dekking komen niet in het resultaat; volledig bedekte tegels krijgen `full`.
 * Horizontaal wordt de dekking exact per pixel berekend, verticaal met 4 deelrijen.
 */
export function rasterize(polys: Pt[][], docW: number, docH: number, antiAlias = true): CoverageTile[] {
  const edges: Edge[] = [];
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const poly of polys) {
    if (poly.length < 3) continue;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      minX = Math.min(minX, a[0]); maxX = Math.max(maxX, a[0]);
      minY = Math.min(minY, a[1]); maxY = Math.max(maxY, a[1]);
      if (a[1] === b[1]) continue;
      if (a[1] < b[1]) edges.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], dir: 1 });
      else edges.push({ x0: b[0], y0: b[1], x1: a[0], y1: a[1], dir: -1 });
    }
  }
  if (!edges.length) return [];
  const py0 = Math.max(0, Math.floor(minY));
  const py1 = Math.min(docH, Math.ceil(maxY));
  const px0 = Math.max(0, Math.floor(minX));
  const px1 = Math.min(docW, Math.ceil(maxX));
  if (py1 <= py0 || px1 <= px0) return [];
  edges.sort((a, b) => a.y0 - b.y0);

  const out: CoverageTile[] = [];
  const tx0 = Math.floor(px0 / TILE), tx1 = Math.floor((px1 - 1) / TILE);
  const rowW = (tx1 - tx0 + 1) * TILE;
  const baseX = tx0 * TILE;
  const row = new Float32Array(rowW + 2); // dekking van randpixels
  const delta = new Float32Array(rowW + 2); // verschilrij voor de binnenkant van spans
  const tmp = new Float32Array(TILE);
  const active: Edge[] = [];
  let next = 0;
  const xs: { x: number; d: number }[] = [];
  const subs = antiAlias ? SUB : 1;
  const w = 1 / subs;
  const touched: number[] = [];

  for (let ty = Math.floor(py0 / TILE); ty <= Math.floor((py1 - 1) / TILE); ty++) {
    const bufs = new Map<number, Float32Array>();
    const fullRows = new Map<number, number>(); // aantal volledig bedekte rijen per tegel
    const yA = Math.max(py0, ty * TILE), yB = Math.min(py1, (ty + 1) * TILE);
    for (let y = yA; y < yB; y++) {
      for (let s = 0; s < subs; s++) {
        const sy = antiAlias ? y + (s + 0.5) / subs : y + 0.5;
        while (next < edges.length && edges[next].y0 <= sy) active.push(edges[next++]);
        xs.length = 0;
        for (let i = active.length - 1; i >= 0; i--) {
          const e = active[i];
          if (e.y1 <= sy) {
            active.splice(i, 1);
            continue;
          }
          xs.push({ x: e.x0 + ((sy - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), d: e.dir });
        }
        if (xs.length < 2) continue;
        xs.sort((a, b) => a.x - b.x);
        let wind = 0;
        for (let i = 0; i < xs.length - 1; i++) {
          wind += xs[i].d;
          if (wind === 0) continue;
          addSpan(row, delta, xs[i].x - baseX, xs[i + 1].x - baseX, rowW, w, antiAlias, touched);
        }
      }
      if (!touched.length) continue;
      // rij verdelen over de tegels: tussen aangeraakte pixels is de dekking constant
      touched.sort((p, q) => p - q);
      let acc = 0;
      let ti = 0;
      const ta = Math.floor(touched[0] / TILE);
      const tb = Math.min(tx1 - tx0, Math.floor(touched[touched.length - 1] / TILE) + (acc ? 1 : 0));
      for (let t = ta; t <= tx1 - tx0; t++) {
        if (t > tb && Math.abs(acc) < 1e-6) break;
        const tx = tx0 + t;
        const off = t * TILE;
        const tw = Math.min(TILE, docW - tx * TILE);
        let sum = 0;
        let ones = 0;
        let x = 0;
        const flat = (to: number) => {
          if (to <= x) return;
          const v = acc >= 0.9999 ? 1 : acc <= 1e-6 ? 0 : acc;
          tmp.fill(v, x, to);
          sum += v * (to - x);
          if (v === 1) ones += Math.max(0, Math.min(to, tw) - x);
        };
        while (ti < touched.length && touched[ti] < off + TILE) {
          const i = touched[ti++];
          if (ti < touched.length && touched[ti] === i) continue; // dubbel
          flat(i - off);
          acc += delta[i];
          let v = row[i] + acc;
          row[i] = 0;
          delta[i] = 0;
          v = v >= 0.9999 ? 1 : v <= 1e-6 ? 0 : v;
          tmp[i - off] = v;
          sum += v;
          if (v === 1 && i - off < tw) ones++;
          x = i - off + 1;
        }
        flat(TILE);
        x = TILE;
        if (sum === 0) continue;
        let buf = bufs.get(tx);
        if (!buf) bufs.set(tx, (buf = new Float32Array(TILE * TILE)));
        buf.set(tmp, (y - ty * TILE) * TILE);
        if (ones === tw) fullRows.set(tx, (fullRows.get(tx) ?? 0) + 1);
      }
      touched.length = 0;
      row[rowW] = 0;
      delta[rowW] = 0;
    }
    for (const [tx, buf] of bufs) {
      // een tegel is "vol" als elke documentrij erin volledig bedekt is
      const th = Math.min(TILE, docH - ty * TILE);
      const full = (fullRows.get(tx) ?? 0) === th;
      out.push(full ? { key: tileKey(tx, ty), full: true } : { key: tileKey(tx, ty), data: buf });
    }
  }
  return out;
}

/** Voegt dekking w toe voor het interval [a, b) (in pixels, mag fractioneel). */
function addSpan(row: Float32Array, delta: Float32Array, a: number, b: number, len: number, w: number, antiAlias: boolean, touched: number[]) {
  if (!antiAlias) {
    // pixelcentra binnen het interval
    const i0 = Math.max(0, Math.ceil(a - 0.5)), i1 = Math.min(len, Math.ceil(b - 0.5));
    if (i1 <= i0) return;
    delta[i0] += w;
    delta[i1] -= w;
    touched.push(i0, i1);
    return;
  }
  if (b <= 0 || a >= len) return;
  a = Math.max(0, a);
  b = Math.min(len, b);
  const ia = Math.floor(a), ib = Math.floor(b);
  if (ia === ib) {
    row[ia] += (b - a) * w;
    touched.push(ia);
    return;
  }
  row[ia] += (ia + 1 - a) * w;
  delta[ia + 1] += w;
  delta[ib] -= w;
  touched.push(ia, ia + 1, ib);
  if (ib < len) {
    row[ib] += (b - ib) * w;
  }
}

/** Afstand tussen twee punten. */
export function dist(a: Pt, b: Pt) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
