// Laagstijlen: slagschaduw, schaduw binnen, gloed buiten/binnen, schuine kant en reliëf,
// kleur- en verloopbedekking en lijn. De effecten worden uit de vorm (alfa) van de laag berekend
// en als extra tegels onder, in (uitgeknipt) en boven de laag getekend. Ze staan niet in de
// geschiedenis: alleen de instellingen. Na elke wijziging van de laag worden ze opnieuw berekend.
import type { DocSession } from './session';
import { TILE, find, parseKey, tileKey, walk, type FxBevel, type FxGlow, type FxGradient, type FxOverlay, type FxPattern, type FxSatin, type FxShadow, type FxStroke, type Layer, type LayerStyle, type Mask, type MultiFx, type PixelLayer, type TileRef } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { convertColor, hexToRgb } from '../../core/color';
import { fromHalf, toHalf } from '../../core/half';
import { gatherColor, regionAround, type Region } from './region';
import { applyContour } from '../../core/contour';
import { gradientRamp, RAMP_N } from '../../core/gradient';
import { builtinPattern, patternPixels } from '../../core/pattern';
import { MaskStore } from './maskStore';

export type FxKey = Exclude<keyof LayerStyle, 'more'>;
export const MULTI_FX: MultiFx[] = ['dropShadow', 'innerShadow', 'colorOverlay', 'gradientOverlay', 'stroke'];
export const isMulti = (k: FxKey): k is MultiFx => (MULTI_FX as string[]).includes(k);

export const FX_LIST: { id: FxKey; nl: string; en: string }[] = [
  { id: 'bevel', nl: 'Schuine kant en reliëf', en: 'Bevel & Emboss' },
  { id: 'stroke', nl: 'Lijn', en: 'Stroke' },
  { id: 'innerShadow', nl: 'Schaduw binnen', en: 'Inner Shadow' },
  { id: 'innerGlow', nl: 'Gloed binnen', en: 'Inner Glow' },
  { id: 'satin', nl: 'Satijn', en: 'Satin' },
  { id: 'colorOverlay', nl: 'Kleurbedekking', en: 'Color Overlay' },
  { id: 'gradientOverlay', nl: 'Verloopbedekking', en: 'Gradient Overlay' },
  { id: 'patternOverlay', nl: 'Patroonbedekking', en: 'Pattern Overlay' },
  { id: 'outerGlow', nl: 'Gloed buiten', en: 'Outer Glow' },
  { id: 'dropShadow', nl: 'Slagschaduw', en: 'Drop Shadow' },
];

export const FX_DEFAULTS: Required<Omit<LayerStyle, 'more'>> = {
  satin: { enabled: true, color: '#000000', opacity: 0.5, blend: 'multiply', angle: 20, distance: 11, size: 14, invert: true, contour: 'gaussian' },
  patternOverlay: { enabled: true, pattern: builtinPattern('dots'), opacity: 1, blend: 'normal', scale: 100, angle: 0 },
  dropShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 12, spread: 0, size: 16, contour: 'linear' },
  innerShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 6, spread: 0, size: 10, contour: 'linear' },
  outerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 20, contour: 'linear' },
  innerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 14, contour: 'linear' },
  bevel: { enabled: true, size: 10, depth: 100, angle: 120, altitude: 30, soften: 0, highlight: 0.75, shadow: 0.75, down: false, kind: 'inner', technique: 'smooth', hiColor: '#ffffff', loColor: '#000000', contour: 'linear' },
  colorOverlay: { enabled: true, color: '#ff0000', opacity: 1, blend: 'normal' },
  gradientOverlay: { enabled: true, from: '#000000', to: '#ffffff', opacity: 1, blend: 'normal', angle: 90, reverse: false, shape: 'linear', scale: 100, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }] },
  stroke: { enabled: true, color: '#000000', opacity: 1, blend: 'normal', size: 3, position: 'outside' },
};

export function hasEffects(s: LayerStyle | undefined): boolean {
  return effectCount(s) > 0;
}

/** Alle ingeschakelde effecten van één soort: de gewone, en daarna de extra's (die eronder liggen). */
export function effectsOf<K extends FxKey>(s: LayerStyle, k: K): NonNullable<LayerStyle[K]>[] {
  const extra = (isMulti(k) ? (s.more?.[k] ?? []) : []) as NonNullable<LayerStyle[K]>[];
  return [s[k], ...extra].filter((e): e is NonNullable<LayerStyle[K]> => !!e && (e as { enabled: boolean }).enabled);
}

/** Alleen wat aan staat; undefined als er niets overblijft. */
export function cleanStyle(s: LayerStyle): LayerStyle | undefined {
  const out: Record<string, unknown> = {};
  const more: Record<string, unknown> = {};
  for (const { id } of FX_LIST) {
    const [first, ...rest] = effectsOf(s, id);
    if (first) out[id] = first;
    if (rest.length) more[id] = rest;
  }
  if (Object.keys(more).length) out.more = more;
  return Object.keys(out).length ? (out as LayerStyle) : undefined;
}

export function effectCount(s: LayerStyle | undefined) {
  return s ? FX_LIST.reduce((n, f) => n + effectsOf(s, f.id).length, 0) : 0;
}

/** Een effect als extra laag (alleen voor de compositie). */
export interface FxPart {
  layer: PixelLayer;
}
export interface FxRender {
  below: PixelLayer[];
  inner: PixelLayer[];
  above: PixelLayer[];
  /** effecten zijn zelf op de vorm geknipt (nodig als de vuldekking lager dan 100 % is) */
  shaped?: boolean;
  sig: string;
}

// ---------- rekenwerk ----------

let H2F: Float32Array | null = null;
function halfTable() {
  if (!H2F) {
    H2F = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) H2F[i] = fromHalf(i);
  }
  return H2F;
}
let A2H: Uint16Array | null = null;
/** alfa 0..1 -> half, in 4096 stappen */
function alphaTable() {
  if (!A2H) {
    A2H = new Uint16Array(4097);
    for (let i = 0; i <= 4096; i++) A2H[i] = toHalf(i / 4096);
  }
  return A2H;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Drie kastvervagingen achter elkaar ≈ gaussiaans vervagen met deze sigma (in place). */
export function blurAlpha(a: Float32Array, w: number, h: number, sigma: number) {
  if (sigma < 0.3) return;
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const tmp = new Float32Array(a.length);
  for (let i = 0; i < n; i++) {
    const r = ((i < m ? wl : wl + 2) - 1) / 2;
    boxH(a, tmp, w, h, r);
    boxV(tmp, a, w, h, r);
  }
}
function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let acc = 0;
    for (let x = 0; x <= r && x < w; x++) acc += src[o + x];
    for (let x = 0; x < w; x++) {
      dst[o + x] = acc * inv;
      const add = x + r + 1, rem = x - r;
      acc += (add < w ? src[o + add] : 0) - (rem >= 0 ? src[o + rem] : 0);
    }
  }
}
function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const inv = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = 0; y <= r && y < h; y++) acc += src[y * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * inv;
      const add = y + r + 1, rem = y - r;
      acc += (add < h ? src[add * w + x] : 0) - (rem >= 0 ? src[rem * w + x] : 0);
    }
  }
}

/** Gekwadrateerde afstand tot het dichtstbijzijnde punt waar `inside(i)` waar is (Felzenszwalb). */
export function distance2(w: number, h: number, inside: (i: number) => boolean): Float32Array {
  const INF = 1e20;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside(i) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float32Array(n), out = new Float32Array(n), z = new Float32Array(n + 1);
  const v = new Int32Array(n);
  const dt = (len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    dt(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    dt(w);
    for (let x = 0; x < w; x++) d[y * w + x] = out[x];
  }
  return d;
}

/** Verschoven kopie (buiten het beeld: `outside`). */
function shifted(a: Float32Array, w: number, h: number, dx: number, dy: number, outside: number) {
  const o = new Float32Array(a.length);
  const ix = Math.round(dx), iy = Math.round(dy);
  for (let y = 0; y < h; y++) {
    const sy = y - iy;
    for (let x = 0; x < w; x++) {
      const sx = x - ix;
      o[y * w + x] = sx < 0 || sy < 0 || sx >= w || sy >= h ? outside : a[sy * w + sx];
    }
  }
  return o;
}

/** Spreiden: de vervaagde rand wordt steiler (zoals uitbreiden vóór het vervagen). */
function spread(a: Float32Array, s: number) {
  if (s <= 0) return;
  const k = 1 / Math.max(0.02, 1 - s);
  for (let i = 0; i < a.length; i++) a[i] = clamp01(a[i] * k);
}

const shadowOffset = (angle: number, dist: number): [number, number] => {
  const r = (angle * Math.PI) / 180;
  return [-Math.cos(r) * dist, Math.sin(r) * dist];
};

/** Hoeveel ruimte rond de laag de effecten nodig hebben. */
function effectPad(s: LayerStyle): number {
  let p = 0;
  for (const d of effectsOf(s, 'dropShadow')) p = Math.max(p, d.distance + d.size * 1.5);
  if (s.bevel?.enabled && (s.bevel.kind ?? 'inner') !== 'inner') p = Math.max(p, s.bevel.size * 1.5 + s.bevel.soften);
  if (s.outerGlow?.enabled) p = Math.max(p, s.outerGlow.size * 1.5);
  for (const k of effectsOf(s, 'stroke')) if (k.position !== 'inside') p = Math.max(p, k.size);
  return Math.ceil(p) + 2;
}

// ---------- tegels maken ----------

/** Alfa (met één kleur) opdelen in tegels; lege tegels worden weggelaten. */
function alphaTiles(d: DocSession, a: Float32Array, R: Region, rgb: [number, number, number]): Record<string, TileRef> {
  const out: Record<string, TileRef> = {};
  const AT = alphaTable();
  const c = rgb.map(toHalf);
  const buf = new Uint16Array(TILE * TILE * 4);
  for (let ty = R.y / TILE; ty * TILE < R.y + R.h; ty++)
    for (let tx = R.x / TILE; tx * TILE < R.x + R.w; tx++) {
      const x0 = tx * TILE - R.x, y0 = ty * TILE - R.y;
      const w = Math.min(TILE, R.w - x0), h = Math.min(TILE, R.h - y0);
      let any = false, full = true;
      for (let y = 0; y < h; y++) {
        const row = (y0 + y) * R.w + x0;
        for (let x = 0; x < w; x++) {
          const v = a[row + x];
          if (v > 1 / 4096) any = true;
          if (v < 1 - 1 / 4096) full = false;
        }
      }
      if (!any) continue;
      const k = tileKey(tx, ty);
      if (full && w === TILE && h === TILE) {
        out[k] = { solid: [rgb[0], rgb[1], rgb[2], 1] };
        continue;
      }
      buf.fill(0);
      for (let y = 0; y < h; y++) {
        const row = (y0 + y) * R.w + x0;
        let o = y * TILE * 4;
        for (let x = 0; x < w; x++, o += 4) {
          const v = a[row + x];
          if (v <= 0) continue;
          buf[o] = c[0];
          buf[o + 1] = c[1];
          buf[o + 2] = c[2];
          buf[o + 3] = AT[Math.round(clamp01(v) * 4096)];
        }
      }
      out[k] = d.tiles.upload('color', buf, 0, TILE * 8, TILE, TILE);
    }
  return out;
}

let partSeq = 0;
function part(owner: PixelLayer, name: string, tiles: Record<string, TileRef>, blend: BlendMode, opacity: number): PixelLayer {
  return { id: `${owner.id}~fx~${name}~${++partSeq}`, kind: 'pixel', name, visible: true, opacity, blend, clipped: false, mask: null, tiles };
}

/** Berekent alle effecten van een laag. */
export async function renderEffects(d: DocSession, l: PixelLayer, style: LayerStyle): Promise<FxRender> {
  const st = d.history.current;
  const space = st.space;
  const col = (hex: string) => convertColor(hexToRgb(hex), 'srgb', space);
  const pad = effectPad(style);
  const R = regionAround(st, Object.keys(l.tiles), pad);
  const shaped = (l.fillOpacity ?? 1) < 1;
  const res: FxRender = { below: [], inner: [], above: [], shaped, sig: '' };
  if (!R) return res;
  if (R.w * R.h > 120e6) throw new Error('Deze laag is te groot voor laagstijlen.');
  // alfa van de laag
  const px = await gatherColor(d, l.tiles, R);
  const HT = halfTable();
  const n = R.w * R.h;
  const A = new Float32Array(n);
  for (let i = 0; i < n; i++) A[i] = clamp01(HT[px[i * 4 + 3]]);
  // wat het laag- of vectormasker weghaalt, telt ook niet mee voor de effecten
  const cov = await d.fx.masks.coverage(l, R, HT);
  if (cov) for (let i = 0; i < n; i++) A[i] *= cov[i];
  const W = R.w, Hh = R.h;
  // begrenzing van de inhoud (voor de verloopbedekking)
  let bx0 = W, by0 = Hh, bx1 = -1, by1 = -1;
  for (let y = 0; y < Hh; y++)
    for (let x = 0; x < W; x++)
      if (A[y * W + x] > 0.01) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        by1 = y;
      }
  if (bx1 < 0) return res;

  const s = style;
  // van de vorm (of het tegendeel) alleen bij een lagere vuldekking: dan schijnt er iets doorheen
  const inside = (a: Float32Array) => {
    if (shaped) for (let i = 0; i < n; i++) a[i] *= A[i];
    return a;
  };
  const outside = (a: Float32Array) => {
    if (shaped) for (let i = 0; i < n; i++) a[i] *= 1 - A[i];
    return a;
  };
  // de extra effecten liggen onder het eerste, dus die eerst
  for (const ds of effectsOf(s, 'dropShadow').reverse()) {
    const [dx, dy] = shadowOffset(ds.angle, ds.distance);
    const a = shifted(A, W, Hh, dx, dy, 0);
    blurAlpha(a, W, Hh, (ds.size * (1 - ds.spread)) / 2);
    spread(a, ds.spread);
    applyContour(a, ds.contour, true);
    res.below.push(part(l, 'Slagschaduw', alphaTiles(d, outside(a), R, col(ds.color)), ds.blend, ds.opacity));
  }
  const og = s.outerGlow;
  if (og?.enabled) {
    const a = Float32Array.from(A);
    blurAlpha(a, W, Hh, (og.size * (1 - og.spread)) / 2);
    spread(a, og.spread);
    applyContour(a, og.contour, true);
    res.below.push(part(l, 'Gloed buiten', alphaTiles(d, outside(a), R, col(og.color)), og.blend, og.opacity));
  }
  // van onder naar boven: patroon, verloop, kleur, satijn, gloed binnen, schaduw binnen, reliëf, lijn
  const keys = Object.keys(l.tiles);
  const po = s.patternOverlay;
  if (po?.enabled) res.inner.push(part(l, 'Patroonbedekking', colorTiles(d, R, keys, patternColor(po, col, st), shaped ? A : null), po.blend, po.opacity));
  for (const go of effectsOf(s, 'gradientOverlay').reverse()) res.inner.push(part(l, 'Verloopbedekking', colorTiles(d, R, keys, gradientColor(go, col, [bx0 + R.x, by0 + R.y, bx1 + R.x, by1 + R.y]), shaped ? A : null), go.blend, go.opacity));
  for (const co of effectsOf(s, 'colorOverlay').reverse()) {
    const c = col(co.color);
    const tiles: Record<string, TileRef> = {};
    if (!shaped) for (const k of keys) tiles[k] = { solid: [c[0], c[1], c[2], 1] };
    res.inner.push(part(l, 'Kleurbedekking', shaped ? alphaTiles(d, A, R, c) : tiles, co.blend, co.opacity));
  }
  const sa = s.satin;
  if (sa?.enabled) res.inner.push(part(l, 'Satijn', alphaTiles(d, inside(satinAlpha(A, W, Hh, sa)), R, col(sa.color)), sa.blend, sa.opacity));
  const ig = s.innerGlow;
  if (ig?.enabled) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = 1 - A[i];
    blurAlpha(a, W, Hh, (ig.size * (1 - ig.spread)) / 2);
    spread(a, ig.spread);
    applyContour(a, ig.contour);
    res.inner.push(part(l, 'Gloed binnen', alphaTiles(d, inside(a), R, col(ig.color)), ig.blend, ig.opacity));
  }
  for (const is of effectsOf(s, 'innerShadow').reverse()) {
    const inv = new Float32Array(n);
    for (let i = 0; i < n; i++) inv[i] = 1 - A[i];
    const [dx, dy] = shadowOffset(is.angle, is.distance);
    const a = shifted(inv, W, Hh, dx, dy, 1);
    blurAlpha(a, W, Hh, (is.size * (1 - is.spread)) / 2);
    spread(a, is.spread);
    applyContour(a, is.contour);
    res.inner.push(part(l, 'Schaduw binnen', alphaTiles(d, inside(a), R, col(is.color)), is.blend, is.opacity));
  }
  const bv = s.bevel;
  if (bv?.enabled) {
    const kind = bv.kind ?? 'inner';
    const [hi, lo] = bevelMaps(A, W, Hh, bv);
    const add = (where: PixelLayer[], light: Float32Array, dark: Float32Array) => {
      where.push(part(l, 'Reliëf licht', alphaTiles(d, light, R, col(bv.hiColor ?? '#ffffff')), 'screen', bv.highlight));
      where.push(part(l, 'Reliëf schaduw', alphaTiles(d, dark, R, col(bv.loColor ?? '#000000')), 'multiply', bv.shadow));
    };
    if (kind !== 'inner') {
      const cut = (a: Float32Array) => a.map((v, i) => v * (1 - A[i]));
      // kussen: buiten de vorm loopt de helling de andere kant op
      if (kind === 'pillow') add(res.below, cut(lo), cut(hi));
      else add(res.below, cut(hi), cut(lo));
    }
    if (kind !== 'outer') add(res.inner, inside(hi), inside(lo));
  }
  for (const sk of effectsOf(s, 'stroke').reverse())
    if (sk.size > 0) res.above.push(part(l, 'Lijn', alphaTiles(d, strokeAlpha(A, W, Hh, sk), R, col(sk.color)), sk.blend, sk.opacity));
  res.sig = [...res.below, ...res.inner, ...res.above].map((p) => p.id).join(',');
  return res;
}

function strokeAlpha(A: Float32Array, w: number, h: number, s: FxStroke): Float32Array {
  const out = new Float32Array(A.length);
  const outside = s.position === 'outside' ? s.size : s.position === 'center' ? s.size / 2 : 0;
  const inside = s.position === 'inside' ? s.size : s.position === 'center' ? s.size / 2 : 0;
  if (outside > 0) {
    const d2 = distance2(w, h, (i) => A[i] >= 0.5);
    for (let i = 0; i < A.length; i++) out[i] = clamp01(outside + 0.5 - Math.sqrt(d2[i])) * (1 - A[i]);
  }
  if (inside > 0) {
    const d2 = distance2(w, h, (i) => A[i] < 0.5);
    for (let i = 0; i < A.length; i++) out[i] = Math.max(out[i], clamp01(inside + 0.5 - Math.sqrt(d2[i])) * A[i]);
  }
  if (outside > 0 && inside > 0) for (let i = 0; i < A.length; i++) if (A[i] > 0 && A[i] < 1) out[i] = Math.max(out[i], 1);
  return out;
}

/** Satijn: twee verschoven, vervaagde kopieën van de vorm van elkaar afgetrokken. */
function satinAlpha(A: Float32Array, w: number, h: number, s: FxSatin): Float32Array {
  const b = Float32Array.from(A);
  blurAlpha(b, w, h, s.size / 2);
  const [dx, dy] = shadowOffset(s.angle, s.distance);
  const p = shifted(b, w, h, dx, dy, 0), q = shifted(b, w, h, -dx, -dy, 0);
  for (let i = 0; i < p.length; i++) p[i] = clamp01(Math.abs(p[i] - q[i]));
  applyContour(p, s.contour);
  if (s.invert) for (let i = 0; i < p.length; i++) p[i] = 1 - p[i];
  return p;
}

/** Hoogte van het reliëf, 0..1: afgerond uit de vervaagde vorm, of gebeiteld uit de afstand tot de rand. */
function bevelHeight(A: Float32Array, w: number, h: number, b: FxBevel): Float32Array {
  const H = Float32Array.from(A);
  if (b.technique !== 'chisel') blurAlpha(H, w, h, Math.max(0.5, b.size / 2));
  else {
    const kind = b.kind ?? 'inner';
    const din = distance2(w, h, (i) => A[i] < 0.5), dout = distance2(w, h, (i) => A[i] >= 0.5);
    const size = Math.max(1, b.size), base = kind === 'inner' ? 0 : kind === 'outer' ? 1 : 0.5;
    const len = kind === 'inner' || kind === 'outer' ? size : size * 2;
    for (let i = 0; i < H.length; i++) {
      // afstand tot de rand, positief binnen de vorm
      const sd = A[i] >= 0.5 ? Math.sqrt(din[i]) - 0.5 : 0.5 - Math.sqrt(dout[i]);
      H[i] = clamp01(base + sd / len);
    }
  }
  applyContour(H, b.contour);
  return H;
}

/** Schuine kant: het reliëf, belicht onder een hoek. Geeft (licht, schaduw). */
function bevelMaps(A: Float32Array, w: number, h: number, b: FxBevel): [Float32Array, Float32Array] {
  const H = bevelHeight(A, w, h, b);
  const ang = (b.angle * Math.PI) / 180, alt = (b.altitude * Math.PI) / 180;
  // richting naar het licht; hoek 90° = licht van boven (y wijst omlaag)
  const L = [Math.cos(alt) * Math.cos(ang), -Math.cos(alt) * Math.sin(ang), Math.sin(alt)];
  const scale = (b.depth / 100) * b.size * (b.down ? -1 : 1);
  const flat = L[2];
  const hi = new Float32Array(A.length), lo = new Float32Array(A.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const gx = (H[y * w + Math.min(w - 1, x + 1)] - H[y * w + Math.max(0, x - 1)]) * 0.5 * scale;
      const gy = (H[Math.min(h - 1, y + 1) * w + x] - H[Math.max(0, y - 1) * w + x]) * 0.5 * scale;
      // normaal van het oppervlak z = H: (-gx, -gy, 1), genormaliseerd
      const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const sh = (-gx * L[0] - gy * L[1] + L[2]) * inv;
      const v = (sh - flat) * 2.5;
      if (v > 0) hi[i] = clamp01(v);
      else lo[i] = clamp01(-v);
    }
  if (b.soften > 0) {
    blurAlpha(hi, w, h, b.soften / 2);
    blurAlpha(lo, w, h, b.soften / 2);
  }
  return [hi, lo];
}

/** kleur (voorvermenigvuldigd noch gehalveerd: rechte RGBA) op een punt van het document */
type ColorAt = (x: number, y: number, out: Float32Array) => void;

function gradientColor(g: FxGradient, col: (hex: string) => [number, number, number], bb: [number, number, number, number]): ColorAt {
  const [bx0, by0, bx1, by1] = bb;
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const r = (g.angle * Math.PI) / 180;
  const ux = Math.cos(r), uy = -Math.sin(r);
  const shape = g.shape ?? 'linear', k = (g.scale ?? 100) / 100;
  // halve lengte: projectie van het kader op de richting
  const half = Math.max(1, ((Math.abs(ux) * (bx1 - bx0) + Math.abs(uy) * (by1 - by0)) / 2) * k);
  const round = Math.max(1, (Math.min(bx1 - bx0, by1 - by0) / 2) * k);
  const ramp = gradientRamp(g.stops && g.stops.length > 1 ? g.stops : [{ pos: 0, hex: g.from, alpha: 1 }, { pos: 1, hex: g.to, alpha: 1 }], col, g.reverse);
  return (x, y, out) => {
    const dx = x - cx, dy = y - cy, along = dx * ux + dy * uy, across = -dx * uy + dy * ux;
    const t =
      shape === 'linear' ? along / (2 * half) + 0.5
      : shape === 'reflected' ? Math.abs(along) / half
      : shape === 'radial' ? Math.hypot(dx, dy) / round
      : shape === 'diamond' ? (Math.abs(along) + Math.abs(across)) / round
      : ((Math.atan2(across, along) / (2 * Math.PI)) + 1) % 1;
    const i = Math.round(clamp01(t) * (RAMP_N - 1)) * 4;
    out[0] = ramp[i]; out[1] = ramp[i + 1]; out[2] = ramp[i + 2]; out[3] = ramp[i + 3];
  };
}

function patternColor(p: FxPattern, col: (hex: string) => [number, number, number], st: { width: number; height: number }): ColorAt {
  const src = patternPixels(p.pattern);
  const k = Math.max(0.01, p.scale / 100);
  // bij verkleinen eerst middelen, anders gaat het patroon flikkeren
  const w = k < 1 ? Math.max(1, Math.round(src.w * k)) : src.w, h = k < 1 ? Math.max(1, Math.round(src.h * k)) : src.h;
  const memo = new Map<number, [number, number, number]>();
  const conv = (r: number, g: number, b: number) => {
    const id = (r << 16) | (g << 8) | b;
    let c = memo.get(id);
    if (!c) memo.set(id, (c = col('#' + id.toString(16).padStart(6, '0'))));
    return c;
  };
  const px = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.w) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.w) / w));
      const y0 = Math.floor((y * src.h) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.h) / h));
      const o = (y * w + x) * 4, m = (x1 - x0) * (y1 - y0);
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) {
          const q = (j * src.w + i) * 4, a = src.px[q + 3] / 255 / m, c = conv(src.px[q], src.px[q + 1], src.px[q + 2]);
          px[o] += c[0] * a; px[o + 1] += c[1] * a; px[o + 2] += c[2] * a; px[o + 3] += a;
        }
    }
  const sx = w / (src.w * k), sy = h / (src.h * k);
  const r = (p.angle * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  return (x, y, out) => {
    const dx = x - st.width / 2, dy = y - st.height / 2;
    const u = (dx * cos - dy * sin) * sx - 0.5, v = (dx * sin + dy * cos) * sy - 0.5;
    const iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv;
    const a = wrap(iu, w), b = wrap(iu + 1, w), c = wrap(iv, h) * w, e = wrap(iv + 1, h) * w;
    for (let i = 0; i < 4; i++) out[i] = (px[(c + a) * 4 + i] * (1 - fu) + px[(c + b) * 4 + i] * fu) * (1 - fv) + (px[(e + a) * 4 + i] * (1 - fu) + px[(e + b) * 4 + i] * fu) * fv;
    if (out[3] > 1e-6) for (let i = 0; i < 3; i++) out[i] /= out[3];
  };
}

/** Een kleur per punt als tegels; met `shape` telt de dekking van de vorm mee. */
function colorTiles(d: DocSession, R: Region, keys: string[], at: ColorAt, shape: Float32Array | null): Record<string, TileRef> {
  const out: Record<string, TileRef> = {};
  const buf = new Uint16Array(TILE * TILE * 4);
  const c = new Float32Array(4);
  for (const k of keys) {
    const [tx, ty] = parseKey(k);
    buf.fill(0);
    for (let y = 0; y < TILE; y++) {
      const dy = ty * TILE + y;
      let o = y * TILE * 4;
      for (let x = 0; x < TILE; x++, o += 4) {
        const dx = tx * TILE + x;
        let a = 1;
        if (shape) {
          const rx = dx - R.x, ry = dy - R.y;
          a = rx < 0 || ry < 0 || rx >= R.w || ry >= R.h ? 0 : shape[ry * R.w + rx];
          if (a <= 0) continue;
        }
        at(dx + 0.5, dy + 0.5, c);
        buf[o] = toHalf(c[0]);
        buf[o + 1] = toHalf(c[1]);
        buf[o + 2] = toHalf(c[2]);
        buf[o + 3] = toHalf(c[3] * a);
      }
    }
    out[k] = d.tiles.upload('color', buf, 0, TILE * 8, TILE, TILE);
  }
  return out;
}

// ---------- cache per document ----------

interface Entry {
  key: string;
  tiles: object;
  mask: object | null;
  vector: object | null;
  out: FxRender;
}

const tileIdsOf = (r: FxRender) => [...r.below, ...r.inner, ...r.above].flatMap((p) => Object.values(p.tiles).filter((t): t is string => typeof t === 'string'));

/** Effecten van alle lagen van één document; berekent ze op de achtergrond opnieuw als een laag verandert. */
export class FxStore {
  version = 0;
  private cache = new Map<string, Entry>();
  private queue = new Map<string, PixelLayer>();
  private running: Promise<void> | null = null;
  readonly masks: MaskStore;
  constructor(private d: DocSession) {
    this.masks = new MaskStore(d, () => {
      this.version++;
      d.emit();
    });
  }
  mask = (l: Layer): Mask | null => this.masks.mask(l);
  vector = (l: Layer): Mask | null => this.masks.vector(l);

  private keyOf(l: PixelLayer) {
    return `${this.d.history.current.space}|${(l.fillOpacity ?? 1) < 1}|${JSON.stringify(l.style)}`;
  }
  private fresh(e: Entry | undefined, l: PixelLayer) {
    return !!e && e.key === this.keyOf(l) && e.tiles === l.tiles && e.mask === l.mask && e.vector === (l.vectorMask ?? null);
  }

  /** De effecten voor de compositie (eventueel nog van een vorige versie terwijl de nieuwe berekend wordt). */
  get = (l: PixelLayer): FxRender | null => {
    if (!hasEffects(l.style)) return null;
    const e = this.cache.get(l.id);
    // tijdens het schilderen op een masker wachten de effecten tot de streek klaar is
    if (!this.fresh(e, l) && !(e && e.tiles === l.tiles && this.d.painting)) this.request(l);
    return e?.out ?? null;
  };

  private request(l: PixelLayer) {
    this.queue.set(l.id, l);
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
  }

  private async run() {
    await Promise.resolve();
    while (this.queue.size) {
      const [id, l] = this.queue.entries().next().value as [string, PixelLayer];
      this.queue.delete(id);
      const key = this.keyOf(l);
      const e = this.cache.get(id);
      if (this.fresh(e, l)) continue;
      try {
        const out = await renderEffects(this.d, l, l.style!);
        const old = this.cache.get(id);
        this.cache.set(id, { key, tiles: l.tiles, mask: l.mask, vector: l.vectorMask ?? null, out });
        if (old) this.d.tiles.release(tileIdsOf(old.out));
        this.d.tiles.flushMips();
        this.version++;
        this.d.emit();
      } catch (err) {
        // intussen gesloten of de laag is al vervangen: dit resultaat is niet meer nodig
        const cur = find(this.d.state.layers, id)?.layer;
        if (this.d.closed || cur?.kind !== 'pixel' || cur.tiles !== l.tiles) continue;
        console.error(err);
        this.d.onError?.(err instanceof Error ? err.message : String(err));
        this.cache.set(id, { key, tiles: l.tiles, mask: l.mask, vector: l.vectorMask ?? null, out: { below: [], inner: [], above: [], sig: 'fout' } });
      }
    }
  }

  /** Wacht tot de effecten van alle lagen van deze toestand klaar zijn (voor exporteren). */
  async ensure(layers: Layer[]) {
    await this.masks.ensure(layers);
    walk(layers, (l) => {
      if (l.kind === 'pixel' && hasEffects(l.style)) this.get(l);
    });
    while (this.running) await this.running;
  }

  dispose() {
    this.masks.dispose();
    for (const e of this.cache.values()) this.d.tiles.release(tileIdsOf(e.out));
    this.cache.clear();
  }
}

export function defaultEffect<K extends FxKey>(k: K): NonNullable<LayerStyle[K]> {
  return structuredClone(FX_DEFAULTS[k]) as NonNullable<LayerStyle[K]>;
}

export type { FxShadow, FxGlow, FxStroke, FxOverlay, FxGradient, FxBevel };
