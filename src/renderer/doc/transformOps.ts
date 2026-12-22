// Vrije transformatie en verdraaien: de pixels die meegaan ophalen, een voorbeeldbeeld maken
// en het resultaat (berekend in de beeldmotor) terugzetten op de laag.
import type { DocSession } from './session';
import { TILE, find, mapLayer, updateLayer, type Layer, type MaskTileRef, type PixelLayer, type Selection, type SmartObject, type TileRef } from '../../core/document';
import { renderSmart } from './filterOps';
import { fromHalf, toHalf } from '../../core/half';
import { convertColor } from '../../core/color';
import { MaskOps } from '../gpu/maskops';
import { UNBOUNDED, gatherColor, gatherMask, regionAround, scatterColor, scatterMask, type Region } from './region';
import type { Rect } from './retouchOps';

export type Pt = [number, number];

/** Wat getransformeerd wordt: de pixels (rechte alfa, halve floats) en wat er op de laag achterblijft. */
export interface FloatSource {
  layerId: string;
  R: Region;
  px: Uint16Array;
  /** exacte begrenzing van de inhoud (documentpixels) */
  bounds: Rect;
  /** laagtegels zonder het stuk dat meegaat (leeg als de hele laag meegaat) */
  rest: Record<string, TileRef>;
  whole: boolean;
  selection: Selection | null;
  /** de getoonde lagen tijdens het transformeren */
  previewLayers: Layer[];
  /** slim object: de bron wordt getransformeerd, zonder kwaliteitsverlies bij opnieuw transformeren */
  smart?: SmartObject;
}

const isSolid = (r: MaskTileRef | undefined): r is { solid: number } => typeof r === 'object';

let HALF: Float32Array | null = null;
export function halfTable() {
  if (!HALF) {
    HALF = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) HALF[i] = fromHalf(i);
  }
  return HALF;
}

export async function beginTransform(d: DocSession, signal?: AbortSignal): Promise<FloatSource> {
  const st = d.history.current;
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') throw new Error('Kies een pixellaag om te transformeren.');
  if (st.editMask) throw new Error('Transformeren werkt op de pixels van een laag. Klik op de laagminiatuur.');
  if (!l.visible) throw new Error('De actieve laag is verborgen.');
  if (l.smart) {
    // slim object: altijd het hele object, vanaf de bewaarde bron
    const s = l.smart;
    const R = regionAround(s.transform ? UNBOUNDED : st, Object.keys(s.tiles), 0);
    if (!R) throw new Error('Dit slimme object is leeg.');
    const px = await gatherColor(d, s.tiles, R, signal);
    const previewLayers = mapLayer(st.layers, l.id, (x) => ({ ...x, visible: false }) as Layer);
    return { layerId: l.id, R, px, bounds: s.bounds, rest: {}, whole: true, selection: null, previewLayers, smart: s };
  }
  const sel = st.selection ?? null;
  let float: Record<string, TileRef> = l.tiles;
  let rest: Record<string, TileRef> = {};
  if (sel) {
    // alleen de selectie gaat mee; de rest blijft op de laag staan
    const ops = MaskOps.for(d.gpu);
    const keep: { key: string; a: TileRef; b: MaskTileRef }[] = [];
    float = {};
    rest = { ...l.tiles };
    for (const [k, b] of Object.entries(sel.tiles)) {
      const a = l.tiles[k];
      if (a === undefined) continue;
      if (isSolid(b) && b.solid >= 1) {
        float[k] = a;
        delete rest[k];
      } else keep.push({ key: k, a, b });
    }
    await d.tiles.ensure(keep.flatMap((j) => [j.a, j.b]).filter((r): r is string => typeof r === 'string'));
    ops.run(d.tiles, keep, 'keep').forEach((id, i) => (float[keep[i].key] = id));
    ops.run(d.tiles, keep, 'clear').forEach((id, i) => (rest[keep[i].key] = id));
    d.tiles.flushMips();
  }
  const keys = Object.keys(float).filter((k) => float[k] !== undefined);
  const R = regionAround(st, keys, 0);
  if (!R) throw new Error(sel ? 'In de selectie staan geen pixels van deze laag.' : 'Deze laag is leeg.');
  const px = await gatherColor(d, float, R, signal);
  // exacte begrenzing (alfa > 0)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < R.h; y++) {
    let o = y * R.w * 4 + 3;
    for (let x = 0; x < R.w; x++, o += 4)
      if (px[o] !== 0 && (px[o] & 0x7fff) !== 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  }
  if (x1 < x0) throw new Error(sel ? 'In de selectie staan geen pixels van deze laag.' : 'Deze laag is leeg.');
  const bounds = { x: R.x + x0, y: R.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const previewLayers = mapLayer(st.layers, l.id, (x) => (sel ? ({ ...(x as PixelLayer), tiles: rest } as Layer) : ({ ...x, visible: false } as Layer)));
  return { layerId: l.id, R, px, bounds, rest, whole: !sel, selection: sel, previewLayers };
}

/** Een verkleind beeld van wat getransformeerd wordt (voor het voorbeeld op het scherm). */
export async function previewBitmap(d: DocSession, src: FloatSource, maxSide = 1600): Promise<{ bitmap: ImageBitmap; scale: number }> {
  const b = src.bounds;
  const scale = Math.min(1, maxSide / Math.max(b.w, b.h));
  const w = Math.max(1, Math.round(b.w * scale)), h = Math.max(1, Math.round(b.h * scale));
  const H = halfTable();
  const out = new Uint8ClampedArray(w * h * 4);
  const R = src.R, px = src.px;
  const space = d.history.current.space;
  const step = 1 / scale;
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(b.y - R.y + y * step), sy1 = Math.max(sy0 + 1, Math.floor(b.y - R.y + (y + 1) * step));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(b.x - R.x + x * step), sx1 = Math.max(sx0 + 1, Math.floor(b.x - R.x + (x + 1) * step));
      // hoogstens 3×3 monsters per pixel: snel genoeg en zonder kartels
      const dy = Math.max(1, Math.floor((sy1 - sy0) / 3)), dx = Math.max(1, Math.floor((sx1 - sx0) / 3));
      let r = 0, g = 0, bl = 0, a = 0, n = 0;
      for (let yy = sy0; yy < sy1; yy += dy)
        for (let xx = sx0; xx < sx1; xx += dx) {
          const o = (yy * R.w + xx) * 4;
          const al = H[px[o + 3]];
          r += H[px[o]] * al;
          g += H[px[o + 1]] * al;
          bl += H[px[o + 2]] * al;
          a += al;
          n++;
        }
      const o = (y * w + x) * 4;
      if (a > 0) {
        let c: [number, number, number] = [r / a, g / a, bl / a];
        if (space !== 'srgb') c = convertColor(c, space, 'srgb');
        out[o] = c[0] * 255 + 0.5;
        out[o + 1] = c[1] * 255 + 0.5;
        out[o + 2] = c[2] * 255 + 0.5;
        out[o + 3] = (a / n) * 255 + 0.5;
      }
    }
  }
  const bitmap = await createImageBitmap(new ImageData(out, w, h));
  return { bitmap, scale };
}

export type TransformMap = { quad: Pt[] } | { mesh: Pt[] } | { pins: number[][] };

async function runEngine(d: DocSession, src: Uint16Array, R: Region, bounds: Rect, map: TransformMap, interp: string): Promise<{ rect: Region; px: Uint16Array } | null> {
  const st = d.history.current;
  const buf = src.byteOffset === 0 && src.byteLength === src.buffer.byteLength ? (src.buffer as ArrayBuffer) : (src.slice().buffer as ArrayBuffer);
  const res = await d.api.engineOp('transform', { w: R.w, h: R.h, sx: R.x, sy: R.y, bounds: [bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h], ...map, docW: st.width, docH: st.height, tile: TILE, interp }, buf);
  const head = new Int32Array(res, 0, 4);
  const [x, y, w, h] = head;
  if (!w || !h) return null;
  return { rect: { x, y, w, h }, px: new Uint16Array(res, 16, w * h * 4) };
}

/** Zet het resultaat op de laag (en verplaatst de selectie mee). */
export async function applyTransform(d: DocSession, src: FloatSource, map: TransformMap, interp: string, label: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  if (src.smart) {
    const smart: SmartObject = { ...src.smart, transform: map as SmartObject['transform'] };
    const tiles = await renderSmart(d, smart, onProgress, signal);
    d.commit(updateLayer(d.history.current, src.layerId, { smart, tiles } as Partial<PixelLayer>), label);
    return;
  }
  onProgress?.(0.1);
  const out = await runEngine(d, src.px, src.R, src.bounds, map, interp);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  onProgress?.(0.7);
  const st = d.history.current;
  const f = find(st.layers, src.layerId);
  if (!f || f.layer.kind !== 'pixel') throw new Error('De laag bestaat niet meer.');
  const tiles: Record<string, TileRef> = { ...src.rest };
  if (out) {
    const R2 = out.rect;
    const top = out.px;
    if (!src.whole) {
      // over wat op de laag achterbleef leggen
      const base = await gatherColor(d, src.rest, R2, signal);
      const H = halfTable();
      for (let i = 0; i < top.length; i += 4) {
        const sa = H[top[i + 3]];
        if (sa >= 1) continue;
        const ba = H[base[i + 3]];
        if (ba <= 0) continue;
        const oa = sa + ba * (1 - sa);
        for (let c = 0; c < 3; c++) top[i + c] = toHalf((H[top[i + c]] * sa + H[base[i + c]] * ba * (1 - sa)) / oa);
        top[i + 3] = toHalf(oa);
      }
    }
    const scattered = scatterColor(d, top, R2);
    for (const [k, v] of Object.entries(scattered)) {
      if (v === undefined) delete tiles[k];
      else tiles[k] = v;
    }
  }
  let next = updateLayer(st, src.layerId, { tiles } as Partial<PixelLayer>);
  // de selectie gaat mee
  if (src.selection) {
    const keys = Object.keys(src.selection.tiles);
    const Rs = regionAround(st, keys, 0);
    let sel: Selection | null = null;
    if (Rs) {
      const m = await gatherMask(d, src.selection.tiles, 0, Rs, signal);
      const one = toHalf(1);
      const rgba = new Uint16Array(m.length * 4);
      for (let i = 0; i < m.length; i++) {
        rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = one;
        rgba[i * 4 + 3] = m[i];
      }
      const so = await runEngine(d, rgba, Rs, src.bounds, map, 'bilinear');
      if (so) {
        const a = new Uint16Array(so.rect.w * so.rect.h);
        for (let i = 0; i < a.length; i++) a[i] = so.px[i * 4 + 3];
        const t = Object.fromEntries(Object.entries(scatterMask(d, a, so.rect)).filter(([, r]) => !(isSolid(r) && r.solid <= 0)));
        sel = Object.keys(t).length ? { tiles: t } : null;
      }
    }
    next = { ...next, selection: sel, lastSelection: src.selection };
  }
  onProgress?.(0.95);
  d.commit(next, label);
}
