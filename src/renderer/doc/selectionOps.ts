// Selecties maken, combineren en gebruiken (vullen, wissen, kopiëren, masker).
// Alle bewerkingen maken nieuwe tegels; de oude blijven bestaan voor ongedaan maken.
import type { DocSession } from './session';
import { MaskOps, type MaskMode } from '../gpu/maskops';
import { rasterize, type Pt, type SelectMode } from '../../core/selection';
import {
  allTileKeys, find, insertLayer, newId, updateLayer,
  type DocState, type Layer, type MaskTileRef, type PixelLayer, type Selection, type TileRef,
} from '../../core/document';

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

export async function selectShape(d: DocSession, polys: Pt[][], mode: SelectMode, label: string, antiAlias = true) {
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

// ---------- selectie gebruiken ----------

/** Vult de actieve laag (of het masker) met een kleur, alleen binnen de selectie. */
export async function fillSelection(d: DocSession, color: [number, number, number], label: string) {
  const st = d.state;
  const sel = st.selection!;
  const l = d.activeLayer!;
  if (st.editMask && l.mask) {
    const v = (color[0] + color[1] + color[2]) / 3;
    const tiles = await paintMask(d, l.mask.tiles, l.mask.fill, sel, v);
    d.commit(updateLayer(st, l.id, { mask: { ...l.mask, tiles } }), label);
    return;
  }
  const pl = l as PixelLayer;
  const keys = Object.keys(sel.tiles);
  const jobs = keys.map((k) => ({ a: pl.tiles[k], b: sel.tiles[k] }));
  const solidJobs: Record<string, TileRef> = {};
  const gpu: { key: string; a: TileRef | undefined; b: MaskTileRef }[] = [];
  keys.forEach((k, i) => {
    const j = jobs[i];
    if (isSolid(j.b) && j.b.solid >= 1) solidJobs[k] = { solid: [color[0], color[1], color[2], 1] };
    else gpu.push({ key: k, a: j.a, b: j.b });
  });
  await ensure(d, gpu.flatMap((j) => [j.a, j.b]));
  const ids = MaskOps.for(d.gpu).run(d.tiles, gpu.map((j) => ({ a: j.a, b: j.b })), 'fill', [color[0], color[1], color[2], 1]);
  const tiles = { ...pl.tiles, ...solidJobs };
  gpu.forEach((j, i) => (tiles[j.key] = ids[i]));
  d.commit(updateLayer(st, l.id, { tiles }), label);
}

/** Maskerwaarde v zetten binnen de selectie. */
async function paintMask(d: DocSession, mask: Record<string, MaskTileRef>, fill: number, sel: Selection, v: number) {
  const out = { ...mask };
  const gpu: { key: string; a: MaskTileRef | undefined; b: MaskTileRef }[] = [];
  for (const [k, b] of Object.entries(sel.tiles)) {
    if (isSolid(b) && b.solid >= 1) out[k] = { solid: v };
    else gpu.push({ key: k, a: mask[k], b });
  }
  await ensure(d, gpu.flatMap((j) => [j.a, j.b]));
  const ids = MaskOps.for(d.gpu).run(d.tiles, gpu.map((j) => ({ a: j.a, aFill: [fill, 0, 0, 1], b: j.b })), 'paint', [v, 0, 0, 1]);
  gpu.forEach((j, i) => (out[j.key] = ids[i]));
  return out;
}

/** Wist de pixels binnen de selectie (masker: maakt het binnen de selectie wit). */
export async function clearSelection(d: DocSession) {
  const st = d.state;
  const sel = st.selection!;
  const l = d.activeLayer!;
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
  d.commit(updateLayer(st, l.id, { tiles }), 'Selectie wissen');
}

/** Kopieert (of knipt) het geselecteerde deel van de actieve laag naar een nieuwe laag erboven. */
export async function selectionToLayer(d: DocSession, cut: boolean) {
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
  const nl: Layer = { kind: 'pixel', id: newId('l'), name: cut ? `${l.name} (geknipt)` : `${l.name} (kopie)`, visible: true, opacity: 1, blend: 'normal', clipped: false, mask: null, tiles: newTiles };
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
