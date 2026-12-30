// Retoucheren met de beeldmotor: rode ogen, inhoudbewust vullen, patch en inhoudbewust verplaatsen.
// Alles werkt op de pixels van de actieve laag en maakt nieuwe tegels (ongedaan maken blijft werken).
import type { DocSession } from './session';
import type { CloneSample } from '../../core/cloneMap';
import { TILE, assertNotSmart, find, parseKey, updateLayer, type MaskTileRef, type PixelLayer, type Selection, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { engine, gatherColor, gatherMask, regionAround, regionKeys, scatterColor, scatterMask, type Region } from './region';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const abort = (s?: AbortSignal) => {
  if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

/** Het kleinste tegelgebied binnen het document dat `r` bedekt (null als r buiten het document valt). */
export function cover(st: { width: number; height: number }, r: Rect): Region | null {
  const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(st.width, Math.ceil(r.x + r.w)), y1 = Math.min(st.height, Math.ceil(r.y + r.h));
  if (x1 <= x0 || y1 <= y0) return null;
  const ax = Math.floor(x0 / TILE) * TILE, ay = Math.floor(y0 / TILE) * TILE;
  return { x: ax, y: ay, w: Math.min(st.width, Math.ceil(x1 / TILE) * TILE) - ax, h: Math.min(st.height, Math.ceil(y1 / TILE) * TILE) - ay };
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Kopieert een rechthoek uit een groter (tegeluitgelijnd) beeld; wat erbuiten valt blijft 0. */
function crop(src: Uint16Array, S: Region, r: Rect, ch: number): Uint16Array {
  const out = new Uint16Array(r.w * r.h * ch);
  const x0 = Math.max(r.x, S.x), x1 = Math.min(r.x + r.w, S.x + S.w);
  if (x1 <= x0) return out;
  for (let y = Math.max(r.y, S.y); y < Math.min(r.y + r.h, S.y + S.h); y++) {
    const from = ((y - S.y) * S.w + (x0 - S.x)) * ch;
    out.set(src.subarray(from, from + (x1 - x0) * ch), ((y - r.y) * r.w + (x0 - r.x)) * ch);
  }
  return out;
}

/** Pixels van een laag over een willekeurige rechthoek (ook deels buiten het document: transparant). */
async function colorAt(d: DocSession, tiles: Record<string, TileRef>, r: Rect, signal?: AbortSignal) {
  const S = cover(d.history.current, r);
  if (!S) return new Uint16Array(r.w * r.h * 4);
  return crop(await gatherColor(d, tiles, S, signal), S, r, 4);
}

async function maskAt(d: DocSession, tiles: Record<string, MaskTileRef>, r: Rect, signal?: AbortSignal) {
  const S = cover(d.history.current, r);
  if (!S) return new Uint16Array(r.w * r.h);
  return crop(await gatherMask(d, tiles, 0, S, signal), S, r, 1);
}

/** Tegels van R waar het masker ergens groter dan 0 is. */
function touched(mask: Uint16Array, R: Region): Set<string> {
  const out = new Set<string>();
  for (const k of regionKeys(R)) {
    const [tx, ty] = parseKey(k);
    const x0 = tx * TILE - R.x, y0 = ty * TILE - R.y;
    const w = Math.min(TILE, R.w - x0), h = Math.min(TILE, R.h - y0);
    search: for (let y = 0; y < h; y++) {
      const row = (y0 + y) * R.w + x0;
      for (let x = 0; x < w; x++) if (mask[row + x] !== 0 && fromHalf(mask[row + x]) > 0.001) {
        out.add(k);
        break search;
      }
    }
  }
  return out;
}

/** De exacte begrenzing van een selectie (documentpixels), of null als ze leeg is. */
export async function selectionBounds(d: DocSession, sel: Selection, signal?: AbortSignal): Promise<Rect | null> {
  const keys = Object.keys(sel.tiles);
  if (!keys.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const st = d.history.current;
  for (const k of keys) {
    const r = sel.tiles[k];
    const [tx, ty] = parseKey(k);
    const R: Region = { x: tx * TILE, y: ty * TILE, w: Math.min(TILE, st.width - tx * TILE), h: Math.min(TILE, st.height - ty * TILE) };
    if (typeof r === 'object') {
      if (r.solid <= 0) continue;
      x0 = Math.min(x0, R.x); y0 = Math.min(y0, R.y); x1 = Math.max(x1, R.x + R.w); y1 = Math.max(y1, R.y + R.h);
      continue;
    }
    const m = await gatherMask(d, sel.tiles, 0, R, signal);
    for (let y = 0; y < R.h; y++)
      for (let x = 0; x < R.w; x++)
        if (m[y * R.w + x] !== 0 && fromHalf(m[y * R.w + x]) > 0.004) {
          x0 = Math.min(x0, R.x + x); y0 = Math.min(y0, R.y + y); x1 = Math.max(x1, R.x + x + 1); y1 = Math.max(y1, R.y + y + 1);
        }
  }
  return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Het bemonsteringsgebied van inhoudbewust vullen: een vierkant van 4·√(b·h) rond het gat, binnen het document. */
export function samplingWindow(st: { width: number; height: number }, hole: Rect): Rect {
  const side = Math.round(4 * Math.sqrt(Math.max(hole.w, 50) * Math.max(hole.h, 50)));
  const cx = hole.x + hole.w / 2, cy = hole.y + hole.h / 2;
  const fit = (c: number, len: number, max: number) => (len >= max ? 0 : Math.min(Math.max(0, Math.round(c - len / 2)), max - len));
  const w = Math.min(side, st.width), h = Math.min(side, st.height);
  const r = { x: fit(cx, w, st.width), y: fit(cy, h, st.height), w, h };
  return union(r, hole);
}

function pixelLayer(d: DocSession): PixelLayer {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') throw new Error('Kies een pixellaag.');
  assertNotSmart(l, d.state.editMask);
  if (d.state.editMask) throw new Error('Dit werkt op de pixels van een laag, niet op een masker. Klik op de laagminiatuur.');
  return l;
}

function commitTiles(d: DocSession, l: PixelLayer, out: Record<string, TileRef | undefined>, label: string, selection?: Selection | null) {
  const tiles = { ...l.tiles };
  for (const [k, v] of Object.entries(out)) {
    if (v === undefined) delete tiles[k];
    else tiles[k] = v;
  }
  const st = updateLayer(d.history.current, l.id, { tiles });
  d.commit(selection === undefined ? st : { ...st, selection, lastSelection: d.history.current.selection ?? st.lastSelection ?? null }, label);
}

const joinPayload = (...parts: Uint16Array[]) => {
  const out = new Uint16Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** Rode ogen: klik op (of naast) een rode pupil. Geeft false als er niets rood genoeg was. */
export async function redEye(d: DocSession, x: number, y: number, pupil: number, darken: number, signal?: AbortSignal): Promise<boolean> {
  const l = pixelLayer(d);
  const st = d.history.current;
  const radius = Math.min(Math.floor(Math.min(st.width, st.height) / 8), 254);
  const win = Math.max(radius, 64) + 3;
  const cx = Math.floor(x), cy = Math.floor(y);
  const R = cover(st, { x: cx - win, y: cy - win, w: 2 * win + 1, h: 2 * win + 1 });
  if (!R) return false;
  const px = await gatherColor(d, l.tiles, R, signal);
  const res = await engine(d, 'red_eye', { w: R.w, h: R.h, click: [cx, cy], origin: [R.x, R.y], docW: st.width, docH: st.height, pupil, darken }, px, signal);
  abort(signal);
  // alleen tegels waarin iets veranderde
  const diff = new Uint16Array(R.w * R.h);
  let any = false;
  for (let i = 0; i < diff.length; i++)
    if (res[i * 4] !== px[i * 4] || res[i * 4 + 1] !== px[i * 4 + 1] || res[i * 4 + 2] !== px[i * 4 + 2]) {
      diff[i] = toHalf(1);
      any = true;
    }
  if (!any) return false;
  commitTiles(d, l, scatterColor(d, res, R, touched(diff, R)), 'Rode ogen');
  return true;
}

/** Inhoudbewust vullen van de selectie met wat eromheen staat. */
export async function contentAwareFill(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const l = pixelLayer(d);
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) throw new Error('Maak eerst een selectie rond wat weg moet.');
  onProgress?.(0.05);
  const b = await selectionBounds(d, sel, signal);
  if (!b) return;
  const R = cover(st, samplingWindow(st, b))!;
  const mask = await gatherMask(d, sel.tiles, 0, R, signal);
  const px = await gatherColor(d, l.tiles, R, signal);
  onProgress?.(0.2);
  const res = await engine(d, 'ca_fill', { w: R.w, h: R.h }, joinPayload(mask, px), signal);
  abort(signal);
  commitTiles(d, l, scatterColor(d, res, R, touched(mask, R)), 'Inhoudbewust vullen');
}

/** Schittering of weerspiegeling in de selectie verminderen; de fijne structuur blijft. */
export async function reduceGlare(d: DocSession, detail: number, amount: number, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const l = pixelLayer(d);
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) throw new Error('Selecteer eerst de schittering of weerspiegeling.');
  const b = await selectionBounds(d, sel, signal);
  if (!b) return;
  const pad = Math.round(16 + detail * 4);
  const R = cover(st, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad })!;
  const mask = await gatherMask(d, sel.tiles, 0, R, signal);
  const px = await gatherColor(d, l.tiles, R, signal);
  onProgress?.(0.3);
  const res = await engine(d, 'deglare', { w: R.w, h: R.h, sigma: detail, amount }, joinPayload(mask, px), signal);
  abort(signal);
  commitTiles(d, l, scatterColor(d, res, R, touched(mask, R)), 'Schittering verminderen');
}

export interface FringeParams {
  /** hoe ver de waas naar binnen komt, in pixels */
  width: number;
  /** 0..1 */
  amount: number;
  /** eerst een zwarte of witte achtergrond eruit rekenen in plaats van de randkleur te vervangen */
  matte: 'none' | 'black' | 'white';
}

export interface FringeSource {
  layerId: string;
  R: Region;
  mask: Uint16Array;
  px: Uint16Array;
}

/** Wat er nodig is om de kleurranden van de actieve laag weg te werken. */
export async function fringeSource(d: DocSession, signal?: AbortSignal): Promise<FringeSource> {
  const l = pixelLayer(d);
  const R = regionAround(d.history.current, Object.keys(l.tiles), 0);
  if (!R) throw new Error('Deze laag is leeg.');
  const m = l.mask?.enabled ? l.mask : null;
  const mask = m ? await gatherMask(d, m.tiles, m.fill, R, signal) : new Uint16Array(R.w * R.h).fill(toHalf(1));
  const px = await gatherColor(d, l.tiles, R, signal);
  let open = false;
  for (let i = 0; i < mask.length && !open; i++) open = fromHalf(mask[i]) * fromHalf(px[i * 4 + 3]) < 0.98;
  if (!open) throw new Error('Deze laag heeft geen rand: ze is overal dekkend. Knip eerst iets uit, of geef de laag een masker.');
  return { layerId: l.id, R, mask, px };
}

/** De nieuwe tegels zonder kleurranden; alleen tegels waarin iets verandert. */
export async function defringe(d: DocSession, s: FringeSource, p: FringeParams, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  const { R, px } = s;
  const res = await engine(d, 'defringe', { w: R.w, h: R.h, width: p.width, amount: p.amount, ...(p.matte === 'none' ? {} : { matte: p.matte === 'white' ? 1 : 0 }) }, joinPayload(s.mask, px), signal);
  abort(signal);
  const keys = new Set<string>();
  for (const k of regionKeys(R)) {
    const [tx, ty] = parseKey(k);
    const x0 = tx * TILE - R.x, y0 = ty * TILE - R.y, w = Math.min(TILE, R.w - x0), h = Math.min(TILE, R.h - y0);
    search: for (let y = 0; y < h; y++) {
      const a = ((y0 + y) * R.w + x0) * 4;
      for (let i = a; i < a + w * 4; i++) if (res[i] !== px[i]) {
        keys.add(k);
        break search;
      }
    }
  }
  return Object.fromEntries(Object.entries(scatterColor(d, res, R, keys)).filter(([, v]) => v)) as Record<string, TileRef>;
}

export function commitDefringe(d: DocSession, layerId: string, tiles: Record<string, TileRef>) {
  const l = find(d.history.current.layers, layerId)?.layer;
  if (l?.kind === 'pixel') d.commit(updateLayer(d.history.current, layerId, { tiles: { ...l.tiles, ...tiles } } as Partial<PixelLayer>), 'Kleurranden wegwerken');
}

export type PatchMode = 'source' | 'destination';

/**
 * Patch: `source` vervangt de selectie door wat op de plek `offset` verder staat (met aangepaste
 * kleur en licht); `destination` kopieert de selectie naar die plek.
 */
export async function patch(d: DocSession, offset: [number, number], mode: PatchMode, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const l = pixelLayer(d);
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) return;
  const dx = Math.round(offset[0]), dy = Math.round(offset[1]);
  if (!dx && !dy) return;
  const b = await selectionBounds(d, sel, signal);
  if (!b) return;
  // het gebied dat verandert: de selectie zelf (bron) of de plek waar ze heen gesleept is (doel)
  const pad = 4;
  const area = mode === 'source' ? b : { ...b, x: b.x + dx, y: b.y + dy };
  const R = cover(st, { x: area.x - pad, y: area.y - pad, w: area.w + 2 * pad, h: area.h + 2 * pad });
  if (!R) return;
  onProgress?.(0.1);
  // bron-modus: masker op zijn plaats, bronpixels verschoven; doel-modus: masker verschoven, bron op zijn plaats
  const shift = mode === 'source' ? [dx, dy] : [-dx, -dy];
  const mask = mode === 'source' ? await gatherMask(d, sel.tiles, 0, R, signal) : await maskAt(d, sel.tiles, { x: R.x - dx, y: R.y - dy, w: R.w, h: R.h }, signal);
  const dest = await gatherColor(d, l.tiles, R, signal);
  const src = await colorAt(d, l.tiles, { x: R.x + shift[0], y: R.y + shift[1], w: R.w, h: R.h }, signal);
  onProgress?.(0.3);
  const res = await engine(d, 'heal', { w: R.w, h: R.h }, joinPayload(mask, dest, src), signal);
  abort(signal);
  const changed = touched(mask, R);
  if (!changed.size) return;
  commitTiles(d, l, scatterColor(d, res, R, changed), 'Patch');
}

export type MoveMode = 'move' | 'extend';

/**
 * Inhoudbewust verplaatsen: zet de selectie op een nieuwe plek (randen versmolten met de omgeving)
 * en vult de oude plek op met wat eromheen staat (`move`), of laat ze staan (`extend`).
 */
export async function contentAwareMove(d: DocSession, offset: [number, number], mode: MoveMode, adapt: boolean, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const l = pixelLayer(d);
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) return;
  const dx = Math.round(offset[0]), dy = Math.round(offset[1]);
  if (!dx && !dy) return;
  const b = await selectionBounds(d, sel, signal);
  if (!b) return;
  const moved = { ...b, x: b.x + dx, y: b.y + dy };
  const R = cover(st, mode === 'move' ? union(samplingWindow(st, b), union(moved, { x: moved.x - 4, y: moved.y - 4, w: moved.w + 8, h: moved.h + 8 })) : { x: moved.x - 4, y: moved.y - 4, w: moved.w + 8, h: moved.h + 8 });
  if (!R) return;
  onProgress?.(0.05);
  const hole = await gatherMask(d, sel.tiles, 0, R, signal);
  const there = await maskAt(d, sel.tiles, { x: R.x - dx, y: R.y - dy, w: R.w, h: R.h }, signal);
  let px = await gatherColor(d, l.tiles, R, signal);
  const src = await colorAt(d, l.tiles, { x: R.x - dx, y: R.y - dy, w: R.w, h: R.h }, signal);
  onProgress?.(0.15);
  // 1. de oude plek opvullen (alleen wat na het verplaatsen niet bedekt wordt maakt uit, maar het hele gat
  //    vullen geeft een rustigere ondergrond voor de randen)
  if (mode === 'move') {
    px = await engine(d, 'ca_fill', { w: R.w, h: R.h }, joinPayload(hole, px), signal);
    abort(signal);
  }
  onProgress?.(0.7);
  // 2. de inhoud op de nieuwe plek zetten
  if (adapt) {
    px = await engine(d, 'heal', { w: R.w, h: R.h }, joinPayload(there, px, src), signal);
    abort(signal);
  } else {
    for (let i = 0; i < there.length; i++) {
      const m = fromHalf(there[i]);
      if (m <= 0) continue;
      for (let c = 0; c < 4; c++) {
        const a = fromHalf(px[i * 4 + c]), s = fromHalf(src[i * 4 + c]);
        px[i * 4 + c] = toHalf(a + (s - a) * m);
      }
    }
  }
  const changed = touched(there, R);
  if (mode === 'move') for (const k of touched(hole, R)) changed.add(k);
  // de selectie gaat mee naar de nieuwe plek
  const selTiles = Object.fromEntries(Object.entries(scatterMask(d, there, R)).filter(([, r]) => !(typeof r === 'object' && r.solid <= 0)));
  const nextSel = Object.keys(selTiles).length ? { tiles: selTiles } : null;
  commitTiles(d, l, scatterColor(d, px, R, changed), mode === 'move' ? 'Inhoudbewust verplaatsen' : 'Inhoudbewust uitbreiden', nextSel);
}


/**
 * Object verwijderen met AI (LaMa, lokaal): vult de selectie opnieuw in met wat er logisch achter
 * zit. Het model krijgt het gat plus een rand eromheen als context.
 */
export async function aiRemoveObject(d: DocSession, modelDir: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const l = pixelLayer(d);
  const st = d.history.current;
  const sel = st.selection;
  if (!sel) throw new Error('Maak eerst een selectie rond wat weg moet.');
  onProgress?.(0.05);
  const b = await selectionBounds(d, sel, signal);
  if (!b) return;
  const pad = Math.max(48, Math.round(0.6 * Math.max(b.w, b.h)));
  const R = cover(st, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad })!;
  const mask = await gatherMask(d, sel.tiles, 0, R, signal);
  const px = await gatherColor(d, l.tiles, R, signal);
  onProgress?.(0.25);
  const res = await engine(d, 'ai_inpaint', { w: R.w, h: R.h, model: modelDir }, joinPayload(mask, px), signal);
  abort(signal);
  commitTiles(d, l, scatterColor(d, res, R, touched(mask, R)), 'Object verwijderen (AI)');
}

/** Zoals Object verwijderen, maar met een geschilderd masker `m` (0..1) over gebied `R0`; kan ook op een lege laag. `also` = wat het model rondom evenmin mag gebruiken. */
export async function aiRemoveMask(d: DocSession, modelDir: string, m: Float32Array, R0: Region, sample: CloneSample, onProgress?: (f: number) => void, signal?: AbortSignal, also?: (R: Region) => Float32Array) {
  const l = pixelLayer(d);
  const st = d.history.current;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < R0.h; y++) for (let x = 0; x < R0.w; x++) if (m[y * R0.w + x] > 0.004) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return;
  const b = { x: R0.x + x0, y: R0.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const pad = Math.max(48, Math.round(0.6 * Math.max(b.w, b.h)));
  const R = cover(st, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad })!;
  const sel = st.selection ? await gatherMask(d, st.selection.tiles, 0, R, signal) : null;
  const mask = new Uint16Array(R.w * R.h);
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const v = m[(y - R0.y) * R0.w + x - R0.x], i = (y - R.y) * R.w + x - R.x;
    if (v > 0) mask[i] = toHalf(sel ? v * fromHalf(sel[i]) : v);
  }
  const px = await d.sampleRegion(sample, l, R);
  onProgress?.(0.25);
  let hole = mask;
  if (also) {
    const m2 = also(R);
    hole = mask.map((v, i) => (m2[i] > fromHalf(v) ? toHalf(m2[i]) : v));
  }
  const res = await engine(d, 'ai_inpaint', { w: R.w, h: R.h, model: modelDir }, joinPayload(hole, px), signal);
  abort(signal);
  let out = res;
  if (sample !== 'layer') {
    // alleen het opgevulde stuk komt op deze laag
    out = await gatherColor(d, l.tiles, R, signal);
    for (let i = 0; i < mask.length; i++) {
      const k = fromHalf(mask[i]);
      if (k <= 0) continue;
      const a0 = fromHalf(out[i * 4 + 3]), a = k + a0 * (1 - k);
      for (let c = 0; c < 3; c++) out[i * 4 + c] = toHalf((fromHalf(res[i * 4 + c]) * k + fromHalf(out[i * 4 + c]) * a0 * (1 - k)) / a);
      out[i * 4 + 3] = toHalf(a);
    }
  }
  commitTiles(d, l, scatterColor(d, out, R, touched(mask, R)), 'Verwijderpenseel');
}
