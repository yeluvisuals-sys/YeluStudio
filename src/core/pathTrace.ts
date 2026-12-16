// Selectie → pad: randen van een masker volgen, vereenvoudigen en er vloeiende ankerpunten van maken.
import type { Anchor, Vec } from './path';

/** Half float ≥ 0,5 (positieve halve floats zijn monotoon in hun bitpatroon). */
const HALF_HALF = 0x3800;

/**
 * Randvolging: voor elke geselecteerde pixel een gerichte rand waar de buur niet geselecteerd is,
 * zodat de binnenkant rechts ligt (met de klok mee op het scherm). Geeft gesloten lussen van hoekpunten.
 */
export function traceMask(mask: Uint16Array, w: number, h: number, maxEdges = 6_000_000): Vec[][] | null {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && (mask[y * w + x] & 0x7fff) >= HALF_HALF && mask[y * w + x] < 0x8000;
  const W = w + 1;
  // per hoekpunt hoogstens twee uitgaande randen; richting 0=→ 1=↓ 2=← 3=↑
  const out1 = new Map<number, number>();
  const out2 = new Map<number, number>();
  let count = 0;
  const add = (x: number, y: number, dir: number) => {
    const v = y * W + x;
    if (out1.has(v)) out2.set(v, dir);
    else out1.set(v, dir);
    count++;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x, y - 1)) add(x, y, 0);
      if (!inside(x + 1, y)) add(x + 1, y, 1);
      if (!inside(x, y + 1)) add(x + 1, y + 1, 2);
      if (!inside(x - 1, y)) add(x, y + 1, 3);
      if (count > maxEdges) return null;
    }
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const take = (v: number, prevDir: number): number => {
    const a = out1.get(v), b = out2.get(v);
    let dir: number;
    if (a !== undefined && b !== undefined) {
      // zadelpunt: rechtsaf houdt diagonaal rakende pixels gescheiden
      const right = (prevDir + 1) % 4;
      dir = a === right ? a : b === right ? b : a;
    } else dir = (a ?? b)!;
    if (out1.get(v) === dir) {
      if (b !== undefined) {
        out1.set(v, b);
        out2.delete(v);
      } else out1.delete(v);
    } else out2.delete(v);
    return dir;
  };
  const loops: Vec[][] = [];
  for (const start of [...out1.keys()]) {
    while (out1.has(start)) {
      const pts: Vec[] = [];
      let v = start;
      let dir = -1;
      let guard = 0;
      do {
        const nd = take(v, dir < 0 ? 0 : dir);
        const x = v % W, y = (v - x) / W;
        if (nd !== dir) pts.push([x, y]); // alleen hoekpunten bewaren
        dir = nd;
        v = (y + DY[dir]) * W + (x + DX[dir]);
      } while (v !== start && ++guard <= count && (out1.has(v) || v === start));
      if (pts.length >= 3) loops.push(pts);
    }
  }
  return loops;
}

export function polygonArea(p: Vec[]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function rdp(pts: Vec[], tol: number): Vec[] {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  let best = -1, bi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dist = len > 1e-9 ? Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (dist > best) {
      best = dist;
      bi = i;
    }
  }
  if (best <= tol) return [a, b];
  const l = rdp(pts.slice(0, bi + 1), tol);
  const r = rdp(pts.slice(bi), tol);
  return [...l.slice(0, -1), ...r];
}

/** Vereenvoudigt een gesloten lus (Ramer-Douglas-Peucker vanaf twee ver uit elkaar liggende punten). */
export function simplifyClosed(loop: Vec[], tol: number): Vec[] {
  if (loop.length < 4) return loop;
  // trapjes gladstrijken: van korte stapjes (1 pixel) het midden nemen, lange rechte stukken exact houden
  const mids: Vec[] = [];
  const push = (q: Vec) => {
    const l = mids[mids.length - 1];
    if (!l || Math.abs(l[0] - q[0]) > 1e-9 || Math.abs(l[1] - q[1]) > 1e-9) mids.push(q);
  };
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) <= 1.5) push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    else {
      push(p);
      push(q);
    }
  }
  if (mids.length > 1 && mids[0][0] === mids[mids.length - 1][0] && mids[0][1] === mids[mids.length - 1][1]) mids.pop();
  if (mids.length < 4) return mids;
  let far = 0, fd = -1;
  for (let i = 1; i < mids.length; i++) {
    const d = Math.hypot(mids[i][0] - mids[0][0], mids[i][1] - mids[0][1]);
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = rdp(mids.slice(0, far + 1), tol);
  const b = rdp([...mids.slice(far), mids[0]], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Ankerpunten met handgrepen: scherpe hoeken blijven hoekpunten, de rest wordt vloeiend (Catmull-Rom). */
export function fitAnchors(pts: Vec[], cornerDeg = 50): Anchor[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
    const v1: Vec = [p[0] - prev[0], p[1] - prev[1]], v2: Vec = [next[0] - p[0], next[1] - p[1]];
    const l1 = Math.hypot(v1[0], v1[1]), l2 = Math.hypot(v2[0], v2[1]);
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2 || 1);
    const turn = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (turn > cornerDeg) return { p, i: p, o: p };
    let tx = next[0] - prev[0], ty = next[1] - prev[1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    return { p, i: [p[0] - (tx * l1) / 3, p[1] - (ty * l1) / 3], o: [p[0] + (tx * l2) / 3, p[1] + (ty * l2) / 3] };
  });
}
