// Eén ontwerp, veel versies: per rij van een lijst worden teksten en foto's ingevuld. Het document
// zelf verandert niet; pas "in het document zetten" legt een rij vast.
import { find, mapLayer, tileIds, walk, type Layer, type PixelLayer, type SmartObject, type TileRef } from '../../core/document';
import { coverCrop, fillIn, fillText, holes, isYes, replaceText, rowData, type RowData, type Table } from '../../core/series';
import { engine, gatherColor, regionAround, UNBOUNDED } from './region';
import { asSmart } from './filterOps';
import { newContent } from './smartContent';
import { readSource } from './linkOps';
import { rebuildText } from './textOps';
import { fromHalf, toHalf } from '../../core/half';
import type { DocSession } from './session';

export interface Binding {
  layerId: string;
  /** kolom met de tekst of de bestandsnaam van de foto; leeg = laag blijft (gaten in de tekst worden wel ingevuld) */
  col?: string;
  /** kolom die zegt of de laag te zien is (ja/nee) */
  show?: string;
}

export interface Fillable {
  id: string;
  name: string;
  kind: 'text' | 'photo' | 'group';
  /** {gaten} die al in de tekst staan */
  holes: string[];
}

/** Lagen die uit een lijst gevuld kunnen worden, van boven naar onder. */
export function fillables(d: DocSession): Fillable[] {
  const out: Fillable[] = [];
  walk(d.history.current.layers, (l) => {
    if (l.kind === 'group') out.push({ id: l.id, name: l.name, kind: 'group', holes: [] });
    else if (l.kind === 'pixel') out.push({ id: l.id, name: l.name, kind: l.text ? 'text' : 'photo', holes: l.text ? holes(l.text.content) : [] });
  });
  return out;
}

/** Koppelt kolommen aan lagen met dezelfde naam. */
export function autoBind(list: Fillable[], cols: string[]): Binding[] {
  const out: Binding[] = [];
  for (const f of list) {
    const col = f.kind !== 'group' && !f.holes.length ? cols.find((c) => c.toLowerCase() === f.name.trim().toLowerCase()) : undefined;
    if (col) out.push({ layerId: f.id, col });
  }
  return out;
}

const isAbs = (p: string) => /^([a-z]:[\\/]|[\\/])/i.test(p);

async function findPhoto(d: DocSession, value: string, dir: string): Promise<string> {
  const v = value.trim().replace(/^file:\/+/i, '');
  const sep = dir.includes('\\') ? '\\' : '/';
  const base = isAbs(v) ? v : dir ? `${dir}${dir.endsWith(sep) ? '' : sep}${v}` : v;
  if (!isAbs(base)) throw new Error('Kies eerst de map waarin de foto\'s staan.');
  // zonder extensie in de lijst: de gebruikelijke proberen
  for (const p of /\.[a-z0-9]{2,5}$/i.test(base) ? [base] : [base, ...['jpg', 'jpeg', 'png', 'tif', 'psd', 'yelu', 'webp', 'heic'].map((e) => `${base}.${e}`)]) if (await d.api.fileStat(p)) return p;
  throw new Error(`de foto "${value}" is niet gevonden${isAbs(v) ? '' : ` in ${dir}`}`);
}

/** Zet een foto in de plaats van de inhoud van een laag: zelfde plek en maat, het midden van de foto telt. */
async function photoPatch(d: DocSession, l: PixelLayer, path: string, signal?: AbortSignal): Promise<{ smart: SmartObject; tiles: Record<string, TileRef> }> {
  const old = l.smart ?? (await asSmart(d, l, signal));
  const { x, y, w, h } = old.bounds;
  const bw = Math.ceil(x + w) - Math.floor(x), bh = Math.ceil(y + h) - Math.floor(y);
  const src = await readSource(d, path, d.history.current.space);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const c = coverCrop(src.w, src.h, bw, bh);
  const px = (await engine(d, 'export_prep', { w: src.w, h: src.h, cropX: c.x, cropY: c.y, cropW: c.w, cropH: c.h, outW: bw, outH: bh, sharpen: 0, medium: 'screen' }, new Uint16Array(src.pixels), signal));
  // een vorm is een fotokader: de foto krijgt dezelfde omtrek
  if (l.shape) {
    const R = regionAround(UNBOUNDED, Object.keys(old.tiles), 0)!, mask = await gatherColor(d, old.tiles, R, signal);
    for (let j = 0; j < bh; j++)
      for (let i = 0; i < bw; i++) {
        const mx = i + Math.floor(x) - R.x, my = j + Math.floor(y) - R.y, o = (j * bw + i) * 4 + 3;
        const a = mx >= 0 && my >= 0 && mx < R.w && my < R.h ? fromHalf(mask[(my * R.w + mx) * 4 + 3]) : 0;
        px[o] = toHalf(fromHalf(px[o]) * a);
      }
  }
  return newContent(d, old, px, bw, bh, { linked: undefined }, undefined, signal);
}

/** De lagen van het document, ingevuld met één rij. */
export async function rowLayers(d: DocSession, binds: Binding[], row: RowData, dir: string, signal?: AbortSignal): Promise<Layer[]> {
  let layers = d.history.current.layers;
  const patch = (id: string, p: object) => (layers = mapLayer(layers, id, (l) => ({ ...l, ...p }) as Layer));
  const get = (c?: string) => (c ? (row[c.toLowerCase()] ?? '') : '');
  for (const f of fillables(d)) {
    const b = binds.find((x) => x.layerId === f.id), l = find(layers, f.id)!.layer;
    if (b?.show) patch(f.id, { visible: isYes(get(b.show)) });
    if (b?.show && !isYes(get(b.show))) continue;
    if (l.kind !== 'pixel') continue;
    const v = get(b?.col);
    if (l.text && (b?.col || f.holes.length)) {
      const info = b?.col ? replaceText(l.text, v) : fillText(l.text, row);
      const next = info.content.trim() ? await rebuildText(d, l, info) : null;
      patch(f.id, next ? { ...next, name: l.name } : { visible: false });
    } else if (b?.col && !l.text) {
      if (!v.trim()) patch(f.id, { visible: false });
      else patch(f.id, { ...(await photoPatch(d, l, await findPhoto(d, v, dir), signal)), shape: undefined, raw: undefined });
    }
  }
  return layers;
}

/** Ruimt tegels op die alleen voor een voorbeeld gemaakt zijn. */
export function dropLayers(d: DocSession, layers: Layer[]) {
  const own = tileIds(d.history.current);
  d.tiles.release([...tileIds({ ...d.history.current, layers, selection: null })].filter((t) => !own.has(t)));
}

export const rowName = (pattern: string, t: Table, i: number) => fillIn(pattern, rowData(t, i));
