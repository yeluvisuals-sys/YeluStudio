// Vrije transformatie en verdraaien: de pixels die meegaan ophalen, een voorbeeldbeeld maken
// en het resultaat (berekend in de beeldmotor) terugzetten op de laag.
import type { DocSession } from './session';
import { TILE, find, mapLayer, updateLayer, type Layer, type Mask, type MaskTileRef, type PixelLayer, type Selection, type SmartObject, type TileRef } from '../../core/document';
import { renderSmart } from './filterOps';
import { fromHalf, toHalf } from '../../core/half';
import { convertColor } from '../../core/color';
import { MaskOps } from '../gpu/maskops';
import { UNBOUNDED, gatherColor, gatherMask, regionAround, scatterColor, scatterMask, type Region } from './region';
import { cover, type Rect } from './retouchOps';
import { union } from '../../core/snap';
import { assertMovable, editLayers, inverseTable, mapBoard, mapFilterMasks, mapSmart, mapVector, moveLayers } from './layerOps';
import { opaqueBounds } from './clipOps';
import type { WarpPlane } from '../../core/warps';
import { corners, quadToQuad, translation, type Pt } from '../../core/homography';

export type { Pt };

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
  /** meerdere lagen of een groep samen: deze lagen krijgen allemaal dezelfde transformatie */
  many?: string[];
  /** alleen de selectie zelf, niet de pixels */
  selectionOnly?: boolean;
  /** alleen het losgekoppelde laagmasker */
  maskOnly?: boolean;
}

/** Een dekking (1 kanaal) als wit beeld met die dekking als alfa: zo gaat ze door de beeldmotor. */
function asAlpha(m: Uint16Array): Uint16Array {
  const one = toHalf(1);
  const rgba = new Uint16Array(m.length * 4);
  for (let i = 0; i < m.length; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = one;
    rgba[i * 4 + 3] = m[i];
  }
  return rgba;
}

/** Transformeert een masker of selectie; `map` is de kaart van `bounds`, of een functie die elk punt verplaatst. */
async function warpMask(d: DocSession, tiles: Record<string, MaskTileRef>, fill: number, bounds: Rect | null, map: TransformMap | ((p: Pt) => Pt), signal?: AbortSignal): Promise<Record<string, MaskTileRef>> {
  const R = regionAround(d.history.current, Object.keys(tiles), 0);
  if (!R) return {};
  const m = await gatherMask(d, tiles, fill, R, signal);
  const inv = fill >= 0.5 ? inverseTable() : null;
  if (inv) for (let i = 0; i < m.length; i++) m[i] = inv[m[i]];
  const o = await runEngine(d, asAlpha(m), R, bounds ?? R, typeof map === 'function' ? { quad: corners(R).map(map) } : map, 'bilinear');
  if (!o) return {};
  const a = new Uint16Array(o.rect.w * o.rect.h);
  for (let i = 0; i < a.length; i++) a[i] = inv ? inv[o.px[i * 4 + 3]] : o.px[i * 4 + 3];
  return Object.fromEntries(Object.entries(scatterMask(d, a, o.rect)).filter(([, r]) => !(isSolid(r) && r.solid === fill)));
}

/** Meerdere lagen samen (of een groep): het kader ligt rond alles samen. */
async function beginMany(d: DocSession, ids: string[], signal?: AbortSignal): Promise<FloatSource> {
  const st = d.history.current;
  assertMovable(d, ids);
  // tekengebieden: hun kader telt, ook als ze leeg zijn; alleen dat stuk van een (groot) canvas wordt gelezen
  const frames = ids.map((id) => find(st.layers, id)?.layer).map((l) => (l?.kind === 'group' ? l.artboard : undefined));
  const all = frames.every((f) => f) ? union(frames as Rect[]) : null;
  const x0 = Math.max(0, all?.x ?? 0), y0 = Math.max(0, all?.y ?? 0);
  const seen = all && { x: x0, y: y0, w: Math.min(st.width, all.x + all.w) - x0, h: Math.min(st.height, all.y + all.h) - y0 };
  const area = seen && seen.w > 0 && seen.h > 0 ? seen : null;
  const R = (area && cover(st, area)) ?? { x: 0, y: 0, w: st.width, h: st.height };
  const px = new Uint16Array(await d.layersPixels(ids, undefined, signal, R));
  const bounds = area ?? opaqueBounds(px, R);
  if (!bounds) throw new Error('Deze lagen zijn leeg of verborgen.');
  let previewLayers = st.layers;
  for (const id of ids) previewLayers = mapLayer(previewLayers, id, (x) => ({ ...x, visible: false }) as Layer);
  return { layerId: ids[0], R, px, bounds, rest: {}, whole: true, selection: null, previewLayers, many: ids };
}

async function applyMany(d: DocSession, src: FloatSource, map: TransformMap, interp: string, label: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  if (!('quad' in map)) throw new Error('Verdraaien werkt op één laag tegelijk.');
  const from = corners(src.bounds);
  const t = translation(from, map.quad);
  if (t) return moveLayers(d, new Map(src.many!.map((id) => [id, t])), label, onProgress, signal);
  const f = quadToQuad(from, map.quad);
  if (!f) throw new Error('Dit kader is platgedrukt; zo blijft er niets over.');
  await editLayers(d, src.many!, label, async (l) => {
    const mask: Mask | null = l.mask && l.maskLoose ? l.mask : l.mask && { ...l.mask, outside: undefined, tiles: await warpMask(d, l.mask.tiles, l.mask.fill, null, f, signal) };
    const vec = { ...mapVector(l, f), ...mapBoard(l, f) };
    if (l.kind !== 'pixel') return { ...l, mask, ...vec };
    if (l.smart) {
      const smart = await mapFilterMasks(mapSmart(l.smart, f), (m) => warpMask(d, m.tiles, m.fill, null, f, signal));
      return { ...l, mask, ...vec, smart, tiles: await renderSmart(d, smart, undefined, signal) };
    }
    const R = regionAround(d.history.current, Object.keys(l.tiles), 0);
    if (!R) return { ...l, mask, ...vec };
    const o = await runEngine(d, await gatherColor(d, l.tiles, R, signal), R, R, { quad: corners(R).map(f) }, interp);
    const tiles = o ? (Object.fromEntries(Object.entries(scatterColor(d, o.px, o.rect)).filter(([, v]) => v)) as Record<string, TileRef>) : {};
    return { ...l, mask, ...vec, tiles, outside: undefined };
  }, onProgress);
}

/** De selectie zelf transformeren (Transform Selection). */
export async function beginSelectionTransform(d: DocSession, signal?: AbortSignal): Promise<FloatSource> {
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) throw new Error('Maak eerst een selectie.');
  const R = regionAround(st, Object.keys(sel.tiles), 0)!;
  const px = asAlpha(await gatherMask(d, sel.tiles, 0, R, signal));
  const bounds = opaqueBounds(px, R);
  if (!bounds) throw new Error('De selectie is leeg.');
  return { layerId: '', R, px, bounds, rest: {}, whole: true, selection: sel, previewLayers: st.layers, selectionOnly: true };
}

/** Het vectormasker gaat mee met een verschuiving, draaiing, schaal of perspectief; bij verdraaien blijft het staan. */
function moveVector(l: Layer, src: FloatSource, map: TransformMap) {
  if (!('quad' in map)) return {};
  const prev = src.smart?.transform as TransformMap | null | undefined;
  const from = prev ? ('quad' in prev ? prev.quad : null) : corners(src.bounds);
  const f = from && quadToQuad(from, map.quad);
  return f ? mapVector(l, f) : {};
}

/** Het masker van een laag die in haar geheel getransformeerd is, gaat mee. */
async function moveMask(d: DocSession, m: Mask | null, src: FloatSource, map: TransformMap, signal?: AbortSignal): Promise<Mask | null> {
  if (!m || !Object.keys(m.tiles).length) return m;
  const prev = src.smart?.transform;
  if (!prev) return { ...m, outside: undefined, tiles: await warpMask(d, m.tiles, m.fill, src.bounds, map, signal) };
  // slim object dat al getransformeerd was: alleen het verschil telt voor het masker
  if ('planes' in map) {
    // vervormen in perspectief op een vlak kader: de vlakken zoals ze in de foto getekend zijn
    const f = 'quad' in prev ? quadToQuad(corners(src.bounds), prev.quad as Pt[]) : null;
    return f ? { ...m, outside: undefined, tiles: await warpMask(d, m.tiles, m.fill, null, { planes: map.planes.map((x) => ({ p: x.p.map(f), q: x.q })) }, signal) } : m;
  }
  const pts = (x: TransformMap) => ('quad' in x ? x.quad : 'mesh' in x ? x.mesh : null);
  const a = pts(prev as TransformMap), b = pts(map);
  if (!a || !b || a.length !== b.length) return m;
  const t = translation(a, b);
  const f = t ? (p: Pt): Pt => [p[0] + t[0], p[1] + t[1]] : a.length === 4 ? quadToQuad(a, b) : null;
  return f ? { ...m, outside: undefined, tiles: await warpMask(d, m.tiles, m.fill, null, f, signal) } : m;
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

/** Alleen het losgekoppelde masker verplaatsen of transformeren. */
async function beginMask(d: DocSession, l: Layer, signal?: AbortSignal): Promise<FloatSource> {
  const st = d.history.current, m = l.mask!;
  assertMovable(d, [l.id]);
  const R = regionAround(st, Object.keys(m.tiles), 0);
  if (!R) throw new Error('Dit masker is nog leeg.');
  const plane = await gatherMask(d, m.tiles, m.fill, R, signal);
  if (m.fill >= 0.5) { const inv = inverseTable(); for (let i = 0; i < plane.length; i++) plane[i] = inv[plane[i]]; }
  const px = asAlpha(plane), bounds = opaqueBounds(px, R);
  if (!bounds) throw new Error('Dit masker is nog leeg.');
  return { layerId: l.id, R, px, bounds, rest: {}, whole: true, selection: null, previewLayers: st.layers, maskOnly: true };
}

export async function beginTransform(d: DocSession, signal?: AbortSignal): Promise<FloatSource> {
  const st = d.history.current;
  const l = d.activeLayer;
  if (l?.mask && st.editMask && (l.maskLoose || l.kind === 'adjust')) return beginMask(d, l, signal);
  const ids = d.movingLayerIds();
  if (ids.length > 1 || l?.kind === 'group') return beginMany(d, ids, signal);
  if (!l || l.kind !== 'pixel') throw new Error('Kies een pixellaag om te transformeren.');
  if (!l.visible) throw new Error('De actieve laag is verborgen.');
  assertMovable(d, [l.id]);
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

export type TransformMap = { quad: Pt[] } | { mesh: Pt[] } | { pins: number[][] } | { planes: WarpPlane[] };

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
  if (src.many) return applyMany(d, src, map, interp, label, onProgress, signal);
  if (src.selectionOnly) {
    const tiles = await warpMask(d, src.selection!.tiles, 0, src.bounds, map, signal);
    d.commit({ ...d.history.current, selection: Object.keys(tiles).length ? { tiles } : null, lastSelection: src.selection }, label);
    return;
  }
  const cur = find(d.history.current.layers, src.layerId)?.layer;
  if (!cur) throw new Error('De laag bestaat niet meer.');
  if (src.maskOnly) {
    const m = cur.mask!;
    d.commit(updateLayer(d.history.current, cur.id, { mask: { ...m, outside: undefined, tiles: await warpMask(d, m.tiles, m.fill, src.bounds, map, signal) } }), 'Masker verplaatsen', undefined, 'move');
    return;
  }
  if (src.whole && !src.smart && 'quad' in map) {
    // gewoon verschuiven: exact dezelfde pixels
    const t = translation(corners(src.bounds), map.quad);
    if (t && t.every((v) => Math.abs(v - Math.round(v)) < 1e-6)) return moveLayers(d, new Map([[src.layerId, t]]), label, onProgress, signal);
  }
  const mask = src.whole && !cur.maskLoose ? await moveMask(d, cur.mask, src, map, signal) : cur.mask;
  const vec = src.whole ? moveVector(cur, src, map) : {};
  if (src.smart) {
    const smart = await mapFilterMasks({ ...src.smart, transform: map as SmartObject['transform'] }, async (m) => (await moveMask(d, m, src, map, signal))!.tiles);
    const tiles = await renderSmart(d, smart, onProgress, signal);
    d.commit(updateLayer(d.history.current, src.layerId, { smart, tiles, mask, ...vec } as Partial<PixelLayer>), label, undefined, 'move');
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
  let next = updateLayer(st, src.layerId, { tiles, mask, ...(src.whole ? { outside: undefined } : {}), ...vec } as Partial<PixelLayer>);
  // de selectie gaat mee
  if (src.selection) {
    const t = await warpMask(d, src.selection.tiles, 0, src.bounds, map, signal);
    const sel: Selection | null = Object.keys(t).length ? { tiles: t } : null;
    next = { ...next, selection: sel, lastSelection: src.selection };
  }
  onProgress?.(0.95);
  d.commit(next, label, undefined, 'move');
}
