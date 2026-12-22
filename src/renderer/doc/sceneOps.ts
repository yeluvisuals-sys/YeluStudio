// Voorwerpen en hun omgeving: schaduw mee selecteren, een ingeplakt voorwerp laten passen bij de foto,
// en zelf lampen zetten. Rekenen gebeurt op een verkleind beeld; het resultaat komt op volle grootte.
import type { DocSession } from './session';
import { compile } from '../gpu/compositor';
import { find, insertLayer, mapLayer, newAdjustLayer, newId, type DocState, type Layer, type MaskTileRef, type PixelLayer, type Selection } from '../../core/document';
import { convertColor } from '../../core/color';
import type { SpaceId } from '../../shared/api';
import { toHalf } from '../../core/half';
import { at } from '../../core/planes';
import { castShadow, growShadow, type ShadowParams } from '../../core/shadows';
import { matchCurves, measureLook, type Look } from '../../core/harmonize';
import { lightMap, litColor, makeScene, type Lamp, type Scene } from '../../core/relight';
import type { Pt } from '../../core/adjust';
import { halfTable } from './transformOps';
import { cover, selectionBounds } from './retouchOps';
import { gatherMask, scatterColor, scatterMask, wholeDoc, type Region } from './region';

export interface Small {
  /** gebied in het document */
  R: Region;
  w: number;
  h: number;
  /** één klein pixel = k documentpixels */
  k: number;
  rgb: Float32Array;
  alpha: Float32Array;
}

const stop = (s?: AbortSignal) => {
  if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

/** Verkleint een RGBA-beeld (halve waarden) met blokgemiddelden tot hoogstens `max` pixels lang. */
export function shrinkRegion(px: Uint16Array, R: Region, max: number): Small {
  const H = halfTable(), k = Math.max(1, Math.max(R.w, R.h) / max), w = Math.max(1, Math.round(R.w / k)), h = Math.max(1, Math.round(R.h / k));
  const rgb = new Float32Array(w * h * 3), alpha = new Float32Array(w * h);
  // bij grote foto's niet elke pixel lezen: 4 × 4 punten per blok volstaat
  const step = Math.max(1, Math.floor(k / 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor(x * k), y0 = Math.floor(y * k), x1 = Math.min(R.w, Math.max(x0 + 1, Math.floor((x + 1) * k))), y1 = Math.min(R.h, Math.max(y0 + 1, Math.floor((y + 1) * k)));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) {
      const o = (yy * R.w + xx) * 4, q = H[px[o + 3]];
      r += H[px[o]] * q;
      g += H[px[o + 1]] * q;
      b += H[px[o + 2]] * q;
      a += q;
      n++;
    }
    const i = y * w + x, d = a > 1e-4 ? 1 / a : 0;
    rgb[i * 3] = r * d;
    rgb[i * 3 + 1] = g * d;
    rgb[i * 3 + 2] = b * d;
    alpha[i] = a / n;
  }
  return { R, w, h, k, rgb, alpha };
}

const shrinkMask = (m: Uint16Array, s: Small): Uint8Array => {
  const H = halfTable(), out = new Uint8Array(s.w * s.h);
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const x0 = Math.floor(x * s.k), y0 = Math.floor(y * s.k), x1 = Math.min(s.R.w, Math.max(x0 + 1, Math.ceil((x + 1) * s.k))), y1 = Math.min(s.R.h, Math.max(y0 + 1, Math.ceil((y + 1) * s.k)));
    const st = Math.max(1, Math.floor(s.k / 3));
    for (let yy = y0; yy < y1 && !out[y * s.w + x]; yy += st) for (let xx = x0; xx < x1; xx += st) if (H[m[yy * s.R.w + xx]] > 0.3) { out[y * s.w + x] = 1; break; }
  }
  return out;
};

export interface Area { R: Region; m: Float32Array; shadow: boolean }

/** Een voorwerp (masker in vak `b`) met zijn schaduw of spiegeling erbij, op volle grootte. */
export async function areaWithShadow(d: DocSession, b: { x: number; y: number; w: number; h: number }, mask: (R: Region) => Promise<Uint16Array>, signal?: AbortSignal): Promise<Area> {
  const st = d.history.current, pad = Math.round(0.65 * Math.max(b.w, b.h)) + 16;
  const R = cover(st, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad })!;
  const m = await mask(R);
  const px = new Uint16Array(await d.compositePixels(undefined, signal, R));
  stop(signal);
  // het voorwerp wordt ongeveer 340 pixels groot
  const s = shrinkRegion(px, R, Math.min(1100, (Math.max(R.w, R.h) * 340) / Math.max(b.w, b.h)));
  const on = shrinkMask(m, s), grown = growShadow(s.rgb, on, s.w, s.h);
  const H = halfTable(), out = new Float32Array(R.w * R.h), src = Float32Array.from(grown ?? on);
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    const v = at(src, s.w, s.h, (x + 0.5) / s.k - 0.5, (y + 0.5) / s.k - 0.5), i = y * R.w + x;
    out[i] = Math.max(H[m[i]], Math.min(1, Math.max(0, (v - 0.25) * 2)));
  }
  return { R, m: out, shadow: !!grown };
}

/** De selectie met de schaduw of spiegeling van het voorwerp erbij; null = er is niets gevonden. */
export async function selectionWithShadow(d: DocSession, sel: Selection, signal?: AbortSignal): Promise<Selection | null> {
  const b = await selectionBounds(d, sel, signal);
  if (!b) return null;
  const a = await areaWithShadow(d, b, (R) => gatherMask(d, sel.tiles, 0, R, signal), signal);
  if (!a.shadow) return null;
  const half = new Uint16Array(a.m.length);
  for (let i = 0; i < half.length; i++) half[i] = toHalf(a.m[i]);
  const tiles = scatterMask(d, half, a.R) as Record<string, MaskTileRef>;
  return { tiles: Object.fromEntries(Object.entries(tiles).filter(([, r]) => !(typeof r === 'object' && r.solid <= 0))) };
}

/** Welk deel van de foto geselecteerd is (0..1). */
export async function selectedArea(d: DocSession): Promise<number> {
  const st = d.history.current;
  if (!st.selection) return 0;
  const m = await gatherMask(d, st.selection.tiles, 0, wholeDoc(st)), H = halfTable();
  return m.reduce((s, v) => s + H[v], 0) / m.length;
}

// ---------- samenstelling gelijktrekken ----------

async function render(d: DocSession, st: DocState, signal?: AbortSignal): Promise<Uint16Array> {
  await d.fx.ensure(st.layers);
  return new Uint16Array(await d.compositor.readComposite(st, compile(st, { fx: d.fx }), undefined, signal, wholeDoc(st)));
}

export interface MatchSource {
  layerId: string;
  fg: Small;
  bg: Small;
  from: Look;
  to: Look;
}

/** Meet het voorwerp op de actieve laag en de foto eronder. Geeft een uitleg terug als het niet kan. */
export async function matchSource(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<MatchSource | string> {
  const st = d.history.current, f = find(st.layers, st.activeLayerId), l = f?.layer;
  if (!l || l.kind === 'adjust') return 'Kies de laag met het voorwerp dat in de foto moet passen.';
  if (l.clipped) return 'Deze laag is aan een andere laag vastgeknipt. Maak het uitknipmasker eerst los.';
  const alone: Layer = { ...l, visible: true, opacity: 1, blend: 'normal', style: undefined } as Layer;
  const fgPx = await render(d, { ...st, layers: [alone], selection: undefined } as DocState, signal);
  progress(0.4);
  stop(signal);
  // de laag zelf en wat eraan vastgeknipt is, telt niet mee als foto
  const sibs = f!.parent ? f!.parent.children : st.layers, hide = new Set([l.id]);
  for (let i = f!.index - 1; i >= 0 && sibs[i].clipped; i--) hide.add(sibs[i].id);
  let layers = st.layers;
  for (const id of hide) layers = mapLayer(layers, id, (x) => ({ ...x, visible: false }));
  const bgPx = await render(d, { ...st, layers } as DocState, signal);
  progress(0.8);
  stop(signal);
  const R = wholeDoc(st), fg = shrinkRegion(fgPx, R, 1000), bg = shrinkRegion(bgPx, R, 1000);
  let n = 0, x0 = fg.w, x1 = 0, y0 = fg.h, y1 = 0;
  for (let i = 0; i < fg.alpha.length; i++) if (fg.alpha[i] > 0.5) {
    n++;
    const x = i % fg.w, y = (i - x) / fg.w;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (n < 30) return 'Deze laag is leeg. Kies de laag met het voorwerp.';
  if (n > 0.97 * fg.alpha.length) return 'Deze laag vult de hele foto. Knip het voorwerp eerst uit (bv. met Laag > Achtergrond verwijderen).';
  // de omgeving van het voorwerp telt, niet de hele foto
  const r = 0.6 * Math.max(x1 - x0, y1 - y0), near = new Float32Array(bg.alpha.length);
  for (let i = 0; i < near.length; i++) {
    const x = i % bg.w, y = (i - x) / bg.w;
    if (x >= x0 - r && x <= x1 + r && y >= y0 - r && y <= y1 + r) near[i] = bg.alpha[i];
  }
  const from = measureLook(fg.rgb, fg.alpha), to = measureLook(bg.rgb, near);
  if (!from || !to) return 'Er staat geen foto onder dit voorwerp om naar te kijken.';
  return { layerId: l.id, fg, bg, from, to };
}

export interface MatchParams {
  /** 0..1 */
  color: number;
  tone: number;
  shadow: ShadowParams | null;
}

const lookup = (c: Pt[]) => (v: number) => {
  let i = 1;
  while (i < c.length - 1 && v > c[i][0]) i++;
  const t = Math.min(1, Math.max(0, (v - c[i - 1][0]) / (c[i][0] - c[i - 1][0])));
  return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t;
};

/** Bewaarde kleuren (0..1, werkruimte) naar beeldpunten voor een canvas. */
function toImage(w: number, h: number, space: SpaceId, pixel: (i: number) => [number, number, number]): ImageData {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let c = pixel(i);
    if (space !== 'srgb') c = convertColor(c, space, 'srgb');
    out[i * 4] = c[0] * 255 + 0.5;
    out[i * 4 + 1] = c[1] * 255 + 0.5;
    out[i * 4 + 2] = c[2] * 255 + 0.5;
    out[i * 4 + 3] = 255;
  }
  return new ImageData(out, w, h);
}

export const smallImage = (d: DocSession, s: Small) => toImage(s.w, s.h, d.state.space, (i) => [s.rgb[i * 3], s.rgb[i * 3 + 1], s.rgb[i * 3 + 2]]);

export function matchPreview(d: DocSession, s: MatchSource, p: MatchParams): ImageData {
  const { fg, bg } = s, f = matchCurves(s.from, s.to, p.color, p.tone).map(lookup);
  const sh = p.shadow && castShadow(fg.alpha, fg.w, fg.h, p.shadow);
  return toImage(fg.w, fg.h, d.state.space, (i) => {
    const a = fg.alpha[i], k = (1 - (sh ? sh[i] : 0)) * (1 - a);
    return [0, 1, 2].map((c) => bg.rgb[i * 3 + c] * bg.alpha[i] * k + (a > 0 ? f[c](fg.rgb[i * 3 + c]) * a : 0)) as [number, number, number];
  });
}

/** Zet de curven (vastgeknipt aan het voorwerp) en de schaduw (eronder) als aparte lagen neer. */
export function applyMatch(d: DocSession, s: MatchSource, p: MatchParams) {
  const st = d.history.current, f = find(st.layers, s.layerId);
  if (!f) throw new Error('de laag met het voorwerp bestaat niet meer');
  const parent = f.parent?.id ?? null;
  let layers = st.layers;
  if (p.shadow) {
    const { fg } = s, sh = castShadow(fg.alpha, fg.w, fg.h, p.shadow);
    if (sh) {
      const { R, w, h, k } = fg, px = new Uint16Array(R.w * R.h * 4);
      for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
        const v = at(sh, w, h, (x + 0.5) / k - 0.5, (y + 0.5) / k - 0.5);
        if (v > 0.002) px[(y * R.w + x) * 4 + 3] = toHalf(v);
      }
      const tiles = Object.fromEntries(Object.entries(scatterColor(d, px, R)).filter(([, v]) => v !== undefined)) as PixelLayer['tiles'];
      const layer: PixelLayer = { kind: 'pixel', id: newId('l'), name: `Schaduw: ${f.layer.name}`, visible: true, opacity: 1, blend: 'multiply', clipped: false, mask: null, tiles };
      layers = insertLayer(layers, parent, f.index + 1, layer);
    }
  }
  if (p.color > 0 || p.tone > 0) {
    const [r, g, b] = matchCurves(s.from, s.to, p.color, p.tone);
    const id: Pt[] = [[0, 0], [1, 1]];
    layers = insertLayer(layers, parent, f.index, { ...newAdjustLayer(`Passend: ${f.layer.name}`, { type: 'curves', curves: { rgb: id, r, g, b } }), clipped: true });
  }
  if (layers === st.layers) return false;
  d.commit({ ...st, layers, activeLayerId: s.layerId, editMask: false }, 'Samenstelling gelijktrekken');
  return true;
}

// ---------- eigen lampen ----------

export interface LightSource {
  layer: PixelLayer;
  R: Region;
  px: Uint16Array;
  small: Small;
  /** diepte op het kleine raster en op een fijner raster */
  depth: Float32Array;
  fine: { w: number; h: number; depth: Float32Array };
}

/** Maakt van de pixels en de dieptekaart (allebei volle grootte) de bron voor het lampenvenster. */
export function lightSource(layer: PixelLayer, R: Region, px: Uint16Array, depth: Uint16Array): LightSource {
  const H = halfTable();
  const sample = (max: number) => {
    const k = Math.max(1, Math.max(R.w, R.h) / max), w = Math.round(R.w / k), h = Math.round(R.h / k), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = H[depth[Math.min(R.h - 1, Math.floor((y + 0.5) * k)) * R.w + Math.min(R.w - 1, Math.floor((x + 0.5) * k))]];
    return { w, h, depth: out };
  };
  return { layer, R, px, small: shrinkRegion(px, R, 620), depth: sample(620).depth, fine: sample(1600) };
}

export interface LightParams {
  lamps: Lamp[];
  /** 0..1,5: wat er overblijft van het licht dat al op de foto zit */
  ambient: number;
  /** 0,3..2 */
  relief: number;
}

let kept: { s: LightSource; relief: number; scene: Scene } | null = null;

export function lightPreview(d: DocSession, s: LightSource, p: LightParams): ImageData {
  const { w, h, rgb } = s.small;
  if (kept?.s !== s || kept.relief !== p.relief) kept = { s, relief: p.relief, scene: makeScene(s.depth, w, h, p.relief) };
  const L = lightMap(kept.scene, p.lamps, p.ambient);
  return toImage(w, h, d.state.space, (i) => litColor(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], L[i * 3], L[i * 3 + 1], L[i * 3 + 2]));
}

/** Rekent op volle grootte; het resultaat komt als nieuwe laag boven de bron. */
export async function applyLight(d: DocSession, s: LightSource, p: LightParams, progress: (f: number) => void, signal: AbortSignal) {
  const { w, h, depth } = s.fine, { R, px } = s, H = halfTable();
  const L = lightMap(makeScene(depth, w, h, p.relief), p.lamps, p.ambient);
  const planes = [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => L[i * 3 + c]));
  const out = new Uint16Array(px.length), kx = w / R.w, ky = h / R.h;
  progress(0.1);
  for (let y = 0; y < R.h; y++) {
    if (y % 64 === 0) {
      progress(0.1 + (0.8 * y) / R.h);
      await new Promise((r) => setTimeout(r));
      stop(signal);
    }
    for (let x = 0; x < R.w; x++) {
      const o = (y * R.w + x) * 4;
      if (!px[o + 3]) continue;
      const fx = (x + 0.5) * kx - 0.5, fy = (y + 0.5) * ky - 0.5;
      const c = litColor(H[px[o]], H[px[o + 1]], H[px[o + 2]], at(planes[0], w, h, fx, fy), at(planes[1], w, h, fx, fy), at(planes[2], w, h, fx, fy));
      out[o] = toHalf(c[0]);
      out[o + 1] = toHalf(c[1]);
      out[o + 2] = toHalf(c[2]);
      out[o + 3] = px[o + 3];
    }
  }
  const tiles = Object.fromEntries(Object.entries(scatterColor(d, out, R)).filter(([, v]) => v !== undefined)) as PixelLayer['tiles'];
  const st = d.history.current, f = find(st.layers, s.layer.id);
  const layer: PixelLayer = { ...s.layer, id: newId('l'), name: 'Eigen lampen', tiles, smart: undefined, visible: true };
  d.commit({ ...st, layers: insertLayer(st.layers, f?.parent?.id ?? null, f ? f.index : 0, layer), activeLayerId: layer.id, editMask: false }, 'Eigen lampen');
  progress(1);
}
