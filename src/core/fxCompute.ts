// Rekenwerk van de laagstijlen: uit de vorm (alfa) van een laag de effecten maken, als tegels.
// Dit draait in een aparte rekendraad (fx.worker.ts), zodat het venster nooit vastloopt. Zonder
// documenten of videokaart: getallen erin, tegels eruit. Werkt op volle grootte en verkleind (`lod`).
import { TILE as DOC_TILE, parseKey, tileKey, type FxBevel, type FxGlow, type FxSatin, type FxShadow, type FxStroke, type LayerStyle, type MultiFx } from './document';
import type { BlendMode } from './blend';
import type { SpaceId } from '../shared/api';
import { convertColor, hexToRgb } from './color';
import { fromHalf, toHalf } from './half';
import { applyContour, applyTable, contourAt, contourTable, CONTOUR_N } from './contour';
import { gradientRamp, RAMP_N, type GradientStop } from './gradient';
import { patternPixels } from './pattern';
import type { PatternRef } from './adjust';

interface Region { x: number; y: number; w: number; h: number }
export type FxKey = Exclude<keyof LayerStyle, 'more' | 'off'>;
export const MULTI_FX: MultiFx[] = ['dropShadow', 'innerShadow', 'colorOverlay', 'gradientOverlay', 'stroke'];
export const isMulti = (k: FxKey): k is MultiFx => (MULTI_FX as string[]).includes(k);

/** Alle ingeschakelde effecten van één soort: de gewone, en daarna de extra's (die eronder liggen). */
export function effectsOf<K extends FxKey>(s: LayerStyle, k: K): NonNullable<LayerStyle[K]>[] {
  if (s.off) return [];
  const extra = (isMulti(k) ? (s.more?.[k] ?? []) : []) as NonNullable<LayerStyle[K]>[];
  return [s[k], ...extra].filter((e): e is NonNullable<LayerStyle[K]> => !!e && (e as { enabled: boolean }).enabled);
}


export interface FxInput {
  /** alfa van de laag (half float), over R */
  alpha: Uint16Array;
  /** wat de maskers doorlaten, of null = alles */
  cov: Float32Array | null;
  /** gebied in pixels van detailniveau `lod`, op tegelgrenzen */
  R: Region;
  lod: number;
  doc: { width: number; height: number };
  space: SpaceId;
  style: LayerStyle;
  /** tegels van de laag zelf */
  keys: string[];
  /** effecten zelf op de vorm knippen (bij een lagere vuldekking) */
  shaped: boolean;
  /** alleen een deel van de laag: het kader van de hele inhoud, zodat verlopen en patronen doorlopen */
  box?: [number, number, number, number];
  /** alleen deze tegels teruggeven; de rest van R is rand waar de effecten nog in kijken */
  only?: string[];
}
export type FxWhere = 'below' | 'inner' | 'above';
export interface FxSink {
  part(where: FxWhere, name: string, blend: BlendMode, opacity: number): void;
  tile(key: string, t: { solid: [number, number, number, number] } | Uint16Array): void;
  /** deze tegel is niet gevraagd: niet uitrekenen */
  skip?(key: string): boolean;
}

/** Maten in pixels omrekenen naar een beeld dat k keer zo groot is. */
export function scaleStyle(s: LayerStyle, k: number): LayerStyle {
  if (k === 1) return s;
  const pat = (o: any) => ({ ...o, scale: o.scale * k, ...(o.x ? { x: o.x * k } : {}), ...(o.y ? { y: o.y * k } : {}) });
  const one = (e: any) => {
    if (!e || typeof e !== 'object') return e;
    let o = { ...e };
    for (const f of ['distance', 'size', 'soften']) if (typeof o[f] === 'number') o[f] *= k;
    if (typeof o.scale === 'number' && o.pattern) o = pat(o); // patroonbedekking
    else if (o.pattern) o.pattern = pat(o.pattern); // lijn met patroon
    if (o.texture) o.texture = pat(o.texture);
    return o;
  };
  const out: any = {};
  for (const [key, v] of Object.entries(s)) out[key] = key === 'more' ? Object.fromEntries(Object.entries(v as object).map(([a, l]) => [a, (l as unknown[]).map(one)])) : one(v);
  return out as LayerStyle;
}

let H2F: Float32Array | null = null;
export function halfTable() {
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
  // rij per rij, met een lopende som per kolom: veel sneller dan kolom per kolom door het geheugen springen
  const inv = 1 / (2 * r + 1);
  const acc = new Float64Array(w);
  for (let y = 0; y <= r && y < h; y++) for (let x = 0, o = y * w; x < w; x++) acc[x] += src[o + x];
  for (let y = 0; y < h; y++) {
    const o = y * w, add = y + r + 1 < h ? (y + r + 1) * w : -1, rem = y - r >= 0 ? (y - r) * w : -1;
    for (let x = 0; x < w; x++) dst[o + x] = acc[x] * inv;
    if (add >= 0) for (let x = 0; x < w; x++) acc[x] += src[add + x];
    if (rem >= 0) for (let x = 0; x < w; x++) acc[x] -= src[rem + x];
  }
}

/** Gekwadrateerde afstand tot het dichtstbijzijnde punt waar `inside(i)` waar is (Felzenszwalb). `near` krijgt welk punt dat is. */
export function distance2(w: number, h: number, inside: (i: number) => boolean, near?: Int32Array): Float32Array {
  const INF = 1e20;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside(i) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float32Array(n), out = new Float32Array(n), z = new Float32Array(n + 1);
  const v = new Int32Array(n), from = new Int32Array(n), row = near ? new Int32Array(w) : null;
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
      from[q] = v[k];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    dt(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
    if (near) for (let y = 0; y < h; y++) near[y * w + x] = from[y] * w + x;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    dt(w);
    for (let x = 0; x < w; x++) d[y * w + x] = out[x];
    if (near && row) {
      for (let x = 0; x < w; x++) row[x] = near[y * w + from[x]];
      near.set(row, y * w);
    }
  }
  return d;
}

/**
 * Vervagen zoals de laagstijlen van Photoshop: twee kastvervagingen van precies `size` breed. Het effect
 * reikt daardoor exact `size` pixels ver. Een breedte met een breuk telt de buitenste pixels deels mee.
 */
export function tent(a: Float32Array, w: number, h: number, size: number) {
  if (!(size > 1.001)) return;
  const tmp = new Float32Array(a.length);
  const r = (size - 1) / 2, ir = Math.floor(r + 1e-6), f = Math.max(0, r - ir), inv = 1 / size;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let acc = 0;
      for (let x = 0; x <= ir && x < w; x++) acc += a[o + x];
      for (let x = 0; x < w; x++) {
        const hi = x + ir + 1, lo = x - ir - 1;
        const add = hi < w ? a[o + hi] : 0, end = lo >= 0 ? a[o + lo] : 0;
        const v = (acc + f * (add + end)) * inv;
        tmp[o + x] = v < 1e-7 ? 0 : v;
        acc += add - (lo + 1 >= 0 ? a[o + lo + 1] : 0);
      }
    }
    const acc = new Float64Array(w);
    for (let y = 0; y <= ir && y < h; y++) for (let x = 0, o = y * w; x < w; x++) acc[x] += tmp[o + x];
    for (let y = 0; y < h; y++) {
      const o = y * w, hi = y + ir + 1 < h ? (y + ir + 1) * w : -1, end = y - ir - 1 >= 0 ? (y - ir - 1) * w : -1, rem = y - ir >= 0 ? (y - ir) * w : -1;
      for (let x = 0; x < w; x++) {
        const add = hi >= 0 ? tmp[hi + x] : 0;
        const v = (acc[x] + f * (add + (end >= 0 ? tmp[end + x] : 0))) * inv;
        a[o + x] = v < 1e-7 ? 0 : v > 1 ? 1 : v;
        acc[x] += add - (rem >= 0 ? tmp[rem + x] : 0);
      }
    }
  }
}

/** Afstand van het midden van een pixel tot een rechte rand met deze richting, als de rand een deel `a` van de pixel vult. */
function edgeAt(nx: number, ny: number, a: number): number {
  const p = Math.max(Math.abs(nx), Math.abs(ny)) || 1, q = Math.min(Math.abs(nx), Math.abs(ny)), a1 = q / p / 2;
  if (a < a1) return 0.5 * (p + q) - Math.sqrt(2 * p * q * a);
  if (a < 1 - a1) return (0.5 - a) * p;
  return -0.5 * (p + q) + Math.sqrt(2 * p * q * (1 - a));
}

/**
 * Afstand van elke pixel tot de rand van de vorm: positief erbinnen, negatief erbuiten. De zachte
 * randpixels bepalen waar de rand precies loopt, dus ook schuine randen komen er glad uit.
 * De rand van het beeld telt als rand van de vorm. Verder dan `reach` pixels is het een benadering.
 */
export function signedDistance(A: Float32Array, w: number, h: number, reach = Infinity): Float32Array {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : A[y * w + x]);
  /** per randpixel: het punt op de rand (x, y) en de richting naar buiten (x, y) */
  const slot = new Int32Array(w * h).fill(-1);
  let pts = new Float32Array(4096), n = 0;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (A[i] < 0.5) continue;
      const l = at(x - 1, y), r = at(x + 1, y), u = at(x, y - 1), d = at(x, y + 1);
      if (l >= 0.5 && r >= 0.5 && u >= 0.5 && d >= 0.5) continue;
      const a = at(x - 1, y - 1), b = at(x + 1, y - 1), c = at(x - 1, y + 1), e = at(x + 1, y + 1);
      let nx = a + 2 * l + c - b - 2 * r - e, ny = a + 2 * u + b - c - 2 * d - e;
      const m = Math.hypot(nx, ny);
      if (m < 1e-3) nx = ny = 0;
      else {
        nx /= m;
        ny /= m;
      }
      // hoe ver de rand voorbij het midden van deze pixel ligt; is die bijna vol, dan zegt de zachte buur het
      const big = Math.max(Math.abs(nx), Math.abs(ny)) || 1, low = Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? r : l) : ny > 0 ? d : u;
      const o = A[i] > 0.9 && low < 0.5 ? big - edgeAt(nx, ny, low) : -edgeAt(nx, ny, A[i]);
      if (n * 4 + 4 > pts.length) {
        const more = new Float32Array(pts.length * 2);
        more.set(pts);
        pts = more;
      }
      pts.set([x + nx * o, y + ny * o, nx, ny], n * 4);
      slot[i] = n++;
    }
  const near = new Int32Array(w * h);
  const D = distance2(w, h, (i) => slot[i] >= 0, near);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const inside = A[i] >= 0.5;
      if (!n) {
        D[i] = inside ? 1e9 : -1e9;
        continue;
      }
      const rough = Math.sqrt(D[i]);
      let best = 1e9, sign = inside ? 1 : -1;
      if (rough > reach + 2) best = rough;
      else {
        let last = -1;
        for (let q = 0; q < 5; q++) {
          if ((q === 1 && x === 0) || (q === 2 && x === w - 1) || (q === 3 && y === 0) || (q === 4 && y === h - 1)) continue;
          const j = near[q === 0 ? i : q === 1 ? i - 1 : q === 2 ? i + 1 : q === 3 ? i - w : i + w];
          if (j === last) continue;
          last = j;
          const p = slot[j] * 4, dx = x - pts[p], dy = y - pts[p + 1];
          let e = Math.hypot(dx, dy);
          if (e < 3) {
            // vlakbij: loodrecht op de rand meten, zolang het punt er recht tegenover ligt
            const out = dx * pts[p + 2] + dy * pts[p + 3], along = Math.abs(dx * pts[p + 3] - dy * pts[p + 2]);
            if (along < 0.8) {
              e = Math.abs(out);
              if (e < best && e < 0.75) sign = out > 0 ? -1 : 1;
            }
          }
          if (e < best) best = e;
        }
      }
      D[i] = sign * best;
    }
  return D;
}

/** Verschoven kopie (buiten het beeld: leeg). */
function shifted(a: Float32Array, w: number, h: number, dx: number, dy: number) {
  const ix = Math.round(dx), iy = Math.round(dy);
  if (!ix && !iy) return Float32Array.from(a);
  const o = new Float32Array(a.length);
  const x0 = Math.max(0, ix), x1 = Math.min(w, w + ix);
  if (x1 > x0) for (let y = Math.max(0, iy); y < Math.min(h, h + iy); y++) o.set(a.subarray((y - iy) * w + x0 - ix, (y - iy) * w + x1 - ix), y * w + x0);
  return o;
}

const shadowOffset = (angle: number, dist: number): [number, number] => {
  const r = (angle * Math.PI) / 180;
  return [-Math.cos(r) * dist, Math.sin(r) * dist];
};

/** Hoeveel ruimte rond de laag de effecten nodig hebben. */
export function effectPad(s: LayerStyle): number {
  let p = 0;
  for (const d of effectsOf(s, 'dropShadow')) p = Math.max(p, d.distance + d.size);
  for (const b of effectsOf(s, 'bevel')) if ((b.kind ?? 'inner') !== 'inner') p = Math.max(p, b.size + b.soften + 2);
  for (const g of effectsOf(s, 'outerGlow')) p = Math.max(p, g.size + 1);
  let line = 0;
  for (const k of effectsOf(s, 'stroke')) if (k.position !== 'inside') line = Math.max(line, k.size);
  return Math.ceil(Math.max(p, line)) + 2;
}

/** Vaste toevalswaarde 0..1 per pixel van het document: de korrel verspringt niet bij elke berekening. */
function grain(x: number, y: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ 0x9e3779b9;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h & 0xffff) / 65536;
}

/** Ruis in een effect: in het zachte deel vallen er pixels weg, in het volle deel wisselt de dekking. */
function addNoise(a: Float32Array, R: Region, amount = 0) {
  if (!(amount > 0)) return;
  for (let y = 0, i = 0; y < R.h; y++)
    for (let x = 0; x < R.w; x++, i++) {
      const v = a[i];
      if (v <= 0) continue;
      const n = grain(R.x + x, R.y + y);
      if (v >= 0.95) a[i] = clamp01(v * (1 + (n - 0.5) * 2 * amount));
      else a[i] = n < amount * (1 - v) * (0.22 + 0.024 / v) ? 0 : clamp01(v * (1 + 2 * amount * n));
    }
}

// ---------- tegels maken ----------

/** kleur (rechte RGBA) op een punt van het document; `i` = plaats in het rekengebied, of -1 erbuiten */
type ColorAt = (x: number, y: number, out: Float32Array, i: number) => void;

/** Alfa met één kleur (of een kleur per punt) opdelen in tegels; lege tegels worden weggelaten. */
function alphaTiles(sink: FxSink, a: Float32Array, R: Region, paint: [number, number, number] | ColorAt, TILE: number) {
  const AT = alphaTable();
  const flat = typeof paint === 'function' ? null : paint;
  const at = flat ? null : (paint as ColorAt);
  const c = flat ? flat.map(toHalf) : [0, 0, 0];
  const p = new Float32Array(4);
  for (let ty = Math.floor(R.y / TILE); ty * TILE < R.y + R.h; ty++)
    for (let tx = Math.floor(R.x / TILE); tx * TILE < R.x + R.w; tx++) {
      const k = tileKey(tx, ty);
      if (sink.skip?.(k)) continue;
      // een gevraagde tegel ligt altijd helemaal in R; aan de randen van het document mag hij uitsteken
      const x0 = tx * TILE - R.x, y0 = ty * TILE - R.y;
      const w = Math.min(TILE, R.w - x0), h = Math.min(TILE, R.h - y0);
      let any = false, full = !!flat;
      for (let y = 0; y < h; y++) {
        const row = (y0 + y) * R.w + x0;
        for (let x = 0; x < w; x++) {
          const v = a[row + x];
          if (v > 1 / 4096) any = true;
          if (v < 1 - 1 / 4096) full = false;
        }
      }
      if (!any) continue;
      if (full && w === TILE && h === TILE) {
        sink.tile(k, { solid: [flat![0], flat![1], flat![2], 1] });
        continue;
      }
      const buf = new Uint16Array(TILE * TILE * 4);
      for (let y = 0; y < h; y++) {
        const row = (y0 + y) * R.w + x0;
        let o = y * TILE * 4;
        for (let x = 0; x < w; x++, o += 4) {
          let v = a[row + x];
          if (v <= 0) continue;
          if (at) {
            at(tx * TILE + x + 0.5, ty * TILE + y + 0.5, p, row + x);
            buf[o] = toHalf(p[0]);
            buf[o + 1] = toHalf(p[1]);
            buf[o + 2] = toHalf(p[2]);
            v *= p[3];
          } else {
            buf[o] = c[0];
            buf[o + 1] = c[1];
            buf[o + 2] = c[2];
          }
          buf[o + 3] = AT[Math.round(clamp01(v) * 4096)];
        }
      }
      sink.tile(k, buf);
    }
}

/** Satijn: twee verschoven, vervaagde kopieën van de vorm van elkaar afgetrokken. */
function satinAlpha(A: Float32Array, w: number, h: number, s: FxSatin): Float32Array {
  const b = Float32Array.from(A);
  tent(b, w, h, s.size);
  const [dx, dy] = shadowOffset(s.angle, Math.max(1, s.distance));
  const p = shifted(b, w, h, dx, dy), q = shifted(b, w, h, -dx, -dy);
  for (let i = 0; i < p.length; i++) p[i] = Math.abs(p[i] - q[i]);
  // Photoshop leest de contour hier vanaf het andere eind
  const t = contourTable(s.contour);
  if (t) applyTable(p, Float32Array.from({ length: CONTOUR_N + 1 }, (_, i) => Math.abs(t[CONTOUR_N - i] - t[CONTOUR_N])), false, s.aa ? w : 0);
  if (s.invert) for (let i = 0; i < p.length; i++) p[i] = 1 - p[i];
  return p;
}

/** Hoogte van het reliëf: afgerond uit de vervaagde vorm, of gebeiteld uit de afstand tot de rand. */
function bevelHeight(A: Float32Array, R: Region, b: FxBevel, dist: () => Float32Array, scale: number, box: Box, st: Size): Float32Array {
  const w = R.w, h = R.h, kind = b.kind ?? 'inner', size = Math.max(1, b.size);
  const both = kind === 'emboss' || kind === 'pillow', tech = b.technique ?? 'smooth';
  const H = Float32Array.from(A);
  if (tech === 'smooth') tent(H, w, h, both ? size / 2 : size);
  else {
    const D = dist(), soft = tech === 'chiselSoft', ramp = size + 1;
    for (let i = 0; i < H.length; i++) {
      const d = D[i];
      if (both) H[i] = clamp01(0.5 + (0.5 * d) / (size / 2 + 0.5));
      else if (kind === 'outer') {
        const top = (size + 2) / ramp;
        H[i] = d >= 0 ? top : soft ? 1 - clamp01((0.5 - d) / ramp) : Math.min(top, Math.max(0, (size + 1.5 + d) / ramp));
      } else H[i] = d <= 0 ? 0 : soft ? Math.min((size + 2) / ramp, (d + 1.5) / ramp) : clamp01((d + 0.5) / ramp);
    }
    if (soft && both) tent(H, w, h, Math.max(1, size / 4));
  }
  // onderdeel Contour: het profiel van de helling
  if (b.contourOn !== false) {
    const t = contourTable(b.contour), k = 2 * Math.min(1, Math.max(0.01, b.range ?? 0.5));
    if (t || k !== 1) {
      if (k !== 1) for (let i = 0; i < H.length; i++) H[i] = Math.min(1, H[i] / k);
      if (t) applyTable(H, t, false, b.contourAa ? w : 0);
    }
  }
  // onderdeel Structuur: het patroon als extra hoogte
  const tx = b.texture;
  if (tx?.on && tx.depth && scale) {
    const at = patternColor(tx, hexToRgb, st, box), p = new Float32Array(4), k = tx.depth / 100 / scale;
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i++) {
        at(R.x + x + 0.5, R.y + y + 0.5, p, i);
        const l = (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) * p[3];
        H[i] += k * (tx.invert ? 1 - l : l);
      }
  }
  if (b.soften >= 1) {
    // structuur kan boven 1 of onder 0 uitkomen: eerst passend maken, vervagen, en weer terug
    let top = 1, low = 0;
    for (let i = 0; i < H.length; i++) {
      if (H[i] > top) top = H[i];
      if (H[i] < low) low = H[i];
    }
    const span = top - low, plain = span === 1;
    if (!plain) for (let i = 0; i < H.length; i++) H[i] = (H[i] - low) / span;
    tent(H, w, h, b.soften);
    if (!plain) for (let i = 0; i < H.length; i++) H[i] = H[i] * span + low;
  }
  return H;
}

/** Schuine kant: het reliëf, belicht onder een hoek. Geeft [licht, schaduw]. */
function bevelLight(H: Float32Array, w: number, h: number, b: FxBevel, scale: number): [Float32Array, Float32Array] {
  const ang = (b.angle * Math.PI) / 180, alt = (Math.min(90, Math.max(0, b.altitude)) * Math.PI) / 180;
  // richting naar het licht; hoek 90° = licht van boven (y wijst omlaag)
  const lx = Math.cos(alt) * Math.cos(ang), ly = -Math.cos(alt) * Math.sin(ang), lz = Math.sin(alt);
  const S = new Float32Array(H.length), lo = new Float32Array(H.length);
  for (let y = 0; y < h; y++) {
    const u = (y > 0 ? y - 1 : 0) * w, d = (y < h - 1 ? y + 1 : y) * w, o = y * w;
    for (let x = 0; x < w; x++) {
      const gx = (H[o + (x < w - 1 ? x + 1 : x)] - H[o + (x > 0 ? x - 1 : 0)]) * 0.5 * scale;
      const gy = (H[d + x] - H[u + x]) * 0.5 * scale;
      S[o + x] = (lz - gx * lx - gy * ly) / Math.sqrt(gx * gx + gy * gy + 1);
    }
  }
  // glanscontour: loopt over de belichting zelf, vandaar de strepen in chroom
  const t = contourTable(b.gloss);
  if (t) applyTable(S, t, false, b.glossAa ? w : 0);
  const up = 1 / Math.max(1e-3, 1 - lz), dn = 1 / Math.max(1e-3, lz);
  for (let i = 0; i < S.length; i++) {
    const k = S[i] - lz;
    S[i] = k > 0 ? Math.min(1, k * up) : 0;
    if (k < 0) lo[i] = Math.min(1, -k * dn);
  }
  return [S, lo];
}

/** kader [x0, y0, x1, y1] in pixels van het document */
type Box = [number, number, number, number];
interface Size { width: number; height: number }
type Col = (hex: string) => [number, number, number];

interface GradientLook { stops: GradientStop[]; smooth?: number; shape?: string; angle: number; scale?: number; reverse: boolean; align?: boolean; x?: number; y?: number; dither?: boolean }

/** kleuren uit de tabel van een verloop; t = 0..1 */
function rampColor(g: { stops: GradientStop[]; smooth?: number; reverse?: boolean; dither?: boolean }, col: Col) {
  const ramp = gradientRamp(g.stops, col, g.reverse, RAMP_N, g.smooth ?? 0);
  return (t: number, x: number, y: number, out: Float32Array) => {
    const p = clamp01(t) * (RAMP_N - 1), i = Math.min(RAMP_N - 2, p | 0), f = p - i, o = i * 4;
    for (let j = 0; j < 4; j++) out[j] = ramp[o + j] * (1 - f) + ramp[o + 4 + j] * f;
    if (g.dither) {
      const n = (grain(x | 0, y | 0) - 0.5) / 255;
      out[0] += n; out[1] += n; out[2] += n;
    }
  };
}

function gradientColor(g: GradientLook, col: Col, layer: Box, st: Size): ColorAt {
  const [x0, y0, x1, y1] = g.align === false ? [0, 0, st.width, st.height] : layer;
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const cx = (x0 + x1) / 2 + (g.x ?? 0) * bw, cy = (y0 + y1) / 2 + (g.y ?? 0) * bh;
  const r = (g.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), k = Math.max(0.01, (g.scale ?? 100) / 100);
  const shape = g.shape ?? 'linear';
  // rechte verlopen lopen van rand tot rand door het midden; ronde volgen het kader als ellips
  const chord = Math.max(1, Math.min(bw / Math.max(1e-6, Math.abs(c)), bh / Math.max(1e-6, Math.abs(s)))) * k;
  const half = (Math.max(1, Math.hypot(c * bw, s * bh)) * k) / 2;
  const at = rampColor(g, col);
  return (x, y, out) => {
    const dx = x - cx, dy = y - cy, along = dx * c - dy * s, across = dx * s + dy * c;
    const t =
      shape === 'reflected' ? Math.abs(along) / (chord / 2)
      : shape === 'radial' ? Math.hypot(dx, dy) / half
      : shape === 'diamond' ? (Math.abs(along) + Math.abs(across)) / half
      : shape === 'angle' ? ((Math.atan2(across, along) / (2 * Math.PI)) + 1) % 1
      : along / chord + 0.5;
    at(t, x, y, out);
  };
}

function patternColor(p: { pattern: PatternRef; scale: number; angle?: number; link?: boolean; x?: number; y?: number }, col: Col, st: Size, layer: Box): ColorAt {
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
  const r = ((p.angle ?? 0) * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  // oudere documenten (zonder `link`) meten vanuit het midden
  const [ox, oy] = p.link === undefined ? [st.width / 2, st.height / 2] : p.link ? [layer[0], layer[1]] : [0, 0];
  const cx = ox + (p.x ?? 0), cy = oy + (p.y ?? 0);
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  return (x, y, out) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cos - dy * sin) * sx - 0.5, v = (dx * sin + dy * cos) * sy - 0.5;
    const iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv;
    const a = wrap(iu, w), b = wrap(iu + 1, w), c = wrap(iv, h) * w, e = wrap(iv + 1, h) * w;
    for (let i = 0; i < 4; i++) out[i] = (px[(c + a) * 4 + i] * (1 - fu) + px[(c + b) * 4 + i] * fu) * (1 - fv) + (px[(e + a) * 4 + i] * (1 - fu) + px[(e + b) * 4 + i] * fu) * fv;
    if (out[3] > 1e-6) for (let i = 0; i < 3; i++) out[i] /= out[3];
  };
}

/** Een kleur per punt als tegels; met `shape` telt de dekking van de vorm mee. */
function colorTiles(sink: FxSink, R: Region, keys: string[], at: ColorAt, shape: Float32Array | null, TILE: number) {
  if (shape) return alphaTiles(sink, shape, R, at, TILE);
  const c = new Float32Array(4);
  for (const k of keys) {
    const [tx, ty] = parseKey(k);
    const buf = new Uint16Array(TILE * TILE * 4);
    for (let y = 0; y < TILE; y++) {
      let o = y * TILE * 4;
      for (let x = 0; x < TILE; x++, o += 4) {
        at(tx * TILE + x + 0.5, ty * TILE + y + 0.5, c, -1);
        buf[o] = toHalf(c[0]);
        buf[o + 1] = toHalf(c[1]);
        buf[o + 2] = toHalf(c[2]);
        buf[o + 3] = toHalf(c[3]);
      }
    }
    sink.tile(k, buf);
  }
}

/** Berekent alle effecten van een laag. */
export function computeFx(o: FxInput, sink: FxSink) {
  if (o.only) {
    const only = new Set(o.only), all = sink;
    sink = { part: (...a) => all.part(...a), tile: (k, t) => void (only.has(k) && all.tile(k, t)), skip: (k) => !only.has(k) };
  }
  const { R, cov, shaped, keys } = o;
  const k = 1 / 2 ** o.lod, TS = DOC_TILE >> o.lod;
  const st = { width: o.doc.width * k, height: o.doc.height * k };
  const col: Col = (hex) => convertColor(hexToRgb(hex), 'srgb', o.space);
  const HT = halfTable();
  const n = R.w * R.h, W = R.w, Hh = R.h;
  const A = new Float32Array(n);
  for (let i = 0; i < n; i++) A[i] = clamp01(HT[o.alpha[i]]);
  // wat het laag- of vectormasker weghaalt, telt ook niet mee voor de effecten
  if (cov) for (let i = 0; i < n; i++) A[i] *= cov[i];
  const put = (where: FxWhere, name: string, a: Float32Array, paint: [number, number, number] | ColorAt, blend: BlendMode, opacity: number) => {
    sink.part(where, name, blend, opacity);
    alphaTiles(sink, a, R, paint, TS);
  };
  // begrenzing van de inhoud (voor verlopen en gekoppelde patronen)
  let bx0 = W, by0 = Hh, bx1 = -1, by1 = -1;
  for (let y = 0; y < Hh; y++)
    for (let x = 0; x < W; x++)
      if (A[y * W + x] > 0.01) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        by1 = y;
      }
  if (bx1 < 0 && !o.box) return;
  const box: Box = o.box ?? [bx0 + R.x, by0 + R.y, bx1 + 1 + R.x, by1 + 1 + R.y];
  let sd: Float32Array | null = null;
  const s = scaleStyle(o.style, k);
  let reach = 2;
  for (const id of ['stroke', 'dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevel'] as const) for (const e of effectsOf(s, id)) reach = Math.max(reach, e.size + 2);
  const dist = () => (sd ??= signedDistance(A, W, Hh, reach));
  // van de vorm (of het tegendeel) alleen bij een lagere vuldekking: dan schijnt er iets doorheen
  const inside = (a: Float32Array) => {
    if (shaped) for (let i = 0; i < n; i++) a[i] *= A[i];
    return a;
  };
  const outside = (a: Float32Array) => {
    if (shaped) for (let i = 0; i < n; i++) a[i] *= 1 - A[i];
    return a;
  };
  /** de vorm, `r` pixels groter (of kleiner als r negatief is) */
  const grown = (r: number) => {
    if (Math.abs(r) < 0.05) return Float32Array.from(A);
    const D = dist(), a = new Float32Array(n);
    if (r > 0) for (let i = 0; i < n; i++) a[i] = Math.max(A[i], clamp01(r + D[i] + 0.5));
    else for (let i = 0; i < n; i++) a[i] = Math.min(A[i], clamp01(D[i] + r + 0.5));
    return a;
  };
  /** schaduw of zachte gloed: een deel van de grootte is uitbreiden, de rest is vervagen */
  const soft = (e: { size: number; spread: number }, inner: boolean, dx = 0, dy = 0) => {
    const grow = e.size * clamp01(e.spread);
    const a = shifted(grown(inner ? -grow : grow), W, Hh, dx, dy);
    tent(a, W, Hh, e.size - grow);
    if (inner) for (let i = 0; i < n; i++) a[i] = 1 - a[i];
    return a;
  };
  const shadow = (e: FxShadow, inner: boolean) => {
    const a = soft(e, inner, ...shadowOffset(e.angle, e.distance));
    applyContour(a, e.contour, true, e.aa ? W : 0);
    addNoise(a, R, e.noise);
    return a;
  };
  /** gloed: de dekking, en bij een verloop ook de kleur */
  const glow = (e: FxGlow, inner: boolean): [Float32Array, [number, number, number] | ColorAt] => {
    let a: Float32Array;
    if (e.technique === 'precise') {
      const D = dist(), solid = e.size * clamp01(e.spread), len = e.size + 1 - solid;
      a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, 0.5 * (1 - ((inner ? D[i] : -D[i]) - solid) / len)));
    } else a = soft(e, inner);
    const range = Math.min(1, Math.max(0.01, e.range ?? 1));
    if (range < 1) for (let i = 0; i < n; i++) a[i] = Math.min(1, a[i] / range);
    if (inner && e.source === 'center') for (let i = 0; i < n; i++) a[i] = 1 - a[i];
    if (!e.stops || e.stops.length < 2) {
      applyContour(a, e.contour, true, e.aa ? W : 0);
      addNoise(a, R, e.noise);
      return [a, col(e.color)];
    }
    // verloop: loopt van de rand naar buiten; de contour en de korrel verschuiven de plaats in het verloop
    const t = contourTable(e.contour), at = rampColor({ stops: e.stops, smooth: e.smooth }, col), j = e.jitter ?? 0;
    const pos = Float32Array.from(a);
    for (let i = 0; i < n; i++) if (a[i] > 0) a[i] = 1;
    addNoise(a, R, e.noise);
    return [a, (x, y, out, i) => {
      let v = 1 - (t ? contourAt(t, pos[i]) : pos[i]);
      if (j > 0) v += j * (2 * grain((x | 0) + 7919, (y | 0) + 104729) - 1);
      at(v, x, y, out);
    }];
  };

  // de extra effecten liggen onder het eerste, dus die eerst
  for (const ds of effectsOf(s, 'dropShadow').reverse()) {
    const a = shadow(ds, false);
    put('below', 'Slagschaduw', ds.knock === false ? a : outside(a), col(ds.color), ds.blend, ds.opacity);
  }
  for (const og of effectsOf(s, 'outerGlow')) {
    const [a, c] = glow(og, false);
    put('below', 'Gloed buiten', outside(a), c, og.blend, og.opacity);
  }
  // van onder naar boven: patroon, verloop, kleur, satijn, gloed binnen, schaduw binnen, lijn, reliëf
  for (const po of effectsOf(s, 'patternOverlay')) {
    sink.part('inner', 'Patroonbedekking', po.blend, po.opacity);
    colorTiles(sink, R, keys, patternColor(po, col, st, box), shaped ? A : null, TS);
  }
  for (const go of effectsOf(s, 'gradientOverlay').reverse()) {
    sink.part('inner', 'Verloopbedekking', go.blend, go.opacity);
    const stops = go.stops && go.stops.length > 1 ? go.stops : [{ pos: 0, hex: go.from, alpha: 1 }, { pos: 1, hex: go.to, alpha: 1 }];
    colorTiles(sink, R, keys, gradientColor({ ...go, stops }, col, box, st), shaped ? A : null, TS);
  }
  for (const co of effectsOf(s, 'colorOverlay').reverse()) {
    const c = col(co.color);
    if (shaped) put('inner', 'Kleurbedekking', A, c, co.blend, co.opacity);
    else {
      sink.part('inner', 'Kleurbedekking', co.blend, co.opacity);
      for (const key of keys) sink.tile(key, { solid: [c[0], c[1], c[2], 1] });
    }
  }
  for (const sa of effectsOf(s, 'satin')) put('inner', 'Satijn', inside(satinAlpha(A, W, Hh, sa)), col(sa.color), sa.blend, sa.opacity);
  for (const ig of effectsOf(s, 'innerGlow')) {
    const [a, c] = glow(ig, true);
    put('inner', 'Gloed binnen', inside(a), c, ig.blend, ig.opacity);
  }
  for (const is of effectsOf(s, 'innerShadow').reverse()) put('inner', 'Schaduw binnen', inside(shadow(is, true)), col(is.color), is.blend, is.opacity);

  // lijn: het deel buiten de vorm ligt eronder, het deel binnen erop, zodat de rand naadloos is
  const widths = (e: FxStroke) => [e.position === 'outside' ? e.size : e.position === 'center' ? e.size / 2 : 0, e.position === 'inside' ? e.size : e.position === 'center' ? e.size / 2 : 0];
  for (const e of effectsOf(s, 'stroke').reverse()) {
    if (!(e.size > 0)) continue;
    const [wo, wi] = widths(e), D = dist();
    const b: Box = [box[0] - wo, box[1] - wo, box[2] + wo, box[3] + wo];
    let paint: [number, number, number] | ColorAt = col(e.color);
    if (e.fill === 'gradient' && e.gradient) {
      if (e.gradient.shape === 'burst') {
        // volgt de rand: van de buitenkant van de lijn naar de binnenkant
        const at = rampColor(e.gradient, col), len = (e.size * Math.max(1, e.gradient.scale)) / 100;
        paint = (x, y, out, i) => at((D[i] + wo) / len, x, y, out);
      } else paint = gradientColor(e.gradient, col, b, st);
    } else if (e.fill === 'pattern' && e.pattern) paint = patternColor(e.pattern, col, st, b);
    if (wo > 0) {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = D[i] < 0 ? clamp01(wo + D[i] + 0.5) : clamp01(1.5 - D[i]);
      put('below', 'Lijn', outside(a), paint, e.blend, e.opacity);
    }
    if (wi > 0) {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = A[i] > 0 ? clamp01(wi - D[i] + 0.5) : 0;
      put('inner', 'Lijn', inside(a), paint, e.blend, e.opacity);
    }
  }

  for (const bv of effectsOf(s, 'bevel')) {
    const kind = bv.kind ?? 'inner', hiBlend = bv.hiBlend ?? 'screen', loBlend = bv.loBlend ?? 'multiply';
    const size = Math.max(1, bv.size), smooth = (bv.technique ?? 'smooth') === 'smooth', both = kind === 'emboss' || kind === 'pillow';
    const scale = (bv.depth / 100) * (smooth && !both ? size : size / 2) * (bv.down ? -1 : 1);
    const add = (where: FxWhere, light: Float32Array, dark: Float32Array) => {
      put(where, 'Reliëf schaduw', dark, col(bv.loColor ?? '#000000'), loBlend, bv.shadow);
      put(where, 'Reliëf licht', light, col(bv.hiColor ?? '#ffffff'), hiBlend, bv.highlight);
    };
    if (kind === 'stroke') {
      // reliëf op de lijn zelf: de lijn is dan de vorm
      const first = effectsOf(s, 'stroke')[0];
      if (!first || !(first.size > 0)) continue;
      const [wo, wi] = widths(first), D = dist(), ring = new Float32Array(n);
      for (let i = 0; i < n; i++) ring[i] = Math.min(clamp01(wo + D[i] + 0.5), clamp01(wi - D[i] + 0.5));
      let rd: Float32Array | null = null;
      const [hi, lo] = bevelLight(bevelHeight(ring, R, bv, () => (rd ??= signedDistance(ring, W, Hh, reach)), scale, box, st), W, Hh, bv, scale);
      for (let i = 0; i < n; i++) {
        hi[i] *= ring[i];
        lo[i] *= ring[i];
      }
      add('above', hi, lo);
      continue;
    }
    const H = bevelHeight(A, R, bv, dist, scale, box, st);
    const [hi, lo] = bevelLight(H, W, Hh, bv, scale);
    if (kind !== 'inner') {
      // buiten de vorm telt alleen waar de helling nog loopt; kussen: daar loopt ze de andere kant op
      const [h2, l2] = kind === 'pillow' ? bevelLight(H, W, Hh, bv, -scale) : [Float32Array.from(hi), Float32Array.from(lo)];
      for (let y = 0, i = 0; y < Hh; y++)
        for (let x = 0; x < W; x++, i++) {
          const on = A[i] < 0.999 && (H[i] > 1e-5 || (x > 0 && H[i - 1] > 1e-5) || (x < W - 1 && H[i + 1] > 1e-5) || (y > 0 && H[i - W] > 1e-5) || (y < Hh - 1 && H[i + W] > 1e-5));
          if (!on) h2[i] = l2[i] = 0;
        }
      add('below', outside(h2), outside(l2));
    }
    if (kind !== 'outer') add('inner', inside(hi), inside(lo));
  }
}
