// Selecteren op kleurgroep, helderheid, huid, gelijke kleuren of scherpte. Alles rekent op RGBA half float en geeft een masker 0…1 (half float).
import { fromHalf, toHalf } from './half';

let half: Float32Array | null = null;
/** Elke half float vooraf uitgerekend (ook die onder nul en boven één). */
export function halfLut(): Float32Array {
  if (half) return half;
  half = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const v = fromHalf(i);
    half[i] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  }
  return half;
}
let unit: Uint16Array | null = null;
/** 0…255 naar half float. */
const byteHalf = () => (unit ??= Uint16Array.from({ length: 256 }, (_, i) => toHalf(i / 255)));

export type RangeKind = 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas' | 'highlights' | 'midtones' | 'shadows' | 'skin';
export const RANGES: { id: RangeKind; nl: string; en: string }[] = [
  { id: 'reds', nl: 'Rode tinten', en: 'Reds' }, { id: 'yellows', nl: 'Gele tinten', en: 'Yellows' }, { id: 'greens', nl: 'Groene tinten', en: 'Greens' },
  { id: 'cyans', nl: 'Cyaan tinten', en: 'Cyans' }, { id: 'blues', nl: 'Blauwe tinten', en: 'Blues' }, { id: 'magentas', nl: 'Magenta tinten', en: 'Magentas' },
  { id: 'highlights', nl: 'Hooglichten', en: 'Highlights' }, { id: 'midtones', nl: 'Middentonen', en: 'Midtones' }, { id: 'shadows', nl: 'Schaduwen', en: 'Shadows' },
  { id: 'skin', nl: 'Huidtinten', en: 'Skin Tones' },
];
const HUES: Partial<Record<RangeKind, number>> = { reds: 0, yellows: 60, greens: 120, cyans: 180, blues: 240, magentas: 300 };
/** Vanaf (of tot) welke helderheid een toon telt, 0…255. */
export const TONE_EDGE: Partial<Record<RangeKind, number>> = { highlights: 190, shadows: 65, midtones: 85 };

const smooth = (a: number, b: number, v: number) => {
  if (b <= a) return v >= a ? 1 : 0;
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Hoe sterk een kleur (0…1) in de groep valt. `soft` 0…200 = hoe geleidelijk, `edge` 0…255 = de grens bij tonen. */
export function rangeWeight(kind: RangeKind, r: number, g: number, b: number, soft: number, edge = TONE_EDGE[kind] ?? 0): number {
  const f = soft / 200;
  if (kind === 'highlights' || kind === 'shadows' || kind === 'midtones') {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, e = edge / 255, s = 0.005 + f * 0.25;
    if (kind === 'highlights') return smooth(e - s, e + s, l);
    if (kind === 'shadows') return 1 - smooth(e - s, e + s, l);
    return smooth(e - s, e + s, l) * (1 - smooth(1 - e - s, 1 - e + s, l));
  }
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
  if (c < 1e-4) return 0;
  let h = mx === r ? ((g - b) / c) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
  h = (h * 60 + 360) % 360;
  const sat = c / mx;
  if (kind === 'skin') {
    const near = Math.abs(h - 22), w = 12 + f * 20;
    return (1 - smooth(w, w + 10, near)) * smooth(0.1, 0.2, sat) * (1 - smooth(0.68, 0.85, sat)) * smooth(0.15, 0.3, mx);
  }
  const d = Math.abs(((h - HUES[kind]! + 540) % 360) - 180), w = 20 + f * 25;
  return (1 - smooth(w, w + 15, d)) * smooth(0.06, 0.06 + 0.3 * (1 - f * 0.7), sat) * smooth(0.02, 0.1, mx);
}

const pause = () => new Promise<void>((r) => setTimeout(r));

/** Masker van het hele beeld; de foto wordt in stukken gedaan zodat de app blijft reageren. */
export async function rangeMask(src: Uint16Array, kind: RangeKind, soft: number, edge: number | undefined, stop: () => boolean): Promise<Uint16Array | null> {
  const n = src.length / 4, H = halfLut(), B = byteHalf(), out = new Uint16Array(n);
  for (let i = 0; i < n; ) {
    const end = Math.min(n, i + 1_500_000);
    for (; i < end; i++) {
      const o = i * 4;
      if (!src[o + 3]) continue;
      out[i] = B[Math.round(255 * H[src[o + 3]] * rangeWeight(kind, H[src[o]], H[src[o + 1]], H[src[o + 2]], soft, edge))];
    }
    await pause();
    if (stop()) return null;
  }
  return out;
}

// ---------- groter maken met gelijke kleuren ----------

const Q = 64;
/** Kleuren uit de selectie, ruimer gemaakt met de tolerantie (0…255); true per vakje van 64 × 64 × 64. */
export function colorSet(src: Uint16Array, sel: Uint16Array, tolerance: number): Uint8Array {
  const H = halfLut(), HALF = 0x3800, count = new Uint32Array(Q * Q * Q);
  let total = 0;
  for (let i = 0; i < sel.length; i++) {
    if (sel[i] < HALF || sel[i] > 0x7c00) continue;
    const o = i * 4, q = (v: number) => Math.min(Q - 1, Math.round(H[v] * (Q - 1)));
    count[(q(src[o]) * Q + q(src[o + 1])) * Q + q(src[o + 2])]++;
    total++;
  }
  // één losse pixel met een heel andere kleur trekt niet de hele foto mee
  const min = Math.max(1, total / 20000);
  let cur = new Uint8Array(count.length);
  for (let i = 0; i < count.length; i++) if (count[i] >= min) cur[i] = 1;
  const r = Math.round((tolerance / 255) * (Q - 1));
  for (const step of [Q * Q, Q, 1]) {
    const next = new Uint8Array(cur.length);
    for (let a = 0; a < Q * Q; a++) {
      const start = step === Q * Q ? a : step === Q ? Math.floor(a / Q) * Q * Q + (a % Q) : a * Q;
      let last = -1e9;
      for (let k = 0; k < Q; k++) { if (cur[start + k * step]) last = k; if (k - last <= r) next[start + k * step] = 1; }
      last = 1e9;
      for (let k = Q - 1; k >= 0; k--) { if (cur[start + k * step]) last = k; if (last - k <= r) next[start + k * step] = 1; }
    }
    cur = next;
  }
  return cur;
}

/** Selectie uitbreiden met gelijke kleuren: alleen aansluitend (Grow) of overal (Similar). */
export function growSimilar(src: Uint16Array, sel: Uint16Array, W: number, h: number, tolerance: number, everywhere: boolean): Uint16Array {
  const H = halfLut(), set = colorSet(src, sel, tolerance), out = sel.slice(), ONE = 0x3c00, HALF = 0x3800;
  const like = (i: number) => {
    const o = i * 4;
    if (!src[o + 3]) return false;
    const q = (v: number) => Math.min(Q - 1, Math.round(H[v] * (Q - 1)));
    return set[(q(src[o]) * Q + q(src[o + 1])) * Q + q(src[o + 2])] === 1;
  };
  if (everywhere) {
    for (let i = 0; i < out.length; i++) if (out[i] !== ONE && like(i)) out[i] = ONE;
    return out;
  }
  let edge: number[] = [];
  const add = (i: number, next: number[]) => {
    if (out[i] !== ONE && like(i)) {
      out[i] = ONE;
      next.push(i);
    }
  };
  for (let i = 0; i < out.length; i++) {
    if (sel[i] < HALF) continue;
    const x = i % W;
    if (x) add(i - 1, edge);
    if (x < W - 1) add(i + 1, edge);
    if (i >= W) add(i - W, edge);
    if (i < W * (h - 1)) add(i + W, edge);
  }
  while (edge.length) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % W;
      if (x) add(i - 1, next);
      if (x < W - 1) add(i + 1, next);
      if (i >= W) add(i - W, next);
      if (i < W * (h - 1)) add(i + W, next);
    }
    edge = next;
  }
  return out;
}

// ---------- scherpe delen ----------

export interface FocusMap { w: number; h: number; cell: number; v: Float32Array; auto: number }

/** Hoeveel fijn detail elk vakje van de foto heeft, 0…1; `auto` is de grens die scherp en onscherp het best scheidt. */
export function focusMap(src: Uint16Array, W: number, h: number): FocusMap {
  const H = halfLut(), cell = Math.max(2, Math.round(Math.max(W, h) / 480));
  const cw = Math.ceil(W / cell), ch = Math.ceil(h / cell), sum = new Float32Array(cw * ch), n = new Uint32Array(cw * ch);
  const g = (i: number) => H[src[i * 4 + 1]] * 0.6 + H[src[i * 4]] * 0.3 + H[src[i * 4 + 2]] * 0.1;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, e = 4 * g(i) - g(i - 1) - g(i + 1) - g(i - W) - g(i + W);
      const c = Math.floor(y / cell) * cw + Math.floor(x / cell);
      sum[c] += e * e;
      n[c]++;
    }
  // logaritme, en dan van stil naar druk op 0…1
  const v = sum.map((s, i) => Math.log(1e-7 + s / Math.max(1, n[i])));
  const sm = box(box(v, cw, ch, 2), cw, ch, 2), sorted = Float32Array.from(sm).sort();
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  for (let i = 0; i < sm.length; i++) sm[i] = hi - lo < 0.2 ? 1 : Math.min(1, Math.max(0, (sm[i] - lo) / (hi - lo)));
  return { w: cw, h: ch, cell, v: sm, auto: otsu(sm) };
}

function box(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (src: Float32Array, n: number, m: number, s: number, t: number) => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < m; j++) {
      const at = (k: number) => src[j * t + Math.min(n - 1, Math.max(0, k)) * s];
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += at(k);
      for (let k = 0; k < n; k++) {
        out[j * t + k * s] = acc / (2 * r + 1);
        acc += at(k + r + 1) - at(k - r);
      }
    }
    return out;
  };
  return pass(pass(a, w, h, 1, w), h, w, w, 1);
}

function otsu(v: Float32Array): number {
  const hist = new Float64Array(100);
  for (const x of v) hist[Math.min(99, Math.floor(x * 100))]++;
  let all = 0;
  for (let i = 0; i < 100; i++) all += i * hist[i];
  let w0 = 0, s0 = 0, best = -1, at = 50;
  for (let i = 0; i < 99; i++) {
    w0 += hist[i];
    s0 += i * hist[i];
    const w1 = v.length - w0;
    if (!w0 || !w1) continue;
    const d = s0 / w0 - (all - s0) / w1, e = w0 * w1 * d * d;
    if (e > best) {
      best = e;
      at = i + 1;
    }
  }
  return at / 100;
}

/** Vakjes boven de grens; kleine losse vlekjes verdwijnen, en gladde stukken binnenin (lak, huid) horen erbij. */
export function focusCells(m: FocusMap, limit: number, fill: boolean): Float32Array {
  const on = Uint8Array.from(m.v, (x) => (x >= limit ? 1 : 0)), N = on.length;
  const areas = (want: number, each: (cells: number[], edge: boolean) => void) => {
    const seen = new Uint8Array(N);
    for (let s = 0; s < N; s++) {
      if (seen[s] || on[s] !== want) continue;
      const q = [s];
      seen[s] = 1;
      let edge = false;
      for (let k = 0; k < q.length; k++) {
        const i = q[k], x = i % m.w, y = Math.floor(i / m.w);
        if (!x || !y || x === m.w - 1 || y === m.h - 1) edge = true;
        for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < m.w - 1], [i - m.w, y > 0], [i + m.w, y < m.h - 1]] as [number, boolean][]) if (ok && !seen[j] && on[j] === want) {
          seen[j] = 1;
          q.push(j);
        }
      }
      each(q, edge);
    }
  };
  areas(1, (q) => q.length < N * 0.0015 && q.forEach((i) => (on[i] = 0)));
  areas(0, (q, edge) => !edge && (fill ? q.length < N * 0.2 : q.length < N * 0.0015) && q.forEach((i) => (on[i] = 1)));
  return box(Float32Array.from(on), m.w, m.h, 1);
}

/** Van vakjes naar een masker op volle grootte. */
export function cellsToMask(m: FocusMap, a: Float32Array, W: number, h: number): Uint16Array {
  const B = byteHalf(), out = new Uint16Array(W * h);
  const at = (x: number, y: number) => a[Math.min(m.h - 1, Math.max(0, y)) * m.w + Math.min(m.w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / m.cell - 0.5, y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / m.cell - 0.5, x0 = Math.floor(fx), tx = fx - x0;
      const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      out[y * W + x] = B[Math.round(255 * smooth(0.3, 0.7, v))];
    }
  }
  return out;
}
