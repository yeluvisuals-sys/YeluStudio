// Laagstijlen: slagschaduw, schaduw binnen, gloed buiten/binnen, schuine kant en reliëf,
// kleur- en verloopbedekking en lijn. De effecten worden uit de vorm (alfa) van de laag berekend
// en als extra tegels onder, in (uitgeknipt) en boven de laag getekend. Ze staan niet in de
// geschiedenis: alleen de instellingen. Na elke wijziging van de laag worden ze opnieuw berekend.
import type { DocSession } from './session';
import { TILE, find, parseKey, tileKey, walk, type FxBevel, type FxGlow, type FxGradient, type FxOverlay, type FxShadow, type FxStroke, type Layer, type LayerStyle, type PixelLayer, type TileRef } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { convertColor, hexToRgb } from '../../core/color';
import { fromHalf, toHalf } from '../../core/half';
import { gatherColor, regionAround, type Region } from './region';

export type FxKey = keyof LayerStyle;

export const FX_LIST: { id: FxKey; nl: string; en: string }[] = [
  { id: 'bevel', nl: 'Schuine kant en reliëf', en: 'Bevel & Emboss' },
  { id: 'stroke', nl: 'Lijn', en: 'Stroke' },
  { id: 'innerShadow', nl: 'Schaduw binnen', en: 'Inner Shadow' },
  { id: 'innerGlow', nl: 'Gloed binnen', en: 'Inner Glow' },
  { id: 'colorOverlay', nl: 'Kleurbedekking', en: 'Color Overlay' },
  { id: 'gradientOverlay', nl: 'Verloopbedekking', en: 'Gradient Overlay' },
  { id: 'outerGlow', nl: 'Gloed buiten', en: 'Outer Glow' },
  { id: 'dropShadow', nl: 'Slagschaduw', en: 'Drop Shadow' },
];

export const FX_DEFAULTS: Required<LayerStyle> = {
  dropShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 12, spread: 0, size: 16 },
  innerShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 6, spread: 0, size: 10 },
  outerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 20 },
  innerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 14 },
  bevel: { enabled: true, size: 10, depth: 100, angle: 120, altitude: 30, soften: 0, highlight: 0.75, shadow: 0.75, down: false },
  colorOverlay: { enabled: true, color: '#ff0000', opacity: 1, blend: 'normal' },
  gradientOverlay: { enabled: true, from: '#000000', to: '#ffffff', opacity: 1, blend: 'normal', angle: 90, reverse: false },
  stroke: { enabled: true, color: '#000000', opacity: 1, blend: 'normal', size: 3, position: 'outside' },
};

export function hasEffects(s: LayerStyle | undefined): boolean {
  return !!s && Object.values(s).some((e) => e && e.enabled);
}

export function effectCount(s: LayerStyle | undefined) {
  return s ? Object.values(s).filter((e) => e && e.enabled).length : 0;
}

/** Een effect als extra laag (alleen voor de compositie). */
export interface FxPart {
  layer: PixelLayer;
}
export interface FxRender {
  below: PixelLayer[];
  inner: PixelLayer[];
  above: PixelLayer[];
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
  if (s.dropShadow?.enabled) p = Math.max(p, s.dropShadow.distance + s.dropShadow.size * 1.5);
  if (s.outerGlow?.enabled) p = Math.max(p, s.outerGlow.size * 1.5);
  if (s.stroke?.enabled && s.stroke.position !== 'inside') p = Math.max(p, s.stroke.size);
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
  const res: FxRender = { below: [], inner: [], above: [], sig: '' };
  if (!R) return res;
  if (R.w * R.h > 120e6) throw new Error('Deze laag is te groot voor laagstijlen.');
  // alfa van de laag
  const px = await gatherColor(d, l.tiles, R);
  const HT = halfTable();
  const n = R.w * R.h;
  const A = new Float32Array(n);
  for (let i = 0; i < n; i++) A[i] = clamp01(HT[px[i * 4 + 3]]);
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
  const ds = s.dropShadow;
  if (ds?.enabled) {
    const [dx, dy] = shadowOffset(ds.angle, ds.distance);
    const a = shifted(A, W, Hh, dx, dy, 0);
    blurAlpha(a, W, Hh, (ds.size * (1 - ds.spread)) / 2);
    spread(a, ds.spread);
    res.below.push(part(l, 'Slagschaduw', alphaTiles(d, a, R, col(ds.color)), ds.blend, ds.opacity));
  }
  const og = s.outerGlow;
  if (og?.enabled) {
    const a = Float32Array.from(A);
    blurAlpha(a, W, Hh, (og.size * (1 - og.spread)) / 2);
    spread(a, og.spread);
    res.below.push(part(l, 'Gloed buiten', alphaTiles(d, a, R, col(og.color)), og.blend, og.opacity));
  }
  // van onder naar boven: verloop, kleur, gloed binnen, schaduw binnen, reliëf, lijn
  const go = s.gradientOverlay;
  if (go?.enabled) res.inner.push(part(l, 'Verloopbedekking', gradientTiles(d, R, go, col, [bx0, by0, bx1, by1], Object.keys(l.tiles)), go.blend, go.opacity));
  const co = s.colorOverlay;
  if (co?.enabled) {
    const c = col(co.color);
    const tiles: Record<string, TileRef> = {};
    for (const k of Object.keys(l.tiles)) tiles[k] = { solid: [c[0], c[1], c[2], 1] };
    res.inner.push(part(l, 'Kleurbedekking', tiles, co.blend, co.opacity));
  }
  const ig = s.innerGlow;
  if (ig?.enabled) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = 1 - A[i];
    blurAlpha(a, W, Hh, (ig.size * (1 - ig.spread)) / 2);
    spread(a, ig.spread);
    res.inner.push(part(l, 'Gloed binnen', alphaTiles(d, a, R, col(ig.color)), ig.blend, ig.opacity));
  }
  const is = s.innerShadow;
  if (is?.enabled) {
    const inv = new Float32Array(n);
    for (let i = 0; i < n; i++) inv[i] = 1 - A[i];
    const [dx, dy] = shadowOffset(is.angle, is.distance);
    const a = shifted(inv, W, Hh, dx, dy, 1);
    blurAlpha(a, W, Hh, (is.size * (1 - is.spread)) / 2);
    spread(a, is.spread);
    res.inner.push(part(l, 'Schaduw binnen', alphaTiles(d, a, R, col(is.color)), is.blend, is.opacity));
  }
  const bv = s.bevel;
  if (bv?.enabled) {
    const [hi, lo] = bevelMaps(A, W, Hh, bv);
    res.inner.push(part(l, 'Reliëf licht', alphaTiles(d, hi, R, col('#ffffff')), 'screen', bv.highlight));
    res.inner.push(part(l, 'Reliëf schaduw', alphaTiles(d, lo, R, col('#000000')), 'multiply', bv.shadow));
  }
  const sk = s.stroke;
  if (sk?.enabled && sk.size > 0) {
    const a = strokeAlpha(A, W, Hh, sk);
    res.above.push(part(l, 'Lijn', alphaTiles(d, a, R, col(sk.color)), sk.blend, sk.opacity));
  }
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

/** Schuine kant: hoogte uit de vervaagde vorm, belicht onder een hoek. Geeft (licht, schaduw). */
function bevelMaps(A: Float32Array, w: number, h: number, b: FxBevel): [Float32Array, Float32Array] {
  const H = Float32Array.from(A);
  blurAlpha(H, w, h, Math.max(0.5, b.size / 2));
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

function gradientTiles(d: DocSession, R: Region, g: FxGradient, col: (hex: string) => [number, number, number], bb: [number, number, number, number], keys: string[]): Record<string, TileRef> {
  const [bx0, by0, bx1, by1] = bb;
  const cx = (bx0 + bx1) / 2 + R.x, cy = (by0 + by1) / 2 + R.y;
  const r = (g.angle * Math.PI) / 180;
  const ux = Math.cos(r), uy = -Math.sin(r);
  // halve lengte: projectie van het kader op de richting
  const half = Math.max(1, (Math.abs(ux) * (bx1 - bx0) + Math.abs(uy) * (by1 - by0)) / 2);
  let c0 = col(g.from), c1 = col(g.to);
  if (g.reverse) [c0, c1] = [c1, c0];
  const one = toHalf(1);
  const out: Record<string, TileRef> = {};
  const buf = new Uint16Array(TILE * TILE * 4);
  const LUT = 1024;
  const lut = new Uint16Array((LUT + 1) * 3);
  for (let i = 0; i <= LUT; i++) for (let c = 0; c < 3; c++) lut[i * 3 + c] = toHalf(c0[c] + (c1[c] - c0[c]) * (i / LUT));
  for (const k of keys) {
    const [tx, ty] = parseKey(k);
    buf.fill(0);
    for (let y = 0; y < TILE; y++) {
      const py = ty * TILE + y + 0.5;
      let o = y * TILE * 4;
      for (let x = 0; x < TILE; x++, o += 4) {
        const pxx = tx * TILE + x + 0.5;
        const t = clamp01(((pxx - cx) * ux + (py - cy) * uy) / (2 * half) + 0.5);
        const j = Math.round(t * LUT) * 3;
        buf[o] = lut[j];
        buf[o + 1] = lut[j + 1];
        buf[o + 2] = lut[j + 2];
        buf[o + 3] = one;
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
  out: FxRender;
}

const tileIdsOf = (r: FxRender) => [...r.below, ...r.inner, ...r.above].flatMap((p) => Object.values(p.tiles).filter((t): t is string => typeof t === 'string'));

/** Effecten van alle lagen van één document; berekent ze op de achtergrond opnieuw als een laag verandert. */
export class FxStore {
  version = 0;
  private cache = new Map<string, Entry>();
  private queue = new Map<string, PixelLayer>();
  private running: Promise<void> | null = null;
  constructor(private d: DocSession) {}

  private keyOf(l: PixelLayer) {
    return `${this.d.history.current.space}|${JSON.stringify(l.style)}`;
  }

  /** De effecten voor de compositie (eventueel nog van een vorige versie terwijl de nieuwe berekend wordt). */
  get = (l: PixelLayer): FxRender | null => {
    if (!hasEffects(l.style)) return null;
    const e = this.cache.get(l.id);
    if (!e || e.key !== this.keyOf(l) || e.tiles !== l.tiles) this.request(l);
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
      if (e && e.key === key && e.tiles === l.tiles) continue;
      try {
        const out = await renderEffects(this.d, l, l.style!);
        const old = this.cache.get(id);
        this.cache.set(id, { key, tiles: l.tiles, out });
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
        this.cache.set(id, { key, tiles: l.tiles, out: { below: [], inner: [], above: [], sig: 'fout' } });
      }
    }
  }

  /** Wacht tot de effecten van alle lagen van deze toestand klaar zijn (voor exporteren). */
  async ensure(layers: Layer[]) {
    walk(layers, (l) => {
      if (l.kind === 'pixel' && hasEffects(l.style)) this.get(l);
    });
    while (this.running) await this.running;
  }

  dispose() {
    for (const e of this.cache.values()) this.d.tiles.release(tileIdsOf(e.out));
    this.cache.clear();
  }
}

export function defaultEffect<K extends FxKey>(k: K): NonNullable<LayerStyle[K]> {
  return structuredClone(FX_DEFAULTS[k]) as NonNullable<LayerStyle[K]>;
}

export type { FxShadow, FxGlow, FxStroke, FxOverlay, FxGradient, FxBevel };
