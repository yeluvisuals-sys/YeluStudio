// Penselen als voorinstelling: ingebouwde sets, eigen sets en het inlezen van .abr-bestanden van Photoshop.
import type { Abr, Brush, BrushDynamics } from 'ag-psd/dist-es/abr';
import { builtinPattern, PATTERN_MAX, patternRef } from './pattern';
import type { PatternRef } from './adjust';
import { builtinTip, builtinTipPixels, shrinkGray, trimGray, type BrushDyn, type TipRef } from './brushDabs';

export interface BrushPreset {
  id: string;
  name: string;
  /** naam van de set */
  group: string;
  size: number;
  hardness: number;
  spacing: number;
  tip: OwnTip | null;
  dyn: Partial<BrushDyn>;
  /** alleen als ze bij het penseel bewaard zijn */
  opacity?: number;
  flow?: number;
}
/** Eigen punt: met een klein voorbeeld (grijswaarden, base64) voor lijsten en de omtrek op het canvas. */
export interface OwnTip extends TipRef {
  thumb?: string;
}

export const THUMB = 64;
export const TIP_MAX = 1600;

const b64 = (px: Uint8Array) => {
  let s = '';
  for (let i = 0; i < px.length; i += 8192) s += String.fromCharCode(...px.subarray(i, i + 8192));
  return btoa(s);
};
export const toBase64 = b64;
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const px = new Uint8Array(bin.length);
  for (let i = 0; i < px.length; i++) px[i] = bin.charCodeAt(i);
  return px;
}

/** Eigen punt uit grijswaarden (255 = verf): lege rand eraf, verkleind als ze te groot is. */
export function makeTip(id: string, name: string, px: Uint8Array, w: number, h: number): { tip: OwnTip; px: Uint8Array } | null {
  const t = trimGray(px, w, h);
  if (!t) return null;
  const s = shrinkGray(t.px, t.w, t.h, TIP_MAX);
  return { tip: { id, name, w: s.w, h: s.h, thumb: b64(shrinkGray(s.px, s.w, s.h, THUMB).px) }, px: s.px };
}

const thumbs = new Map<string, { w: number; h: number; px: Uint8Array }>();
/** Klein voorbeeld van een punt. */
export function tipThumb(t: OwnTip): { w: number; h: number; px: Uint8Array } | null {
  const hit = thumbs.get(t.id);
  if (hit) return hit;
  const own = builtinTipPixels(t.id);
  const k = Math.min(1, THUMB / Math.max(t.w, t.h));
  const r = own ? shrinkGray(own, t.w, t.h, THUMB) : t.thumb ? { w: Math.max(1, Math.round(t.w * k)), h: Math.max(1, Math.round(t.h * k)), px: fromBase64(t.thumb) } : null;
  if (!r || r.px.length < r.w * r.h) return null;
  thumbs.set(t.id, r);
  return r;
}

const outlines = new Map<string, Float32Array>();
/** Omtrek van een punt als lijnstukken x0,y0,x1,y1 in -1..1 (langste zijde), langs de pixelranden van het voorbeeld. */
export function tipOutline(t: OwnTip): Float32Array {
  const hit = outlines.get(t.id);
  if (hit) return hit;
  const s = tipThumb(t);
  const out: number[] = [];
  if (s) {
    const m = Math.max(s.w, s.h) / 2;
    let top = 0;
    for (const v of s.px) if (v > top) top = v;
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < s.w && y < s.h && s.px[y * s.w + x] > top * 0.35;
    const add = (x0: number, y0: number, x1: number, y1: number) => out.push((x0 - s.w / 2) / m, (y0 - s.h / 2) / m, (x1 - s.w / 2) / m, (y1 - s.h / 2) / m);
    // horizontale randen, aaneengesloten stukken samen
    for (let y = 0; y <= s.h; y++) for (let x = 0; x < s.w; ) {
      if (on(x, y) === on(x, y - 1)) { x++; continue; }
      const a = x;
      while (x < s.w && on(x, y) !== on(x, y - 1)) x++;
      add(a, y, x, y);
    }
    for (let x = 0; x <= s.w; x++) for (let y = 0; y < s.h; ) {
      if (on(x, y) === on(x - 1, y)) { y++; continue; }
      const a = y;
      while (y < s.h && on(x, y) !== on(x - 1, y)) y++;
      add(x, a, x, y);
    }
  }
  const f = new Float32Array(out);
  outlines.set(t.id, f);
  return f;
}

const P = (id: string, group: string, name: string, size: number, o: Partial<Omit<BrushPreset, 'tip'>> & { tip?: string } = {}): BrushPreset => ({
  id: 'in-' + id, name, group, size, hardness: o.hardness ?? 1, spacing: o.spacing ?? 0.1, dyn: o.dyn ?? {}, tip: o.tip ? builtinTip('in-' + o.tip) : null, opacity: o.opacity, flow: o.flow,
});
const paper = (depth: number, scale = 1) => ({ pattern: builtinPattern('paper'), scale, depth, mode: 'subtract' as const, invert: false });

export const BUILTIN_BRUSHES: BrushPreset[] = [
  P('zacht', 'Basis', 'Zacht rond', 100, { hardness: 0 }),
  P('hard', 'Basis', 'Hard rond', 30, { hardness: 0.95 }),
  P('kalli', 'Basis', 'Kalligrafie', 40, { hardness: 0.9, spacing: 0.04, dyn: { roundness: 0.2, angle: 40 } }),
  P('vierkant', 'Basis', 'Vierkant', 40, { tip: 'vlak', spacing: 0.08 }),
  P('krijt', 'Natuurlijk', 'Krijt', 70, { tip: 'krijt', spacing: 0.12, dyn: { angleJitter: 1, sizeJitter: 0.15, minSize: 0.5 } }),
  P('potlood', 'Natuurlijk', 'Schetspotlood', 8, { hardness: 0.6, spacing: 0.15, opacity: 0.85, dyn: { sizeJitter: 0.35, flowJitter: 0.5, texture: { ...paper(0.75, 0.6), pattern: builtinPattern('paper') } } }),
  P('droog', 'Natuurlijk', 'Droge borstel', 120, { tip: 'droog', spacing: 0.02, flow: 0.6, dyn: { followDirection: true, angle: 90 } }),
  P('spons', 'Natuurlijk', 'Spons', 140, { tip: 'spons', spacing: 0.4, flow: 0.8, dyn: { angleJitter: 1, scatter: 0.15, bothAxes: true } }),
  P('aquarel', 'Natuurlijk', 'Aquarel', 140, { hardness: 0.75, spacing: 0.08, flow: 0.5, opacity: 0.7, dyn: { wetEdges: true, sizeJitter: 0.25, minSize: 0.5, texture: paper(0.35) } }),
  P('spetters', 'Effecten', 'Spetters', 160, { tip: 'spetters', spacing: 0.55, dyn: { angleJitter: 1, sizeJitter: 0.6, minSize: 0.2, scatter: 0.6, bothAxes: true } }),
  P('rook', 'Effecten', 'Rook en mist', 400, { tip: 'rook', spacing: 0.22, flow: 0.25, dyn: { angleJitter: 1, sizeJitter: 0.35, minSize: 0.4, scatter: 0.15, bothAxes: true, flowJitter: 0.4 } }),
  P('bladeren', 'Effecten', 'Bladeren', 70, { tip: 'blad', spacing: 0.6, dyn: { angleJitter: 1, sizeJitter: 0.6, minSize: 0.3, scatter: 1.4, bothAxes: true, count: 2, countJitter: 0.5, roundJitter: 0.4 } }),
  P('sterren', 'Effecten', 'Sterren', 60, { tip: 'ster', spacing: 1.1, dyn: { sizeJitter: 0.9, minSize: 0.08, scatter: 3, bothAxes: true, count: 3, countJitter: 0.6, flowJitter: 0.6 } }),
  P('bokeh', 'Effecten', 'Lichtbollen', 120, { hardness: 0.92, spacing: 0.9, dyn: { sizeJitter: 0.7, minSize: 0.2, scatter: 2.2, bothAxes: true, count: 1, flowJitter: 0.85 } }),
];

// ---------- .abr ----------

const clean = (s: string | undefined, d: string) => (s ?? '').replace(/^\$\$\$[^=]*=/, '').replace(/\0/g, '').trim().slice(0, 80) || d;
const clamp = (v: number, a: number, b: number, d: number) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
const jit = (d?: BrushDynamics) => clamp(d?.jitter ?? 0, 0, 1, 0);

export interface AbrResult {
  presets: BrushPreset[];
  tips: { tip: OwnTip; px: Uint8Array }[];
  /** borstelharen en slijtpunten: vorm die YeluStudio niet kent */
  skipped: number;
  /** penselen met een tweede punt of kleurvariatie, die zonder dat ingelezen zijn */
  simplified: number;
}

export function presetsFromAbr(abr: Abr, set: string, uid: () => string): AbrResult {
  const tips = new Map<string, { tip: OwnTip; px: Uint8Array }>();
  const res: AbrResult = { presets: [], tips: [], skipped: 0, simplified: 0 };
  const tipOf = (sampleId: string, name: string) => {
    const hit = tips.get(sampleId);
    if (hit) return hit.tip;
    const s = abr.samples.find((x) => x.id === sampleId);
    const t = s && makeTip(uid(), name, s.alpha, s.bounds.w, s.bounds.h);
    if (!t) return null;
    tips.set(sampleId, t);
    return t.tip;
  };
  const patterns = new Map<string, PatternRef>();
  const patternOf = (id: string, name: string): { ref: PatternRef; k: number } | null => {
    const p = abr.patterns.find((x) => x.id === id);
    if (!p) return null;
    const { w, h } = p.bounds;
    const k = Math.min(1, PATTERN_MAX / Math.max(w, h));
    const hit = patterns.get(id);
    if (hit) return { ref: hit, k };
    const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    const out = new Uint8Array(W * H * 4);
    const plane = new Uint8Array(w * h);
    for (let c = 0; c < 4; c++) {
      for (let i = 0; i < plane.length; i++) plane[i] = p.data[i * 4 + c];
      const s = shrinkGray(plane, w, h, PATTERN_MAX);
      if (s.w !== W || s.h !== H) return null;
      for (let i = 0; i < s.px.length; i++) out[i * 4 + c] = s.px[i];
    }
    const ref = patternRef(clean(name, 'Textuur'), { w: W, h: H, px: out });
    patterns.set(id, ref);
    return { ref, k };
  };
  const add = (b: Brush, i: number) => {
    const sh = b.shape;
    if (sh.type !== 'computed' && sh.type !== 'sampled') return void res.skipped++;
    const name = clean(b.name || (sh.type === 'sampled' ? sh.name : ''), `Penseel ${i + 1}`);
    let tip: OwnTip | null = null;
    if (sh.type === 'sampled') {
      tip = tipOf(sh.sampledData, name);
      if (!tip) return void res.skipped++;
    }
    const dyn: Partial<BrushDyn> = { angle: clamp(sh.angle, -360, 360, 0), roundness: clamp(sh.roundness, 0.01, 1, 1) };
    const d = b.shapeDynamics;
    if (d) {
      dyn.sizeJitter = jit(d.sizeDynamics);
      dyn.minSize = clamp(d.minimumDiameter, 0, 1, 0);
      dyn.angleJitter = jit(d.angleDynamics);
      dyn.followDirection = d.angleDynamics.control === 'direction' || d.angleDynamics.control === 'initial direction';
      dyn.roundJitter = jit(d.roundnessDynamics);
      dyn.flipX = d.flipX;
      dyn.flipY = d.flipY;
    }
    const s = b.scatter;
    if (s) {
      dyn.scatter = clamp(s.scatterDynamics.jitter, 0, 10, 0);
      dyn.bothAxes = s.bothAxes;
      dyn.count = clamp(s.count, 1, 16, 1);
      dyn.countJitter = jit(s.countDynamics);
    }
    if (b.transfer) dyn.flowJitter = Math.max(jit(b.transfer.opacityDynamics), jit(b.transfer.flowDynamics));
    if (b.wetEdges) dyn.wetEdges = true;
    if (b.texture) {
      const p = patternOf(b.texture.id, b.texture.name);
      if (p) dyn.texture = { pattern: p.ref, scale: clamp(b.texture.scale / p.k, 0.01, 10, 1), depth: clamp(b.texture.depth, 0, 1, 1), mode: b.texture.blendMode === 'subtract' ? 'subtract' : 'multiply', invert: b.texture.invert };
    }
    if (b.dualBrush || b.colorDynamics) res.simplified++;
    res.presets.push({
      id: uid(), name, group: b.group?.length ? `${set}: ${b.group.map((g) => clean(g, 'groep')).join(' / ')}` : set,
      size: clamp(Math.round(sh.size), 1, 2500, 50), hardness: sh.type === 'computed' ? clamp(sh.hardness, 0, 1, 1) : 1,
      spacing: sh.spacingOn ? clamp(sh.spacing, 0.01, 10, 0.25) : 0.1, tip, dyn,
      opacity: b.toolOptions?.type === 'brush' ? clamp(b.toolOptions.opacity / 100, 0.01, 1, 1) : undefined,
      flow: b.toolOptions?.type === 'brush' ? clamp(b.toolOptions.flow / 100, 0.01, 1, 1) : undefined,
    });
  };
  abr.brushes.forEach(add);
  // bestand met alleen punten en geen beschrijving
  if (!abr.brushes.length) for (const [i, s] of abr.samples.entries()) {
    const name = `Penseel ${i + 1}`;
    const tip = tipOf(s.id, name);
    if (tip) res.presets.push({ id: uid(), name, group: set, size: Math.max(tip.w, tip.h), hardness: 1, spacing: 0.25, tip, dyn: {} });
  }
  res.tips = [...tips.values()];
  return res;
}
