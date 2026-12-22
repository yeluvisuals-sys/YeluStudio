// Lagen verplaatsen, uitlijnen en verdelen, en de begrenzing van wat erop staat.
import type { DocSession } from './session';
import { TILE, find, flatList, locksOf, mapLayer, parseKey, type Layer, type MaskTileRef, type SmartObject, type TileRef } from '../../core/document';
import { mapSubPath } from '../../core/crop';
import { gatherColor, gatherMask, regionAround, scatterColor, scatterMask, type Region } from './region';
import { renderSmart } from './filterOps';
import { opaqueBounds } from './clipOps';
import { selectionBounds } from './retouchOps';
import { alignDeltas, distributeDeltas, union, type AlignKind, type Box, type DistributeKind } from '../../core/snap';
import { fromHalf, toHalf } from '../../core/half';

type Size = { width: number; height: number };

/** Verschuift een vlak (ch kanalen) over hele pixels; geeft het tegelgebied dat de verschoven inhoud raakt. */
function shiftPlane(st: Size, src: Uint16Array, R: Region, dx: number, dy: number, ch: number): { px: Uint16Array; T: Region } | null {
  const x0 = Math.max(0, R.x + dx), y0 = Math.max(0, R.y + dy);
  const x1 = Math.min(st.width, R.x + R.w + dx), y1 = Math.min(st.height, R.y + R.h + dy);
  if (x1 <= x0 || y1 <= y0) return null;
  const tx = Math.floor(x0 / TILE) * TILE, ty = Math.floor(y0 / TILE) * TILE;
  const T = { x: tx, y: ty, w: Math.min(st.width, Math.ceil(x1 / TILE) * TILE) - tx, h: Math.min(st.height, Math.ceil(y1 / TILE) * TILE) - ty };
  const px = new Uint16Array(T.w * T.h * ch);
  for (let y = y0; y < y1; y++) {
    const s = ((y - dy - R.y) * R.w + (x0 - dx - R.x)) * ch;
    px.set(src.subarray(s, s + (x1 - x0) * ch), ((y - T.y) * T.w + (x0 - T.x)) * ch);
  }
  return { px, T };
}

export async function shiftColor(d: DocSession, tiles: Record<string, TileRef>, dx: number, dy: number, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  const st = d.history.current;
  const R = regionAround(st, Object.keys(tiles), 0);
  if (!R) return {};
  const o = shiftPlane(st, await gatherColor(d, tiles, R, signal), R, dx, dy, 4);
  return o ? (Object.fromEntries(Object.entries(scatterColor(d, o.px, o.T)).filter(([, t]) => t)) as Record<string, TileRef>) : {};
}

let INV: Uint16Array | null = null;
/** 1 − waarde, voor alle half floats */
export function inverseTable() {
  if (!INV) {
    INV = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) INV[i] = toHalf(1 - fromHalf(i));
  }
  return INV;
}

/** Een masker of selectie verschuiven; wat vrijkomt krijgt de waarde buiten de tegels (`fill`: 0 of 1). */
export async function shiftMask(d: DocSession, tiles: Record<string, MaskTileRef>, fill: number, dx: number, dy: number, signal?: AbortSignal): Promise<Record<string, MaskTileRef>> {
  const st = d.history.current;
  const R = regionAround(st, Object.keys(tiles), 0);
  if (!R) return {};
  const src = await gatherMask(d, tiles, fill, R, signal);
  const inv = fill >= 0.5 ? inverseTable() : null;
  if (inv) for (let i = 0; i < src.length; i++) src[i] = inv[src[i]];
  const o = shiftPlane(st, src, R, dx, dy, 1);
  if (!o) return {};
  if (inv) for (let i = 0; i < o.px.length; i++) o.px[i] = inv[o.px[i]];
  return scatterMask(d, o.px, o.T);
}

/** Alle punten van de transformatie van een slim object door `f`. */
export function mapSmart(s: SmartObject, f: (p: [number, number]) => [number, number]): SmartObject {
  const b = s.bounds, t = s.transform ?? { quad: [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]] as [number, number][] };
  return { ...s, transform: 'quad' in t ? { quad: t.quad.map(f) } : 'mesh' in t ? { mesh: t.mesh.map(f) } : { pins: t.pins.map((p) => [p[0], p[1], ...f([p[2], p[3]]), ...p.slice(4)]) } };
}

/** Het vectormasker (als dat er is) door `f`, als deel van een nieuwe laag. */
export function mapVector(l: Layer, f: (p: [number, number]) => [number, number]): { vectorMask?: Layer['vectorMask'] } {
  return l.vectorMask ? { vectorMask: { ...l.vectorMask, subpaths: l.vectorMask.subpaths.map((s) => mapSubPath(s, f)) } } : {};
}

export function assertMovable(d: DocSession, ids: string[]) {
  for (const id of ids) {
    const f = find(d.state.layers, id);
    if (!f) continue;
    for (const l of f.layer.kind === 'group' ? [f.layer, ...flatList(f.layer.children)] : [f.layer]) {
      const k = locksOf(d.state.layers, l.id);
      if (k.position || k.all) throw new Error(`"${l.name}" staat vergrendeld op zijn plaats. Klik op het slotje in het lagenpaneel om te verplaatsen.`);
    }
  }
}

/** Past `fn` toe op een laag en alles erin; geeft de nieuwe laag. */
async function deep(l: Layer, fn: (l: Layer) => Promise<Layer>): Promise<Layer> {
  const n = await fn(l);
  if (n.kind !== 'group') return n;
  const children: Layer[] = [];
  for (const c of n.children) children.push(await deep(c, fn));
  return { ...n, children };
}

/** Bewerkt de gegeven lagen (met alles in hun groepen) en legt dat vast als één stap. */
export async function editLayers(d: DocSession, ids: string[], label: string, fn: (l: Layer, id: string) => Promise<Layer>, onProgress?: (f: number) => void, merge?: string) {
  const st = d.history.current;
  const out = new Map<string, Layer>();
  for (const [i, id] of ids.entries()) {
    const l = find(st.layers, id)?.layer;
    if (l) out.set(id, await deep(l, (x) => fn(x, id)));
    onProgress?.((i + 1) / ids.length);
  }
  let layers = d.history.current.layers;
  for (const [id, l] of out) layers = mapLayer(layers, id, () => l);
  d.commit({ ...d.history.current, layers }, label, merge, 'move');
}

/** Verschuift lagen (ook tekst, vormen, slimme objecten en groepen, met hun maskers) over hele pixels. */
export async function moveLayers(d: DocSession, moves: Map<string, [number, number]>, label: string, onProgress?: (f: number) => void, signal?: AbortSignal, merge?: string) {
  const todo = [...moves].filter(([, m]) => Math.round(m[0]) || Math.round(m[1])).map(([id]) => id);
  if (!todo.length) return;
  assertMovable(d, todo);
  await editLayers(d, todo, label, async (l, id) => {
    const [dx, dy] = moves.get(id)!.map(Math.round);
    const mask = l.mask ? { ...l.mask, tiles: await shiftMask(d, l.mask.tiles, l.mask.fill, dx, dy, signal) } : null;
    const vec = mapVector(l, (p) => [p[0] + dx, p[1] + dy]);
    if (l.kind !== 'pixel') return { ...l, mask, ...vec };
    if (l.smart) {
      const smart = mapSmart(l.smart, (p) => [p[0] + dx, p[1] + dy]);
      return { ...l, mask, ...vec, smart, tiles: await renderSmart(d, smart, undefined, signal) };
    }
    return { ...l, mask, ...vec, tiles: await shiftColor(d, l.tiles, dx, dy, signal) };
  }, onProgress, merge);
}

// ---------- begrenzing ----------

const boundsCache = new Map<string, Box | null>();

async function tileBounds(d: DocSession, key: string, ref: TileRef): Promise<Box | null> {
  const st = d.history.current;
  const [tx, ty] = parseKey(key);
  const R = { x: tx * TILE, y: ty * TILE, w: Math.min(TILE, st.width - tx * TILE), h: Math.min(TILE, st.height - ty * TILE) };
  if (typeof ref !== 'string') return ref.solid[3] > 0 ? R : null;
  const id = `${ref}@${key}`;
  if (!boundsCache.has(id)) {
    if (boundsCache.size > 20000) boundsCache.clear();
    boundsCache.set(id, opaqueBounds(await gatherColor(d, { [key]: ref }, R), R));
  }
  return boundsCache.get(id)!;
}

/** Exacte begrenzing van de niet-doorzichtige pixels; leest alleen de tegels langs de rand. */
export async function tilesBounds(d: DocSession, tiles: Record<string, TileRef>): Promise<Box | null> {
  const keys = Object.keys(tiles).filter((k) => tiles[k] !== undefined);
  const side = async (axis: 0 | 1, dir: 1 | -1): Promise<number | null> => {
    const lanes = [...new Set(keys.map((k) => parseKey(k)[axis]))].sort((a, b) => (a - b) * dir);
    for (const lane of lanes) {
      const bs = (await Promise.all(keys.filter((k) => parseKey(k)[axis] === lane).map((k) => tileBounds(d, k, tiles[k])))).filter((b): b is Box => !!b);
      if (!bs.length) continue;
      const u = union(bs);
      return axis === 0 ? (dir > 0 ? u.x : u.x + u.w) : dir > 0 ? u.y : u.y + u.h;
    }
    return null;
  };
  const x0 = await side(0, 1);
  if (x0 === null) return null;
  const x1 = (await side(0, -1))!, y0 = (await side(1, 1))!, y1 = (await side(1, -1))!;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Begrenzing van een laag of groep (zonder verborgen lagen in de groep). */
export async function layerBounds(d: DocSession, l: Layer): Promise<Box | null> {
  if (l.kind === 'adjust') return null;
  if (l.kind === 'pixel') return tilesBounds(d, l.tiles);
  const bs: Box[] = [];
  for (const c of l.children) {
    const b = c.visible ? await layerBounds(d, c) : null;
    if (b) bs.push(b);
  }
  return bs.length ? union(bs) : null;
}

// ---------- uitlijnen en verdelen ----------

async function boxes(d: DocSession): Promise<{ id: string; b: Box }[]> {
  const out: { id: string; b: Box }[] = [];
  for (const id of d.selectedLayerIds()) {
    const b = await layerBounds(d, find(d.state.layers, id)!.layer);
    if (b) out.push({ id, b });
  }
  if (!out.length) throw new Error('Kies een laag met inhoud om uit te lijnen.');
  return out;
}

export const ALIGN_NL: Record<AlignKind, string> = { left: 'Links uitlijnen', centerH: 'Horizontaal centreren', right: 'Rechts uitlijnen', top: 'Boven uitlijnen', centerV: 'Verticaal centreren', bottom: 'Onder uitlijnen' };
export const DISTRIBUTE_NL: Record<DistributeKind, string> = { h: 'Middens horizontaal verdelen', v: 'Middens verticaal verdelen', gapsH: 'Gelijke tussenruimte horizontaal', gapsV: 'Gelijke tussenruimte verticaal' };

/** Lijnt de gekozen lagen uit: op de selectie als die er is, anders op elkaar of (bij `toDoc` of één laag) op het document. */
export async function alignLayers(d: DocSession, kind: AlignKind, toDoc: boolean, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const st = d.state;
  const list = await boxes(d);
  const sel = st.selection ? await selectionBounds(d, st.selection, signal) : null;
  const ref = sel ?? (toDoc || list.length === 1 ? { x: 0, y: 0, w: st.width, h: st.height } : union(list.map((x) => x.b)));
  const ds = alignDeltas(list.map((x) => x.b), ref, kind);
  await moveLayers(d, new Map(list.map((x, i) => [x.id, ds[i]])), ALIGN_NL[kind], onProgress, signal);
}

export async function distributeLayers(d: DocSession, kind: DistributeKind, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const list = await boxes(d);
  if (list.length < 3) throw new Error('Kies minstens drie lagen om te verdelen (Ctrl+klik in het lagenpaneel).');
  const ds = distributeDeltas(list.map((x) => x.b), kind);
  await moveLayers(d, new Map(list.map((x, i) => [x.id, ds[i]])), DISTRIBUTE_NL[kind], onProgress, signal);
}

