// Kopiëren, knippen en plakken van pixels. Binnen YeluStudio gaat alles op volle kwaliteit
// (half floats); andere programma's krijgen een PNG in sRGB via het klembord van Windows.
import { DocSession } from './session';
import { find, insertLayer, type Layer, type PixelLayer, type Selection } from '../../core/document';
import { gatherColor, gatherMask, type Region } from './region';
import { clearSelection } from './selectionOps';
import { cover, selectionBounds, type Rect } from './retouchOps';
import { fromHalf, toHalf } from '../../core/half';
import type { OpenedImage, SpaceId } from '../../shared/api';

export interface Clip {
  id: string;
  px: Uint16Array;
  /** plaats in het document waaruit gekopieerd is */
  rect: Rect;
  docW: number;
  docH: number;
  space: SpaceId;
  name: string;
  /** hele laag of lagen gekopieerd (zonder selectie): in hetzelfde document plakken geeft bewerkbare kopieën */
  layers?: { docId: string; ids: string[] };
  /** waar de kopie vandaan komt, om ze in hetzelfde document op dezelfde plaats terug te zetten */
  from?: { docId: string; sel: Selection['tiles'] | null };
  /** de actieve laag had hier geen pixels: gekopieerd wat er te zien is */
  fellBack?: boolean;
}

/** Knipt een stuk uit R tot precies `b`. */
function sub(px: Uint16Array, R: Region, b: Rect): Uint16Array {
  const out = new Uint16Array(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) {
    const o = ((y + b.y - R.y) * R.w + b.x - R.x) * 4;
    out.set(px.subarray(o, o + b.w * 4), y * b.w * 4);
  }
  return out;
}

/** Begrenzing van wat niet helemaal doorzichtig is. */
export function opaqueBounds(px: Uint16Array, R: Rect): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < R.h; y++)
    for (let x = 0, o = y * R.w * 4 + 3; x < R.w; x++, o += 4)
      if (px[o] & 0x7fff) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? null : { x: R.x + x0, y: R.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

async function applyMask(d: DocSession, px: Uint16Array, R: Region, sel: Selection, signal?: AbortSignal) {
  const m = await gatherMask(d, sel.tiles, 0, R, signal);
  const one = toHalf(1);
  for (let i = 0, o = 3; i < m.length; i++, o += 4) {
    if (m[i] === one) continue;
    if (!m[i]) px[o - 3] = px[o - 2] = px[o - 1] = px[o] = 0;
    else px[o] = toHalf(fromHalf(px[o]) * fromHalf(m[i]));
  }
}

/**
 * Kopieert de gekozen laag of lagen (of met `merged` alles wat zichtbaar is), binnen de selectie.
 * Heeft de gekozen laag in de selectie geen pixels, dan telt wat er te zien is; met `strict` (knippen) niet.
 */
export async function copyPixels(d: DocSession, merged: boolean, onProgress?: (f: number) => void, signal?: AbortSignal, strict = false): Promise<Clip> {
  const st = d.history.current;
  const sel = st.selection ?? null;
  const ids = d.selectedLayerIds();
  const l = d.activeLayer;
  const visible = async (): Promise<Clip> => ({ ...(await copyPixels(d, true, onProgress, signal)), fellBack: true });
  if (!merged && (!l || (ids.length === 1 && l.kind === 'adjust')) && sel && !strict) return visible();
  if (!merged && !l) throw new Error('Kies eerst een laag.');
  if (!merged && ids.length === 1 && l!.kind === 'adjust') throw new Error('Een aanpassingslaag heeft geen pixels om te kopiëren.');
  const area: Rect | null = sel ? await selectionBounds(d, sel, signal) : { x: 0, y: 0, w: st.width, h: st.height };
  const R = area && cover(st, area);
  if (!R) throw new Error('De selectie is leeg.');
  let px: Uint16Array;
  if (merged) px = new Uint16Array(await d.compositePixels((f) => onProgress?.(f * 0.9), signal, R));
  else if (ids.length === 1 && l!.kind === 'pixel') px = await gatherColor(d, l!.tiles, R, signal);
  else px = new Uint16Array(await d.layersPixels(ids, (f) => onProgress?.(f * 0.9), signal, R));
  if (sel) await applyMask(d, px, R, sel, signal);
  const b = opaqueBounds(px, R);
  if (!b) {
    if (merged) throw new Error(sel ? 'In de selectie is niets te zien.' : 'Er is niets te zien om te kopiëren.');
    if (sel && !strict) return visible();
    throw new Error(sel ? `De laag "${l!.name}" is leeg in de selectie. Klik in het lagenpaneel op de laag waaruit je wilt knippen.` : `De laag "${l!.name}" is leeg. Klik in het lagenpaneel op de laag die je wilt kopiëren.`);
  }
  return {
    id: Math.random().toString(36).slice(2) + Date.now().toString(36),
    px: b.w === R.w && b.h === R.h ? px : sub(px, R, b),
    rect: b, docW: st.width, docH: st.height, space: st.space,
    name: merged || !l ? 'Samengevoegd' : l.name,
    from: { docId: d.id, sel: sel?.tiles ?? null },
    ...(!merged && !sel ? { layers: { docId: d.id, ids } } : {}),
  };
}

/** Knippen: na het kopiëren verdwijnt het geselecteerde stuk van de laag. */
export async function cutPixels(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<Clip> {
  if (!d.state.selection) throw new Error('Maak eerst een selectie van wat je wilt knippen.');
  const why = d.canPaint();
  if (why) throw new Error(why);
  if (d.state.editMask) throw new Error('Knippen werkt op de pixels van een laag. Klik op de laagminiatuur.');
  const c = await copyPixels(d, false, onProgress, signal, true);
  await clearSelection(d, undefined, 'Knippen');
  return c;
}

export type PasteMode = 'center' | 'place' | 'into';

/** Plakt in document `d`: in het midden (van de selectie of het document), op dezelfde plek, of ín de selectie. */
export async function pasteClip(d: DocSession, c: Clip, mode: PasteMode, onProgress?: (f: number) => void, signal?: AbortSignal, label = 'Plakken') {
  const st = d.history.current;
  const sel = st.selection ?? null;
  if (mode === 'into' && !sel) throw new Error('Maak eerst een selectie waarin geplakt moet worden.');
  if (mode !== 'into' && c.layers?.docId === d.id && c.layers.ids.every((id) => find(st.layers, id))) return d.pasteCopies(c.layers.ids);
  const { w, h } = c.rect;
  let px = c.px;
  if (c.space !== st.space) px = new Uint16Array(await d.api.convertPixels(c.space, st.space, px.slice().buffer as ArrayBuffer));
  const at = sel ? await selectionBounds(d, sel, signal) : null;
  // in hetzelfde document blijft een kopie op haar plaats staan, tenzij er intussen iets anders geselecteerd is
  const home = mode === 'center' && c.from?.docId === d.id && c.docW === st.width && c.docH === st.height && (!sel || sel.tiles === c.from.sel);
  const same = home || mode === 'place';
  const mid = at ? [at.x + at.w / 2, at.y + at.h / 2] : [st.width / 2, st.height / 2];
  const x = same ? c.rect.x : Math.round(mid[0] - w / 2), y = same ? c.rect.y : Math.round(mid[1] - h / 2);
  const name = d.nextName('Laag');
  const bytes = new Uint8Array(px.buffer, px.byteOffset, px.byteLength);
  const fits = x >= 0 && y >= 0 && x + w <= st.width && y + h <= st.height;
  let layer: PixelLayer;
  if (fits) layer = d.pixelLayerFrom(name, bytes, w, h, x, y);
  // groter dan het document (of erbuiten): als slim object, zodat er niets verloren gaat
  else layer = await d.floatingLayer(name, bytes, w, h, x, y, onProgress, signal);
  if (mode === 'into') layer = { ...layer, mask: { tiles: { ...sel!.tiles }, fill: 0, enabled: true } };
  const { parentId, index } = d.activeContext();
  const next = { ...st, layers: insertLayer(st.layers, parentId, index, layer as Layer), activeLayerId: layer.id, selectedIds: undefined, editMask: false, selection: null, lastSelection: sel ?? st.lastSelection ?? null };
  d.commit(next, mode === 'into' ? 'Plakken in selectie' : label);
}

/** Een afbeelding van een ander programma als klembordinhoud. */
export function clipFromImage(img: OpenedImage): Clip {
  const { width: w, height: h, space } = img.info;
  return { id: 'extern', px: new Uint16Array(img.pixels), rect: { x: 0, y: 0, w, h }, docW: -1, docH: -1, space: space as SpaceId, name: 'Geplakt' };
}

/** Nieuw document met precies de maat van het klembord. */
export function docFromClip(d: { gpu: DocSession['gpu']; api: DocSession['api'] }, c: Clip) {
  return DocSession.fromLayers(d.gpu, d.api, { title: 'Klembord', width: c.rect.w, height: c.rect.h, space: c.space }, [{ name: c.name, pixels: c.px.slice().buffer as ArrayBuffer }], 'Plakken als nieuw document');
}
