// Vullen met een kleur of patroon, een selectie omlijnen en de vorige bewerking afzwakken.
import type { BlendMode } from '../../core/blend';
import type { PatternRef } from '../../core/adjust';
import { allTileKeys, assertNotSmart, find, locksOf, parseKey, TILE, updateLayer, type DocState, type MaskTileRef, type PixelLayer, type Selection, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { mixTiles, type MixJob } from '../gpu/layerMix';
import { PatternSource } from '../gpu/patternSource';
import type { DocSession } from './session';
import { engine, gatherMask, scatterMask, type Region } from './region';

export type FillWith = { color: [number, number, number] } | { pattern: PatternRef; scale: number };

/** Vult `area` (anders de selectie, anders alles) op de laag, het masker of het snelmasker waarop je werkt. */
export async function fillArea(d: DocSession, src: FillWith, o: { mode: BlendMode; opacity: number; label: string; area?: Selection | null; keepAlpha?: boolean }) {
  const st = d.history.current, l = d.activeLayer;
  if (!l) return;
  const area = o.area ?? st.selection ?? null;
  const onMask = !!st.quickMask || (st.editMask && !!l.mask);
  if (!onMask) {
    assertNotSmart(l, false);
    if (l.kind !== 'pixel') throw new Error('Vullen werkt op een gewone laag of een masker. Kies eerst zo een laag.');
  }
  const m = st.quickMask ? { tiles: st.quickMask.tiles, fill: 0 } : l.mask!;
  const old: Record<string, TileRef | MaskTileRef> = onMask ? m.tiles : (l as PixelLayer).tiles;
  const lockAlpha = !onMask && (!!o.keepAlpha || !!locksOf(st.layers, l.id).alpha);
  const keys = (area ? Object.keys(area.tiles) : allTileKeys(st)).filter((k) => !lockAlpha || old[k] !== undefined);
  const pat = 'pattern' in src ? new PatternSource(d.gpu, src.pattern, st.space, src.scale, [0, 0]) : null;
  const tiles = { ...old };
  try {
    // in groepjes, zodat een groot patroon het videogeheugen niet volzet
    for (let i = 0; i < keys.length; i += 32) {
      const part = keys.slice(i, i + 32);
      await d.tiles.ensure(part.flatMap((k) => [old[k], area?.tiles[k]]).filter((r): r is string => typeof r === 'string'));
      const jobs: MixJob[] = part.map((k) => ({ a: old[k], aFill: onMask ? m.fill : undefined, s: pat ? pat.shifted(k) : { solid: [...(src as { color: number[] }).color, 1] as [number, number, number, number] }, sel: area?.tiles[k] }));
      mixTiles(d.gpu, d.tiles, jobs, { op: 'over', blend: o.mode, opacity: o.opacity, mask: onMask, lockAlpha }).forEach((id, j) => (tiles[part[j]] = id));
    }
  } finally {
    if (pat) void d.gpu.device.queue.onSubmittedWorkDone().then(() => pat.destroy());
  }
  const next: DocState = st.quickMask ? { ...st, quickMask: { ...st.quickMask, tiles: tiles as Record<string, MaskTileRef> } }
    : onMask ? updateLayer(st, l.id, { mask: { ...l.mask!, tiles: tiles as Record<string, MaskTileRef> } })
    : updateLayer(st, l.id, { tiles: tiles as Record<string, TileRef> });
  d.commit(next, o.label);
}

export type StrokeWhere = 'inside' | 'center' | 'outside';

/** De rand van een selectie als vlak van `width` pixels breed, ook langs de rand van de foto. */
export async function outlineArea(d: DocSession, sel: Selection, width: number, where: StrokeWhere, signal?: AbortSignal): Promise<Selection | null> {
  const st = d.history.current;
  const at = Object.keys(sel.tiles).map(parseKey);
  // ruim rond de selectie en ook buiten de foto, anders telt de fotorand niet als rand
  const pad = Math.ceil((width + 2) / TILE);
  const x0 = Math.min(...at.map((a) => a[0])) - pad, y0 = Math.min(...at.map((a) => a[1])) - pad;
  const x1 = Math.max(...at.map((a) => a[0])) + 1 + pad, y1 = Math.max(...at.map((a) => a[1])) + 1 + pad;
  const R: Region = { x: x0 * TILE, y: y0 * TILE, w: (x1 - x0) * TILE, h: (y1 - y0) * TILE };
  const base = await gatherMask(d, sel.tiles, 0, R, signal);
  // buiten de foto is niets geselecteerd
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    const X = x + R.x, Y = y + R.y;
    if (X < 0 || Y < 0 || X >= st.width || Y >= st.height) base[y * R.w + x] = 0;
  }
  const run = (op: 'mask_grow' | 'mask_shrink', radius: number) => engine(d, op, { w: R.w, h: R.h, radius }, base.slice(), signal);
  const half = width / 2;
  const outer = where === 'inside' ? base : await run('mask_grow', where === 'center' ? half : width);
  const inner = where === 'outside' ? base : await run('mask_shrink', where === 'center' ? half : width);
  const out = new Uint16Array(base.length);
  for (let i = 0; i < out.length; i++) if (outer[i]) out[i] = toHalf(Math.max(0, fromHalf(outer[i]) - fromHalf(inner[i])));
  const tiles: Record<string, MaskTileRef> = {};
  for (const [k, r] of Object.entries(scatterMask(d, out, R))) {
    const [tx, ty] = parseKey(k);
    if (tx < 0 || ty < 0 || tx * TILE >= st.width || ty * TILE >= st.height) continue;
    if (typeof r === 'string' || r.solid > 0) tiles[k] = r;
  }
  return Object.keys(tiles).length ? { tiles } : null;
}

export interface FadeSource {
  /** naam van de bewerking die afgezwakt wordt */
  label: string;
  layerId: string;
  mask: boolean;
  before: Record<string, TileRef | MaskTileRef>;
  after: Record<string, TileRef | MaskTileRef>;
  fill: number;
  keys: string[];
}

/** Wat er bij de laatste stap aan de gekozen laag veranderde, of waarom afzwakken niet kan. */
export function fadeSource(d: DocSession): FadeSource | string {
  const h = d.history, none = 'De laatste stap veranderde geen pixels van deze laag, dus er is niets om af te zwakken. Het werkt net na een penseelstreek, vulling of filter.';
  if (h.index < 1) return none;
  const st = h.current, prev = h.entries[h.index - 1].state;
  const a = find(prev.layers, st.activeLayerId)?.layer, b = find(st.layers, st.activeLayerId)?.layer;
  if (!a || !b || prev.width !== st.width || prev.height !== st.height || prev.space !== st.space) return none;
  const diff = (x: FadeSource['before'], y: FadeSource['before']) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]);
  const out = { label: h.entries[h.index].label, layerId: b.id };
  if (a.kind === 'pixel' && b.kind === 'pixel' && !b.smart && a.tiles !== b.tiles) {
    const keys = diff(a.tiles, b.tiles);
    if (keys.length) return { ...out, mask: false, before: a.tiles, after: b.tiles, fill: 0, keys };
  }
  if (a.mask && b.mask && a.mask.tiles !== b.mask.tiles && a.mask.fill === b.mask.fill) {
    const keys = diff(a.mask.tiles, b.mask.tiles);
    if (keys.length) return { ...out, mask: true, before: a.mask.tiles, after: b.mask.tiles, fill: b.mask.fill, keys };
  }
  return none;
}

export async function fadeTiles(d: DocSession, s: FadeSource, mode: BlendMode, opacity: number): Promise<FadeSource['after']> {
  await d.tiles.ensure(s.keys.flatMap((k) => [s.before[k], s.after[k]]).filter((r): r is string => typeof r === 'string'));
  const fill = s.mask ? s.fill : undefined;
  const ids = mixTiles(d.gpu, d.tiles, s.keys.map((k) => ({ a: s.before[k], aFill: fill, s: s.after[k], sFill: fill })), { op: 'fade', blend: mode, opacity, mask: s.mask });
  const tiles = { ...s.after };
  s.keys.forEach((k, i) => (tiles[k] = ids[i]));
  return tiles;
}
