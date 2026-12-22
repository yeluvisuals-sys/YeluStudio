// Penseelpunten en hun gedrag: welke stempels (plaats, grootte, hoek, ...) een streek zet.
// Dit is zuivere rekenkunde; het tekenen zelf gebeurt op de videokaart (gpu/brush.ts).
import type { PatternRef } from './adjust';

/** Verwijzing naar een penseelpunt met een eigen vorm; de grijswaarden staan apart (ingebouwd of op schijf). */
export interface TipRef {
  id: string;
  name: string;
  w: number;
  h: number;
}

export interface BrushTexture {
  pattern: PatternRef;
  /** 1 = ware grootte */
  scale: number;
  /** 0..1 */
  depth: number;
  mode: 'multiply' | 'subtract';
  invert: boolean;
}

export interface BrushDyn {
  /** graden, tegen de klok in */
  angle: number;
  /** 0.01..1 */
  roundness: number;
  /** de punt draait mee met de richting van de streek */
  followDirection: boolean;
  sizeJitter: number;
  /** kleinste grootte bij variatie (0..1) */
  minSize: number;
  angleJitter: number;
  roundJitter: number;
  /** willekeurig spiegelen */
  flipX: boolean;
  flipY: boolean;
  /** 0..10: afstand tot de streek in penseelgroottes */
  scatter: number;
  bothAxes: boolean;
  /** stempels per stap */
  count: number;
  countJitter: number;
  /** variatie van de dekking per stempel */
  flowJitter: number;
  texture: BrushTexture | null;
  /** aquarelrand: het midden van de streek wordt lichter */
  wetEdges: boolean;
}

export const NO_DYN: BrushDyn = {
  angle: 0, roundness: 1, followDirection: false, sizeJitter: 0, minSize: 0, angleJitter: 0, roundJitter: 0, flipX: false, flipY: false,
  scatter: 0, bothAxes: false, count: 1, countJitter: 0, flowJitter: 0, texture: null, wetEdges: false,
};

export type SymmetryType = 'vertical' | 'horizontal' | 'both' | 'diagonal' | 'radial' | 'mandala';
export interface Symmetry {
  type: SymmetryType;
  /** aantal delen bij radiaal en mandala */
  n: number;
  /** midden in documentpixels */
  cx: number;
  cy: number;
}

export interface Dab {
  x: number;
  y: number;
  r: number;
  /** radialen, met de klok mee op het scherm (y naar beneden) */
  angle: number;
  round: number;
  flow: number;
  /** punt gespiegeld over zijn eigen verticale / horizontale as */
  fx: boolean;
  fy: boolean;
}

/** Vaste toevalsreeks (mulberry32): dezelfde streek geeft altijd hetzelfde resultaat. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** De stempels voor één stap op (x, y); `dir` is de richting van de streek in radialen (y naar beneden). */
export function dabsAt(x: number, y: number, dir: number, size: number, flow: number, dyn: BrushDyn, rnd: () => number, out: Dab[]) {
  const n = Math.max(1, Math.round(dyn.count * (1 - dyn.countJitter * rnd())));
  for (let i = 0; i < n; i++) {
    const r = (size / 2) * Math.max(dyn.minSize, 1 - dyn.sizeJitter * rnd());
    let px = x, py = y;
    if (dyn.scatter > 0) {
      const across = (rnd() * 2 - 1) * dyn.scatter * size;
      const along = dyn.bothAxes ? (rnd() * 2 - 1) * dyn.scatter * size : 0;
      px += Math.cos(dir) * along - Math.sin(dir) * across;
      py += Math.sin(dir) * along + Math.cos(dir) * across;
    }
    const a = (-dyn.angle * Math.PI) / 180 + (dyn.followDirection ? dir : 0) + (rnd() * 2 - 1) * Math.PI * dyn.angleJitter;
    const round = Math.max(0.01, dyn.roundness * (1 - dyn.roundJitter * rnd()));
    out.push({ x: px, y: py, r: Math.max(0.25, r), angle: a, round, flow: flow * (1 - dyn.flowJitter * rnd()), fx: dyn.flipX && rnd() < 0.5, fy: dyn.flipY && rnd() < 0.5 });
  }
}

/** Zet de gespiegelde en gedraaide kopieën van elke stempel erbij. */
export function applySymmetry(dabs: Dab[], s: Symmetry | null | undefined): Dab[] {
  if (!s) return dabs;
  const out: Dab[] = [];
  // spiegelen over een as door het midden met richting `ax`
  const mirror = (d: Dab, ax: number): Dab => {
    const dx = d.x - s.cx, dy = d.y - s.cy;
    const c = Math.cos(2 * ax), q = Math.sin(2 * ax);
    // een gespiegelde punt = dezelfde punt, zelf gespiegeld (over haar horizontale as) en gedraaid
    return { ...d, x: s.cx + dx * c + dy * q, y: s.cy + dx * q - dy * c, angle: 2 * ax - d.angle, fy: !d.fy };
  };
  const turn = (d: Dab, a: number): Dab => {
    const dx = d.x - s.cx, dy = d.y - s.cy;
    const c = Math.cos(a), q = Math.sin(a);
    return { ...d, x: s.cx + dx * c - dy * q, y: s.cy + dx * q + dy * c, angle: d.angle + a };
  };
  for (const d of dabs) {
    out.push(d);
    if (s.type === 'vertical') out.push(mirror(d, Math.PI / 2));
    else if (s.type === 'horizontal') out.push(mirror(d, 0));
    else if (s.type === 'diagonal') out.push(mirror(d, Math.PI / 4));
    else if (s.type === 'both') out.push(mirror(d, Math.PI / 2), mirror(d, 0), turn(d, Math.PI));
    else {
      const n = Math.max(2, Math.min(24, Math.round(s.n)));
      if (s.type === 'mandala') out.push(mirror(d, -Math.PI / 2));
      for (let i = 1; i < n; i++) {
        const t = turn(d, (i * 2 * Math.PI) / n);
        out.push(t);
        if (s.type === 'mandala') out.push(mirror(t, -Math.PI / 2));
      }
    }
  }
  return out;
}

/** De assen van een symmetrie (hoeken in radialen, door het midden), om te tonen. */
export function symmetryAxes(s: Symmetry): { angle: number; half: boolean }[] {
  const H = Math.PI / 2;
  switch (s.type) {
    case 'vertical': return [{ angle: H, half: false }];
    case 'horizontal': return [{ angle: 0, half: false }];
    case 'both': return [{ angle: H, half: false }, { angle: 0, half: false }];
    case 'diagonal': return [{ angle: Math.PI / 4, half: false }];
    default: return Array.from({ length: Math.max(2, Math.min(24, Math.round(s.n))) }, (_, i) => ({ angle: -H + (i * 2 * Math.PI) / Math.max(2, Math.round(s.n)), half: true }));
  }
}

// ---------- ingebouwde penseelpunten ----------

type Tip = { id: string; name: string; en: string; w: number; h: number; draw: (g: Uint8Array, w: number, h: number) => void };

const blob = (g: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number, soft = 1) => {
  for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(h - 1, cy + r + 1); y++)
    for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(w - 1, cx + r + 1); x++) {
      const k = Math.min(1, Math.max(0, (r - Math.hypot(x - cx, y - cy)) / soft + 0.5)) * v;
      const i = y * w + x;
      g[i] = Math.max(g[i], Math.round(k * 255));
    }
};
/** vloeiende ruis in 0..1 op rooster `cell` */
const noiseField = (seed: number) => {
  const h = (x: number, y: number) => rng((x * 374761393 + y * 668265263 + seed * 982451653) | 0)();
  return (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    return (h(ix, iy) * (1 - su) + h(ix + 1, iy) * su) * (1 - sv) + (h(ix, iy + 1) * (1 - su) + h(ix + 1, iy + 1) * su) * sv;
  };
};

const TIPS: Tip[] = [
  {
    id: 'krijt', name: 'Krijt', en: 'Chalk', w: 128, h: 128,
    draw: (g, w, h) => {
      const n = noiseField(3), m = noiseField(9);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2);
        const rim = 0.84 + (n(x / 14, y / 14) - 0.5) * 0.34;
        const inside = Math.min(1, Math.max(0, (rim - Math.hypot(dx, dy)) * 14));
        g[y * w + x] = Math.round(255 * inside * Math.min(1, Math.max(0, (m(x / 2.6, y / 2.6) * 0.7 + n(x / 7, y / 7) * 0.5 - 0.34) * 3.4)));
      }
    },
  },
  {
    id: 'spetters', name: 'Spetters', en: 'Spatter', w: 160, h: 160,
    draw: (g, w, h) => {
      const r = rng(41);
      for (let i = 0; i < 90; i++) {
        const a = r() * Math.PI * 2, d = Math.pow(r(), 0.75) * w * 0.44;
        blob(g, w, h, w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, 1.2 + Math.pow(r(), 3) * 11 * (1 - d / w), 0.75 + r() * 0.25, 1.4);
      }
    },
  },
  {
    id: 'droog', name: 'Droge borstel', en: 'Dry Brush', w: 160, h: 64,
    draw: (g, w, h) => {
      const r = rng(17);
      for (let i = 0; i < 150; i++) {
        const x = 5 + r() * (w - 10), edge = 1 - Math.pow(Math.abs(x / w - 0.5) * 2, 3) * 0.6;
        blob(g, w, h, x, h / 2 + (r() - 0.5) * (h - 12) * edge, 0.8 + r() * 2.1, 0.35 + r() * 0.65, 1.3);
      }
    },
  },
  {
    id: 'spons', name: 'Spons', en: 'Sponge', w: 192, h: 192,
    draw: (g, w, h) => {
      const n = noiseField(23), m = noiseField(5);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2);
        const e = Math.min(1, Math.max(0, (0.9 + (n(x / 26, y / 26) - 0.5) * 0.4 - d) * 6));
        g[y * w + x] = Math.round(255 * e * Math.min(1, Math.max(0, (n(x / 11, y / 11) * 0.6 + m(x / 5, y / 5) * 0.55 - 0.5) * 5)));
      }
    },
  },
  {
    id: 'rook', name: 'Rook', en: 'Smoke', w: 256, h: 256,
    draw: (g, w, h) => {
      const n = noiseField(77);
      const f = (x: number, y: number) => n(x, y) * 0.5 + n(x * 2.1, y * 2.1) * 0.27 + n(x * 4.3, y * 4.3) * 0.15 + n(x * 8.7, y * 8.7) * 0.08;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2);
        const v = f(x / 46 + f(x / 60, y / 60) * 1.8, y / 46);
        g[y * w + x] = Math.round(255 * Math.max(0, 1 - d * d) ** 1.5 * Math.min(1, Math.max(0, (v - 0.28) * 2.2)) * 0.8);
      }
    },
  },
  {
    id: 'blad', name: 'Blad', en: 'Leaf', w: 160, h: 80,
    draw: (g, w, h) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const t = (x - 8) / (w - 30), dy = y - h / 2 + 0.5;
        const half = t > 0 && t < 1 ? Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.9) * h * 0.44 : 0;
        let v = Math.min(1, Math.max(0, half - Math.abs(dy)));
        const vein = Math.min(Math.abs(dy) - 0.4, Math.abs((((x + Math.abs(dy) * -0.9) % 18) + 18) % 18 - 9) - 0.2);
        v *= 0.55 + 0.45 * Math.min(1, Math.max(0, vein));
        if (t >= 0.97 && x < w - 3) v = Math.max(v, Math.min(1, Math.max(0, 2.2 - Math.abs(dy))));
        g[y * w + x] = Math.round(v * 255);
      }
    },
  },
  {
    id: 'ster', name: 'Ster', en: 'Star', w: 128, h: 128,
    draw: (g, w, h) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = Math.abs(x - w / 2 + 0.5) / (w / 2), dy = Math.abs(y - h / 2 + 0.5) / (h / 2);
        const ray = Math.max(0, 1 - dx) ** 2 * Math.exp(-dy * 42 * (0.4 + dx)) + Math.max(0, 1 - dy) ** 2 * Math.exp(-dx * 42 * (0.4 + dy));
        g[y * w + x] = Math.round(255 * Math.min(1, ray + Math.exp(-(dx * dx + dy * dy) * 90)));
      }
    },
  },
  {
    id: 'vlak', name: 'Vierkant', en: 'Square', w: 64, h: 64,
    draw: (g, w) => { for (let i = 0; i < g.length; i++) { const x = i % w, y = (i / w) | 0; g[i] = x > 0 && y > 0 && x < w - 1 && y < w - 1 ? 255 : 0; } },
  },
];

export const BUILTIN_TIPS: (TipRef & { en: string })[] = TIPS.map(({ id, name, en, w, h }) => ({ id: 'in-' + id, name, en, w, h }));

export function builtinTip(id: string): TipRef | null {
  const t = BUILTIN_TIPS.find((x) => x.id === id);
  return t ? { id: t.id, name: t.name, w: t.w, h: t.h } : null;
}

/** Grijswaarden (0 = niets, 255 = vol) van een ingebouwde punt. */
export function builtinTipPixels(id: string): Uint8Array | null {
  const t = TIPS.find((x) => 'in-' + x.id === id);
  if (!t) return null;
  const g = new Uint8Array(t.w * t.h);
  t.draw(g, t.w, t.h);
  return g;
}

/** Verkleint grijswaarden tot hoogstens `max` aan de langste zijde (gemiddelde per vak). */
export function shrinkGray(px: Uint8Array, w: number, h: number, max: number): { w: number; h: number; px: Uint8Array } {
  const k = Math.min(1, max / Math.max(w, h));
  if (k === 1) return { w, h, px };
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor((y * h) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor((x * w) / W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / W));
      let s = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) s += px[j * w + i];
      out[y * W + x] = Math.round(s / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { w: W, h: H, px: out };
}

/** Knipt lege randen weg; null als er niets te zien is. */
export function trimGray(px: Uint8Array, w: number, h: number): { w: number; h: number; px: Uint8Array } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[y * w + x] > 2) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return null;
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) out.set(px.subarray((y0 + y) * w + x0, (y0 + y) * w + x1 + 1), y * W);
  return { w: W, h: H, px: out };
}
