// Een gebied van tegels ophalen als één beeld (voor de beeldmotor) en het resultaat
// weer opdelen in tegels. Effen tegels worden als effen waarde bewaard, niet als textuur.
import type { DocSession } from './session';
import { TILE, parseKey, tileKey, type MaskTileRef, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import type { TileRect } from '../gpu/tiles';

/** Gebied in documentpixels; x en y zijn een veelvoud van TILE, de rechter/onderkant ook (of de documentrand). */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Voor de bron van een slim object, die na bijsnijden buiten het document kan steken. */
export const UNBOUNDED = { width: 2 ** 24, height: 2 ** 24 };

/** Het kleinste tegelgebied rond de gegeven tegels, uitgebreid met `pad` pixels. */
export function regionAround(st: { width: number; height: number }, keys: string[], pad: number): Region | null {
  if (!keys.length) return null;
  let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
  for (const k of keys) {
    const [tx, ty] = parseKey(k);
    tx0 = Math.min(tx0, tx);
    ty0 = Math.min(ty0, ty);
    tx1 = Math.max(tx1, tx);
    ty1 = Math.max(ty1, ty);
  }
  const p = Math.ceil(pad / TILE);
  const x = Math.max(0, (tx0 - p) * TILE);
  const y = Math.max(0, (ty0 - p) * TILE);
  const x1 = Math.min(st.width, (tx1 + 1 + p) * TILE);
  const y1 = Math.min(st.height, (ty1 + 1 + p) * TILE);
  return { x, y, w: x1 - x, h: y1 - y };
}

export function wholeDoc(st: { width: number; height: number }): Region {
  return { x: 0, y: 0, w: st.width, h: st.height };
}

export function regionKeys(R: Region, TILE = 512): string[] {
  const out: string[] = [];
  for (let ty = R.y / TILE; ty * TILE < R.y + R.h; ty++) for (let tx = R.x / TILE; tx * TILE < R.x + R.w; tx++) out.push(tileKey(tx, ty));
  return out;
}

function tileRect(R: Region, key: string, TILE = 512) {
  const [tx, ty] = parseKey(key);
  const x0 = tx * TILE - R.x;
  const y0 = ty * TILE - R.y;
  return { x0, y0, w: Math.min(TILE, R.w - x0), h: Math.min(TILE, R.h - y0) };
}

/**
 * Haalt een gebied op uit tegels, op detailniveau `lod` (R telt dan in de verkleinde pixels en mag
 * op elke pixel beginnen). `fill` = waarde van ontbrekende tegels (half floats per kanaal).
 */
async function gatherRect(d: DocSession, kind: 'color' | 'mask' | 'alpha', tiles: Record<string, TileRef | MaskTileRef>, fill: number, R: Region, lod: number, signal?: AbortSignal): Promise<Uint16Array> {
  const ch = kind === 'color' ? 4 : 1;
  const ts = TILE >> lod;
  const out = new Uint16Array(R.w * R.h * ch);
  if (fill) out.fill(fill);
  const rects: TileRect[] = [];
  const to: number[] = [];
  for (let ty = Math.floor(R.y / ts); ty * ts < R.y + R.h; ty++)
    for (let tx = Math.floor(R.x / ts); tx * ts < R.x + R.w; tx++) {
      const r = tiles[tileKey(tx, ty)];
      if (r === undefined) continue;
      const x0 = Math.max(R.x, tx * ts), y0 = Math.max(R.y, ty * ts);
      const w = Math.min(R.x + R.w, (tx + 1) * ts) - x0, h = Math.min(R.y + R.h, (ty + 1) * ts) - y0;
      const at = ((y0 - R.y) * R.w + (x0 - R.x)) * ch;
      if (typeof r === 'string') {
        rects.push({ id: r, x: x0 - tx * ts, y: y0 - ty * ts, w, h });
        to.push(at);
        continue;
      }
      if (ch === 1) {
        const v = toHalf(kind === 'alpha' ? (r.solid as number[])[3] : (r.solid as number));
        for (let y = 0; y < h; y++) out.fill(v, at + y * R.w, at + y * R.w + w);
      } else {
        const c = (r.solid as number[]).map(toHalf);
        for (let x = 0; x < w; x++) out.set(c, at + x * 4);
        for (let y = 1; y < h; y++) out.copyWithin(at + y * R.w * 4, at, at + w * 4);
      }
    }
  await d.tiles.readRects(kind === 'mask' ? 'mask' : 'color', rects, lod, (i, src, stride) => {
    const { w, h } = rects[i];
    if (kind === 'alpha') {
      for (let y = 0; y < h; y++) for (let x = 0, a = y * stride + 3, o = to[i] + y * R.w; x < w; x++, a += 4) out[o + x] = src[a];
      return;
    }
    for (let y = 0; y < h; y++) out.set(src.subarray(y * stride, y * stride + w * ch), to[i] + y * R.w * ch);
  }, signal);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return out;
}

/** Haalt een masker (selectie of laagmasker) op als half floats, 1 kanaal. Ontbrekende tegels = fill. */
export const gatherMask = (d: DocSession, tiles: Record<string, MaskTileRef>, fill: number, R: Region, signal?: AbortSignal, lod = 0) => gatherRect(d, 'mask', tiles, toHalf(fill), R, lod, signal);

/** Alleen de alfa van een laag, als half floats. */
export const gatherAlpha = (d: DocSession, tiles: Record<string, TileRef>, R: Region, lod = 0, signal?: AbortSignal) => gatherRect(d, 'alpha', tiles, 0, R, lod, signal);

/** Haalt pixels van een laag op als RGBA half floats. Ontbrekende tegels = transparant. */
export const gatherColor = (d: DocSession, tiles: Record<string, TileRef>, R: Region, signal?: AbortSignal, lod = 0) => gatherRect(d, 'color', tiles, 0, R, lod, signal);

/**
 * Deelt een maskerbeeld op in tegels. Effen tegels worden { solid }, de rest nieuwe maskertegels.
 * Geeft alle tegels van het gebied terug (ook effen nul).
 */
export function scatterMask(d: DocSession, data: Uint16Array, R: Region): Record<string, MaskTileRef> {
  const out: Record<string, MaskTileRef> = {};
  const buf = new Uint16Array(TILE * TILE);
  for (const k of regionKeys(R)) {
    const { x0, y0, w, h } = tileRect(R, k);
    const first = data[y0 * R.w + x0];
    let uniform = true;
    for (let y = 0; y < h && uniform; y++) {
      const row = (y0 + y) * R.w + x0;
      for (let x = 0; x < w; x++) if (data[row + x] !== first) { uniform = false; break; }
    }
    if (uniform) {
      out[k] = { solid: fromHalf(first) };
      continue;
    }
    buf.fill(0);
    for (let y = 0; y < h; y++) buf.set(data.subarray((y0 + y) * R.w + x0, (y0 + y) * R.w + x0 + w), y * TILE);
    out[k] = d.tiles.upload('mask', buf, 0, TILE * 2, TILE, TILE);
  }
  d.tiles.flushMips();
  return out;
}

/** Deelt een RGBA-beeld op in kleurtegels; volledig transparante tegels worden weggelaten (undefined).
 * Met `lod` > 0 zijn het verkleinde voorbeeldtegels, alleen voor het scherm. */
export function scatterColor(d: DocSession, data: Uint16Array, R: Region, only?: Set<string>, lod = 0): Record<string, TileRef | undefined> {
  const TS = TILE >> lod;
  const out: Record<string, TileRef | undefined> = {};
  const buf = new Uint16Array(TS * TS * 4);
  for (const k of regionKeys(R, TS)) {
    if (only && !only.has(k)) continue;
    const { x0, y0, w, h } = tileRect(R, k, TS);
    const b = (y0 * R.w + x0) * 4;
    const c0 = data[b], c1 = data[b + 1], c2 = data[b + 2], c3 = data[b + 3];
    let uniform = true;
    for (let y = 0; y < h && uniform; y++) {
      let o = ((y0 + y) * R.w + x0) * 4;
      for (let x = 0; x < w; x++, o += 4)
        if (data[o] !== c0 || data[o + 1] !== c1 || data[o + 2] !== c2 || data[o + 3] !== c3) { uniform = false; break; }
    }
    if (uniform) {
      out[k] = fromHalf(c3) === 0 ? undefined : { solid: [fromHalf(c0), fromHalf(c1), fromHalf(c2), fromHalf(c3)] };
      continue;
    }
    buf.fill(0);
    for (let y = 0; y < h; y++) buf.set(data.subarray(((y0 + y) * R.w + x0) * 4, ((y0 + y) * R.w + x0 + w) * 4), y * TS * 4);
    out[k] = d.tiles.upload('color', buf, 0, TS * 8, TS, TS, lod);
  }
  d.tiles.flushMips();
  return out;
}

/** Stuurt een bewerking naar de beeldmotor en geeft het resultaat als half floats terug. */
export async function engine(d: DocSession, op: Parameters<DocSession['api']['engineOp']>[0], params: Record<string, unknown>, payload: Uint16Array | Uint8Array, signal?: AbortSignal): Promise<Uint16Array> {
  const buf = payload.byteOffset === 0 && payload.byteLength === payload.buffer.byteLength ? (payload.buffer as ArrayBuffer) : (payload.slice().buffer as ArrayBuffer);
  const res = await d.api.engineOp(op, params, buf);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return new Uint16Array(res);
}
