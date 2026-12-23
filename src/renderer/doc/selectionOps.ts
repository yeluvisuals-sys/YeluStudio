// Selecties maken, combineren en gebruiken (vullen, wissen, kopiëren, masker).
// Alle bewerkingen maken nieuwe tegels; de oude blijven bestaan voor ongedaan maken.
import { cellsToMask, focusCells, growSimilar, rangeMask, type FocusMap, type RangeKind } from '../../core/rangeMask';
import type { BlendMode } from '../../core/blend';
import { fillArea, type FillWith } from './fillOps';
import type { DocSession } from './session';
import { MaskOps, type GradientSpec, type MaskMode } from '../gpu/maskops';
import { rasterize, type Pt, type SelectMode } from '../../core/selection';
import {
  TILE, allTileKeys, find, insertLayer, locksOf, newId, parseKey, updateLayer,
  type DocState, type Layer, type MaskTileRef, type PixelLayer, type Selection, type TileRef, assertNotSmart } from '../../core/document';
import { engine, gatherColor, gatherMask, regionAround, regionKeys, scatterMask, wholeDoc, type Region } from './region';
import { fromHalf } from '../../core/half';
import { shiftMask } from './layerOps';

export const ALPHA_MSG = 'De transparante pixels van deze laag zijn vergrendeld, dus wissen kan niet. Klik op het slotje in het lagenpaneel.';

const isSolid = (r: MaskTileRef | undefined): r is { solid: number } => typeof r === 'object';
const val = (r: MaskTileRef | undefined) => (r === undefined ? 0 : isSolid(r) ? r.solid : null);

/** Lege selectie = null. Effen tegels met 0 worden weggelaten. */
function normalize(tiles: Record<string, MaskTileRef>): Selection | null {
  const out: Record<string, MaskTileRef> = {};
  for (const [k, r] of Object.entries(tiles)) if (!(isSolid(r) && r.solid <= 0)) out[k] = r;
  return Object.keys(out).length ? { tiles: out } : null;
}

async function ensure(d: DocSession, refs: (MaskTileRef | TileRef | undefined)[]) {
  await d.tiles.ensure(refs.filter((r): r is string => typeof r === 'string'));
}

/** Combineert twee selecties tegel per tegel. */
export async function combine(d: DocSession, a: Selection | null, b: Selection | null, mode: SelectMode): Promise<Selection | null> {
  if (mode === 'replace') return b;
  const A = a?.tiles ?? {};
  const B = b?.tiles ?? {};
  const keys = new Set([...Object.keys(A), ...Object.keys(B)]);
  const out: Record<string, MaskTileRef> = {};
  const gpuJobs: { key: string; a: MaskTileRef | undefined; b: MaskTileRef | undefined }[] = [];
  const op: MaskMode = mode === 'add' ? 'max' : mode === 'subtract' ? 'subtract' : 'min';
  for (const k of keys) {
    const ra = A[k], rb = B[k];
    const va = val(ra), vb = val(rb);
    if (va !== null && vb !== null) {
      const v = mode === 'add' ? Math.max(va, vb) : mode === 'subtract' ? va * (1 - vb) : Math.min(va, vb);
      if (v > 0) out[k] = { solid: v };
      continue;
    }
    // snelle gevallen zonder rekenwerk
    if (mode === 'add' && va === 0) { out[k] = rb!; continue; }
    if (mode === 'add' && vb === 0) { out[k] = ra!; continue; }
    if (mode === 'add' && (va === 1 || vb === 1)) { out[k] = { solid: 1 }; continue; }
    if (mode === 'subtract' && (va === 0 || vb === 1)) continue;
    if (mode === 'subtract' && vb === 0) { out[k] = ra!; continue; }
    if (mode === 'intersect' && (va === 0 || vb === 0)) continue;
    if (mode === 'intersect' && va === 1) { out[k] = rb!; continue; }
    if (mode === 'intersect' && vb === 1) { out[k] = ra!; continue; }
    gpuJobs.push({ key: k, a: ra, b: rb });
  }
  if (gpuJobs.length) {
    await ensure(d, gpuJobs.flatMap((j) => [j.a, j.b]));
    const ids = MaskOps.for(d.gpu).run(d.tiles, gpuJobs.map((j) => ({ a: j.a, b: j.b })), op);
    gpuJobs.forEach((j, i) => (out[j.key] = ids[i]));
  }
  return normalize(out);
}

/** Zet dekking van vormen om naar een selectie (nieuwe maskertegels). */
export function shapeSelection(d: DocSession, polys: Pt[][], antiAlias = true): Selection | null {
  const st = d.state;
  const cov = rasterize(polys, st.width, st.height, antiAlias);
  const ops = MaskOps.for(d.gpu);
  const tiles: Record<string, MaskTileRef> = {};
  for (const c of cov) tiles[c.key] = 'full' in c ? { solid: 1 } : ops.uploadCoverage(d.tiles, c.data);
  d.tiles.flushMips();
  return normalize(tiles);
}

export function setSelection(d: DocSession, sel: Selection | null, label: string) {
  const st = d.state;
  const prev = st.selection ?? null;
  if (prev === sel) return;
  d.commit({ ...st, selection: sel, lastSelection: prev ?? st.lastSelection ?? null }, label);
}

/** Voor het opnemen van acties: wordt geroepen bij elke selectievorm (rechthoek, ellips, lasso, …). */
export const selectionHooks: { onShape: ((d: DocSession, polys: Pt[][], mode: SelectMode, label: string, antiAlias: boolean) => void) | null } = { onShape: null };

export async function selectShape(d: DocSession, polys: Pt[][], mode: SelectMode, label: string, antiAlias = true) {
  selectionHooks.onShape?.(d, polys, mode, label, antiAlias);
  const shape = shapeSelection(d, polys, antiAlias);
  const next = await combine(d, d.state.selection ?? null, shape, mode);
  setSelection(d, next, label);
}

export function selectAll(d: DocSession) {
  const tiles: Record<string, MaskTileRef> = {};
  for (const k of allTileKeys(d.state)) tiles[k] = { solid: 1 };
  setSelection(d, { tiles }, 'Alles selecteren');
}

export function deselect(d: DocSession) {
  if (d.state.selection) setSelection(d, null, 'Deselecteren');
}

export function reselect(d: DocSession) {
  const st = d.state;
  if (!st.lastSelection) return;
  d.commit({ ...st, selection: st.lastSelection, lastSelection: st.selection ?? null }, 'Opnieuw selecteren');
}

export async function invertSelection(d: DocSession) {
  const st = d.state;
  const cur = st.selection?.tiles ?? {};
  const out: Record<string, MaskTileRef> = {};
  const jobs: { key: string; a: MaskTileRef }[] = [];
  for (const k of allTileKeys(st)) {
    const r = cur[k];
    const v = val(r);
    if (v !== null) {
      if (1 - v > 0) out[k] = { solid: 1 - v };
    } else jobs.push({ key: k, a: r! });
  }
  if (jobs.length) {
    await ensure(d, jobs.map((j) => j.a));
    const ids = MaskOps.for(d.gpu).run(d.tiles, jobs.map((j) => ({ a: j.a, b: undefined })), 'invert');
    jobs.forEach((j, i) => (out[j.key] = ids[i]));
  }
  setSelection(d, normalize(out), 'Selectie omkeren');
}

/** De selectie als kader verschuiven, zonder de pixels. */
export async function moveSelection(d: DocSession, dx: number, dy: number, merge?: string) {
  const st = d.history.current;
  dx = Math.round(dx);
  dy = Math.round(dy);
  if (!st.selection || (!dx && !dy)) return;
  const tiles = await shiftMask(d, st.selection.tiles, 0, dx, dy);
  d.commit({ ...d.history.current, selection: normalize(tiles) }, 'Selectie verplaatsen', merge);
}

// ---------- snelmasker ----------

/** Snelmasker aan: de selectie wordt een rood masker om op te schilderen. Uit: het masker wordt de selectie. */
export function toggleQuickMask(d: DocSession) {
  const st = d.history.current;
  if (st.quickMask) {
    const sel = normalize(st.quickMask.tiles);
    // niets weggeschilderd = alles geselecteerd = geen selectie
    const all = sel && allTileKeys(st).every((k) => val(sel.tiles[k]) === 1);
    d.commit({ ...st, quickMask: null, selection: all ? null : sel }, 'Snelmasker naar selectie');
  } else {
    const tiles = st.selection?.tiles ?? Object.fromEntries(allTileKeys(st).map((k) => [k, { solid: 1 }]));
    d.commit({ ...st, quickMask: { tiles }, selection: null, lastSelection: st.selection ?? st.lastSelection ?? null }, 'Snelmasker');
  }
}

// ---------- selectie gebruiken ----------

/** Vult de actieve laag (of het masker) met een kleur, alleen binnen de selectie (of de gegeven vorm). */
export async function fillSelection(d: DocSession, color: [number, number, number], label: string, area?: Selection, opacity = 1) {
  const st = d.history.current;
  const sel = area ?? st.selection!;
  if (st.quickMask) {
    const tiles = await paintMask(d, st.quickMask.tiles, 0, sel, (color[0] + color[1] + color[2]) / 3, opacity);
    d.commit({ ...st, quickMask: { ...st.quickMask, tiles } }, label);
    return;
  }
  assertNotSmart(d.activeLayer, st.editMask && !!d.activeLayer?.mask);
  const l = d.activeLayer!;
  if (st.editMask && l.mask) {
    const v = (color[0] + color[1] + color[2]) / 3;
    const tiles = await paintMask(d, l.mask.tiles, l.mask.fill, sel, v, opacity);
    d.commit(updateLayer(st, l.id, { mask: { ...l.mask, tiles } }), label);
    return;
  }
  const pl = l as PixelLayer;
  const lockA = !!locksOf(st.layers, l.id).alpha;
  const solidJobs: Record<string, TileRef> = {};
  const gpu: { key: string; a: TileRef | undefined; b: MaskTileRef }[] = [];
  for (const [k, b] of Object.entries(sel.tiles)) {
    if (lockA && pl.tiles[k] === undefined) continue;
    if (!lockA && isSolid(b) && b.solid >= 1 && opacity >= 1) solidJobs[k] = { solid: [color[0], color[1], color[2], 1] };
    else gpu.push({ key: k, a: pl.tiles[k], b });
  }
  await ensure(d, gpu.flatMap((j) => [j.a, j.b]));
  const ids = MaskOps.for(d.gpu).run(d.tiles, gpu.map((j) => ({ a: j.a, b: j.b })), 'fill', [color[0], color[1], color[2], opacity], undefined, lockA);
  const tiles = { ...pl.tiles, ...solidJobs };
  gpu.forEach((j, i) => (tiles[j.key] = ids[i]));
  d.commit(updateLayer(st, l.id, { tiles }), label);
}

/** Maskerwaarde v zetten binnen de selectie. */
async function paintMask(d: DocSession, mask: Record<string, MaskTileRef>, fill: number, sel: Selection, v: number, opacity = 1) {
  const out = { ...mask };
  const gpu: { key: string; a: MaskTileRef | undefined; b: MaskTileRef }[] = [];
  for (const [k, b] of Object.entries(sel.tiles)) {
    if (isSolid(b) && b.solid >= 1 && opacity >= 1) out[k] = { solid: v };
    else gpu.push({ key: k, a: mask[k], b });
  }
  await ensure(d, gpu.flatMap((j) => [j.a, j.b]));
  const ids = MaskOps.for(d.gpu).run(d.tiles, gpu.map((j) => ({ a: j.a, aFill: [fill, 0, 0, 1], b: j.b })), 'paint', [v, 0, 0, opacity]);
  gpu.forEach((j, i) => (out[j.key] = ids[i]));
  return out;
}

/** Wist de pixels binnen de selectie (masker: maakt het binnen de selectie wit). */
export async function clearSelection(d: DocSession, area?: Selection, label = 'Selectie wissen') {
  const st = d.state;
  const sel = area ?? st.selection!;
  if (st.quickMask) {
    d.commit({ ...st, quickMask: { ...st.quickMask, tiles: await paintMask(d, st.quickMask.tiles, 0, sel, 1) } }, 'Snelmasker wissen in selectie');
    return;
  }
  assertNotSmart(d.activeLayer, st.editMask && !!d.activeLayer?.mask);
  const l = d.activeLayer!;
  if (!(st.editMask && l.mask) && locksOf(st.layers, l.id).alpha) throw new Error(ALPHA_MSG);
  if (st.editMask && l.mask) {
    const tiles = await paintMask(d, l.mask.tiles, l.mask.fill, sel, 1);
    d.commit(updateLayer(st, l.id, { mask: { ...l.mask, tiles } }), 'Masker wissen in selectie');
    return;
  }
  if (l.kind !== 'pixel') return;
  const tiles = { ...l.tiles };
  const gpu: { key: string; a: TileRef; b: MaskTileRef }[] = [];
  for (const [k, b] of Object.entries(sel.tiles)) {
    const a = l.tiles[k];
    if (a === undefined) continue;
    if (isSolid(b) && b.solid >= 1) delete tiles[k];
    else gpu.push({ key: k, a, b });
  }
  await ensure(d, gpu.flatMap((j) => [j.a, j.b]));
  const ids = MaskOps.for(d.gpu).run(d.tiles, gpu, 'clear');
  gpu.forEach((j, i) => (tiles[j.key] = ids[i]));
  d.commit(updateLayer(st, l.id, { tiles }), label);
}

/** Kopieert (of knipt) het geselecteerde deel van de actieve laag naar een nieuwe laag erboven. */
export async function selectionToLayer(d: DocSession, cut: boolean, name?: string) {
  const st = d.state;
  const sel = st.selection!;
  const f = find(st.layers, st.activeLayerId);
  if (!f || f.layer.kind !== 'pixel') return false;
  const l = f.layer;
  const newTiles: Record<string, TileRef> = {};
  const keep: { key: string; a: TileRef; b: MaskTileRef }[] = [];
  for (const [k, b] of Object.entries(sel.tiles)) {
    const a = l.tiles[k];
    if (a === undefined) continue;
    if (isSolid(b) && b.solid >= 1) newTiles[k] = a;
    else keep.push({ key: k, a, b });
  }
  await ensure(d, keep.flatMap((j) => [j.a, j.b]));
  const ops = MaskOps.for(d.gpu);
  ops.run(d.tiles, keep, 'keep').forEach((id, i) => (newTiles[keep[i].key] = id));
  let layers = st.layers;
  if (cut) {
    const rest = { ...l.tiles };
    const clr: { key: string; a: TileRef; b: MaskTileRef }[] = [];
    for (const [k, b] of Object.entries(sel.tiles)) {
      const a = l.tiles[k];
      if (a === undefined) continue;
      if (isSolid(b) && b.solid >= 1) delete rest[k];
      else clr.push({ key: k, a, b });
    }
    ops.run(d.tiles, clr, 'clear').forEach((id, i) => (rest[clr[i].key] = id));
    layers = updateLayer(st, l.id, { tiles: rest }).layers;
  }
  const nl: Layer = { kind: 'pixel', id: newId('l'), name: name ? name : cut ? `${l.name} (geknipt)` : `${l.name} (kopie)`, visible: true, opacity: 1, blend: 'normal', clipped: false, mask: null, tiles: newTiles };
  const next: DocState = { ...st, layers: insertLayer(layers, f.parent?.id ?? null, f.index, nl), activeLayerId: nl.id, editMask: false };
  d.commit(next, cut ? 'Knippen naar nieuwe laag' : 'Kopiëren naar nieuwe laag');
  return true;
}

/** Laagmasker uit de selectie (Alt: de selectie verbergen in plaats van tonen). */
export async function maskFromSelection(d: DocSession, hide: boolean) {
  const st = d.state;
  const l = d.activeLayer;
  const sel = st.selection;
  if (!l || l.mask || !sel) return;
  let tiles: Record<string, MaskTileRef> = { ...sel.tiles };
  let fill = 0;
  if (hide) {
    fill = 1;
    const out: Record<string, MaskTileRef> = {};
    const jobs: { key: string; a: MaskTileRef }[] = [];
    for (const [k, r] of Object.entries(tiles)) {
      if (isSolid(r)) out[k] = { solid: 1 - r.solid };
      else jobs.push({ key: k, a: r });
    }
    await ensure(d, jobs.map((j) => j.a));
    MaskOps.for(d.gpu).run(d.tiles, jobs.map((j) => ({ a: j.a, b: undefined })), 'invert').forEach((id, i) => (out[jobs[i].key] = id));
    tiles = out;
  }
  const next = updateLayer(st, l.id, { mask: { tiles, fill, enabled: true } });
  d.commit({ ...next, editMask: true, selection: null, lastSelection: sel }, hide ? 'Masker uit selectie (verbergen)' : 'Masker uit selectie');
}

// ---------- selectie wijzigen via de beeldmotor ----------

export type ModifyKind = 'feather' | 'expand' | 'contract' | 'border' | 'smooth';

export const MODIFY: Record<ModifyKind, { nl: string; en: string; op: 'mask_blur' | 'mask_grow' | 'mask_shrink' | 'mask_border' | 'mask_smooth'; unit: string; max: number; def: number; pad: (r: number) => number }> = {
  feather: { nl: 'Doezelen', en: 'Feather', op: 'mask_blur', unit: 'Straal', max: 1000, def: 10, pad: (r) => 3 * r + 2 },
  expand: { nl: 'Uitbreiden', en: 'Expand', op: 'mask_grow', unit: 'Uitbreiden met', max: 500, def: 10, pad: (r) => r + 2 },
  contract: { nl: 'Inkrimpen', en: 'Contract', op: 'mask_shrink', unit: 'Inkrimpen met', max: 500, def: 10, pad: () => 2 },
  border: { nl: 'Rand', en: 'Border', op: 'mask_border', unit: 'Breedte', max: 200, def: 10, pad: (r) => r + 2 },
  smooth: { nl: 'Vloeiend maken', en: 'Smooth', op: 'mask_smooth', unit: 'Straal', max: 500, def: 5, pad: (r) => 2 * r + 2 },
};

function abort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
}

/** Zet tegels uit een gebied terug in een selectie. Tegels buiten het gebied blijven gelijk. */
function mergeRegion(base: Record<string, MaskTileRef>, R: Region, tiles: Record<string, MaskTileRef>): Selection | null {
  const out: Record<string, MaskTileRef> = {};
  const inR = new Set(regionKeys(R));
  for (const [k, r] of Object.entries(base)) if (!inR.has(k)) out[k] = r;
  Object.assign(out, tiles);
  return normalize(out);
}

/** Past een selectiewijziging toe op `base` en geeft de nieuwe selectie terug (nog niet vastgelegd). */
export async function modifiedSelection(d: DocSession, base: Selection, kind: ModifyKind, radius: number, signal?: AbortSignal): Promise<Selection | null> {
  const m = MODIFY[kind];
  if (radius <= 0) return base;
  const R = regionAround(d.history.current, Object.keys(base.tiles), m.pad(radius));
  if (!R) return base;
  const mask = await gatherMask(d, base.tiles, 0, R, signal);
  abort(signal);
  const res = await engine(d, m.op, { w: R.w, h: R.h, radius }, mask, signal);
  return mergeRegion(base.tiles, R, scatterMask(d, res, R));
}

export interface RefineParams {
  /** straal van de randzone in pixels */
  radius: number;
  /** vloeiend 0..100 */
  smooth: number;
  /** doezelen in pixels */
  feather: number;
  /** contrast 0..100 */
  contrast: number;
  /** rand verschuiven -100..100 */
  shift: number;
}

export const REFINE_DEFAULTS: RefineParams = { radius: 8, smooth: 0, feather: 0, contrast: 0, shift: 0 };

/** Bronbeeld voor rand verfijnen; één keer ophalen, daarna snel opnieuw rekenen bij elke instelling. */
export interface RefineSource {
  base: Selection;
  R: Region;
  payload: Uint16Array;
}

const MAX_REFINE_RADIUS = 250;

export async function refineSource(d: DocSession, base: Selection, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<RefineSource | null> {
  const R = regionAround(d.history.current, Object.keys(base.tiles), 3 * MAX_REFINE_RADIUS + 16);
  if (!R) return null;
  const mask = await gatherMask(d, base.tiles, 0, R, signal);
  const rgba = new Uint16Array(await d.compositePixels(onProgress, signal, R));
  const payload = new Uint16Array(mask.length + rgba.length);
  payload.set(mask, 0);
  payload.set(rgba, mask.length);
  return { base, R, payload };
}

export async function refinedSelection(d: DocSession, src: RefineSource, p: RefineParams, signal?: AbortSignal): Promise<Selection | null> {
  const { R } = src;
  const radius = Math.max(1, Math.min(MAX_REFINE_RADIUS, Math.round(p.radius)));
  let res = await engine(d, 'mask_refine', { w: R.w, h: R.h, radius, eps: 1e-4, contrast: p.contrast / 100, shift: p.shift / 200 }, src.payload, signal);
  if (p.smooth > 0) res = await engine(d, 'mask_smooth', { w: R.w, h: R.h, radius: p.smooth / 10 }, res, signal);
  if (p.feather > 0) res = await engine(d, 'mask_blur', { w: R.w, h: R.h, radius: p.feather }, res, signal);
  abort(signal);
  return mergeRegion(src.base.tiles, R, scatterMask(d, res, R));
}

// ---------- toverstaf en kleurbereik ----------

const sourceCache = new WeakMap<DocSession, { key: unknown; data: Uint16Array }>();

/**
 * Pixels om te bemonsteren: de actieve laag of alle zichtbare lagen samen.
 * Blijft bewaard zolang de laag (of het document) niet verandert.
 */
export async function samplePixels(d: DocSession, allLayers: boolean, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<Uint16Array> {
  const st = d.history.current;
  const l = d.activeLayer;
  const useLayer = !allLayers && l?.kind === 'pixel';
  const key = useLayer ? (l as PixelLayer).tiles : st.layers;
  const hit = sourceCache.get(d);
  if (hit && hit.key === key) return hit.data;
  const R = wholeDoc(st);
  const data = useLayer ? await gatherColor(d, (l as PixelLayer).tiles, R, signal) : new Uint16Array(await d.compositePixels(onProgress, signal, R));
  sourceCache.set(d, { key, data });
  return data;
}

export interface WandSettings {
  tolerance: number; // 0..255
  contiguous: boolean;
  antiAlias: boolean;
  allLayers: boolean;
}

/** Het gebied dat de toverstaf vanaf (x, y) zou kiezen; undefined als het punt buiten het beeld ligt. */
export async function wandArea(d: DocSession, x: number, y: number, s: WandSettings, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<Selection | null | undefined> {
  const st = d.history.current;
  const px = Math.floor(x), py = Math.floor(y);
  if (px < 0 || py < 0 || px >= st.width || py >= st.height) return undefined;
  const src = await samplePixels(d, s.allLayers, onProgress, signal);
  const R = wholeDoc(st);
  const res = await engine(d, 'wand', { w: R.w, h: R.h, x: px, y: py, tolerance: s.tolerance / 255, contiguous: s.contiguous, antiAlias: s.antiAlias }, src, signal);
  abort(signal);
  return normalize(scatterMask(d, res, R));
}

export async function magicWand(d: DocSession, x: number, y: number, s: WandSettings, mode: SelectMode, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const shape = await wandArea(d, x, y, s, onProgress, signal);
  if (shape === undefined) return;
  const next = await combine(d, d.history.current.selection ?? null, shape, mode);
  setSelection(d, next, 'Toverstaf');
}

/** Emmer: vult aaneengesloten pixels met een gelijkaardige kleur (binnen een eventuele selectie). */
export async function bucketFill(d: DocSession, x: number, y: number, s: WandSettings, src: FillWith, opacity: number, mode: BlendMode, onProgress?: (f: number) => void, signal?: AbortSignal) {
  if (!d.history.current.quickMask) assertNotSmart(d.activeLayer, d.history.current.editMask && !!d.activeLayer?.mask);
  let area = await wandArea(d, x, y, s, onProgress, signal);
  if (!area) return;
  const sel = d.history.current.selection;
  if (sel) area = await combine(d, sel, area, 'intersect');
  if (!area) return;
  await fillArea(d, src, { area, opacity, mode, label: 'Emmer' });
}

/** Tovergum: wist aaneengesloten pixels met een gelijkaardige kleur (binnen een eventuele selectie). */
export async function magicErase(d: DocSession, x: number, y: number, s: WandSettings, onProgress?: (f: number) => void, signal?: AbortSignal) {
  assertNotSmart(d.activeLayer, d.history.current.editMask && !!d.activeLayer?.mask);
  if (d.activeLayer?.kind !== 'pixel') return;
  let area = await wandArea(d, x, y, s, onProgress, signal);
  if (!area) return;
  const sel = d.history.current.selection;
  if (sel) area = await combine(d, sel, area, 'intersect');
  if (!area) return;
  await clearSelection(d, area, 'Tovergum');
}

// ---------- verloop ----------

/** Tekent een verloop op de actieve laag of het masker, binnen de selectie als die er is. */
export async function applyGradient(d: DocSession, g: GradientSpec) {
  if (!d.history.current.quickMask) assertNotSmart(d.activeLayer, d.history.current.editMask && !!d.activeLayer?.mask);
  const st = d.history.current;
  const l = d.activeLayer!;
  const sel = st.selection;
  const keys = sel ? Object.keys(sel.tiles) : allTileKeys(st);
  const b = (k: string): MaskTileRef => (sel ? sel.tiles[k] : { solid: 1 });
  const origin = (k: string): [number, number] => {
    const [tx, ty] = parseKey(k);
    return [tx * TILE, ty * TILE];
  };
  const ops = MaskOps.for(d.gpu);
  if (st.quickMask) {
    const q = st.quickMask;
    const jobs = keys.map((k) => ({ key: k, a: q.tiles[k], aFill: [0, 0, 0, 1], b: b(k), origin: origin(k) }));
    await ensure(d, jobs.flatMap((j) => [j.a, j.b]));
    const ids = ops.run(d.tiles, jobs, 'gradientMask', undefined, g);
    const tiles = { ...q.tiles };
    jobs.forEach((j, i) => (tiles[j.key] = ids[i]));
    d.commit({ ...st, quickMask: { ...q, tiles } }, 'Verloop op snelmasker');
    return;
  }
  if (st.editMask && l.mask) {
    const m = l.mask;
    const jobs = keys.map((k) => ({ key: k, a: m.tiles[k], aFill: [m.fill, 0, 0, 1], b: b(k), origin: origin(k) }));
    await ensure(d, jobs.flatMap((j) => [j.a, j.b]));
    const ids = ops.run(d.tiles, jobs, 'gradientMask', undefined, g);
    const tiles = { ...m.tiles };
    jobs.forEach((j, i) => (tiles[j.key] = ids[i]));
    d.commit(updateLayer(st, l.id, { mask: { ...m, tiles } }), 'Verloop op masker');
    return;
  }
  const pl = l as PixelLayer;
  const lockA = !!locksOf(st.layers, l.id).alpha;
  const jobs = keys.filter((k) => !lockA || pl.tiles[k] !== undefined).map((k) => ({ key: k, a: pl.tiles[k], b: b(k), origin: origin(k) }));
  await ensure(d, jobs.flatMap((j) => [j.a, j.b]));
  const ids = ops.run(d.tiles, jobs, 'gradient', undefined, g, lockA);
  const tiles = { ...pl.tiles };
  jobs.forEach((j, i) => (tiles[j.key] = ids[i]));
  d.commit(updateLayer(st, l.id, { tiles }), 'Verloop');
}

/** Kleur van één pixel uit de bemonsterde pixels (werkruimte, 0..1). */
export function pixelAt(d: DocSession, src: Uint16Array, x: number, y: number): [number, number, number] {
  const W = d.history.current.width;
  const o = (Math.floor(y) * W + Math.floor(x)) * 4;
  return [fromHalf(src[o]), fromHalf(src[o + 1]), fromHalf(src[o + 2])];
}

/** Selectie van alle pixels die lijken op de gekozen kleuren (fuzz 0..200, zoals gebruikelijk). */
export async function colorRangeSelection(d: DocSession, src: Uint16Array, colors: [number, number, number][], fuzz: number, signal?: AbortSignal): Promise<Selection | null> {
  if (!colors.length) return null;
  const R = wholeDoc(d.history.current);
  const res = await engine(d, 'color_range', { colors, fuzz: Math.max(1, fuzz) / 400 }, src, signal);
  abort(signal);
  return normalize(scatterMask(d, res, R));
}

/** Selectie van een kleurgroep, een toonbereik of huidtinten. */
export async function rangeSelection(d: DocSession, src: Uint16Array, kind: RangeKind, soft: number, edge: number | undefined, signal?: AbortSignal): Promise<Selection | null> {
  const m = await rangeMask(src, kind, soft, edge, () => !!signal?.aborted);
  abort(signal);
  return m && normalize(scatterMask(d, m, wholeDoc(d.history.current)));
}

/** De selectie groter maken met gelijke kleuren, aansluitend of in de hele foto (Grow / Similar). */
export async function growSelection(d: DocSession, everywhere: boolean, tolerance: number, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const st = d.history.current, R = wholeDoc(st);
  const src = await samplePixels(d, true, (f) => onProgress?.(f * 0.5), signal);
  const sel = await gatherMask(d, st.selection!.tiles, 0, R, signal);
  abort(signal);
  setSelection(d, normalize(scatterMask(d, growSimilar(src, sel, R.w, R.h, tolerance, everywhere), R)), everywhere ? 'Gelijke kleuren selecteren' : 'Selectie laten groeien');
}

/** Selectie van wat scherp is; de rand wordt op de randen in de foto gelegd. */
export async function focusSelection(d: DocSession, src: Uint16Array, m: FocusMap, limit: number, fill: boolean, signal?: AbortSignal): Promise<Selection | null> {
  const R = wholeDoc(d.history.current);
  const mask = cellsToMask(m, focusCells(m, limit, fill), R.w, R.h);
  const payload = new Uint16Array(mask.length * 5);
  payload.set(mask);
  payload.set(src, mask.length);
  const res = await engine(d, 'mask_refine', { w: R.w, h: R.h, radius: Math.min(MAX_REFINE_RADIUS, m.cell * 4), eps: 1e-4, contrast: 0.35, shift: 0 }, payload, signal);
  abort(signal);
  return normalize(scatterMask(d, res, R));
}
