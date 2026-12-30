// Filters en slimme objecten. Een filter op een gewone laag verandert de pixels (binnen de
// selectie, als die er is). Op een slim object wordt het een slim filter: de bron blijft bewaard en
// het resultaat wordt opnieuw berekend als je het filter aanpast, uitzet of weghaalt.
import type { DocSession } from './session';
import { TILE, allTileKeys, find, newId, parseKey, updateLayer, type MaskTileRef, type PixelLayer, type SmartFilter, type SmartObject, type TileRef } from '../../core/document';
import { UNBOUNDED, gatherColor, gatherMask, regionAround, scatterColor, type Region } from './region';
import { blendColor } from '../../core/blend';
import { toHalf } from '../../core/half';
import { GENERATES } from '../app/filtersMore';
import { halfTable } from './transformOps';
import { cover, selectionBounds } from './retouchOps';
import { blurFits } from '../gpu/blur';
import { blurSpec, gatherSpec, sharpenSpec, type BlurSpec, type GatherSpec } from '../gpu/filterSpec';
import { mixTiles } from '../gpu/layerMix';
import { renderDesign } from '../gpu/design';
import { isDesign } from '../../core/design';

export type FilterParams = Record<string, unknown> & { filter: string };

const abort = (s?: AbortSignal) => {
  if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};
const bufOf = (a: Uint16Array) => (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? (a.buffer as ArrayBuffer) : (a.slice().buffer as ArrayBuffer));

type Size = { width: number; height: number };
export interface Pixels {
  rect: Region;
  px: Uint16Array;
}
/** Waar gerekend wordt: de gewone beeldmotor, of de aparte motor voor voorbeelden. */
export type FilterCall = (op: 'filter' | 'filter_halo', params: Record<string, unknown>, px: ArrayBuffer) => Promise<{ head: Record<string, any>; payload: ArrayBuffer }>;
const mainCall = (d: DocSession): FilterCall => (op, p, px) => d.api.engineCall(op, p, px);

/** Een filter dat de videokaart zelf kan berekenen, van tegels naar tegels. */
type GpuJob = { blur: BlurSpec } | { gather: GatherSpec };

const gpuJob = (d: DocSession, params: FilterParams, st: Size): GpuJob | null => {
  const b = blurSpec(params) ?? sharpenSpec(params);
  if (b) return blurFits(b) ? { blur: b } : null;
  const gather = gatherSpec(params);
  return gather && d.gather.fits(gather, st) ? { gather } : null;
};

const runGpu = (d: DocSession, tiles: Record<string, TileRef>, st: Size, job: GpuJob, onProgress?: (f: number) => void, signal?: AbortSignal, only?: Set<string>) =>
  'blur' in job ? d.blur.run(tiles, st, job.blur, onProgress, signal, only) : d.gather.run(tiles, st, job.gather, { onProgress, signal, only });

/** Tussen `a` en `b` mengen volgens een masker en een dekking; geeft nieuwe tegels en ruimt de tegels van `b` op die niet blijven. */
async function fadeTiles(d: DocSession, a: Record<string, TileRef>, b: Record<string, TileRef>, keys: Iterable<string>, mask: { tiles: Record<string, MaskTileRef>; fill: number } | null, opacity: number, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  const out: Record<string, TileRef> = { ...a };
  const made: string[] = [], old = new Set(Object.values(a));
  const drop = (r: TileRef | undefined) => typeof r === 'string' && !old.has(r) && d.tiles.release([r]);
  const todo: { k: string; sel: MaskTileRef }[] = [];
  for (const k of keys) {
    const m: MaskTileRef = mask ? (mask.tiles[k] ?? { solid: mask.fill }) : { solid: 1 };
    if (typeof m !== 'string' && m.solid <= 0) drop(b[k]);
    else if (typeof m !== 'string' && m.solid >= 1 && opacity >= 1) {
      if (b[k] === undefined) delete out[k];
      else out[k] = b[k];
    } else if (a[k] !== undefined || b[k] !== undefined) todo.push({ k, sel: m });
  }
  try {
    for (let i = 0; i < todo.length; i += 16) {
      const part = todo.slice(i, i + 16);
      await d.tiles.ensure(part.flatMap(({ k, sel }) => [a[k], b[k], sel].filter((r): r is string => typeof r === 'string')));
      abort(signal);
      const ids = mixTiles(d.gpu, d.tiles, part.map(({ k, sel }) => ({ a: a[k], s: b[k], sel })), { op: 'fade', blend: 'normal', opacity });
      made.push(...ids);
      part.forEach(({ k }, j) => (out[k] = ids[j]));
    }
  } catch (e) {
    d.tiles.release(made);
    for (const r of Object.values(b)) drop(r);
    throw e;
  }
  for (const { k } of todo) drop(b[k]);
  return out;
}

/** Zoveel pixels rond een stuk heeft het filter nodig; null = het hele beeld. */
export const filterHalo = async (call: FilterCall, params: FilterParams, st: Size) => isDesign(params) ? null : ((await call('filter_halo', { params, docW: st.width, docH: st.height }, new ArrayBuffer(0))).head.halo as number | null) ?? null;

/** Eén filter in de beeldmotor op pixels over `R` (optioneel met selectiemasker over hetzelfde gebied). */
export async function runFilter(d: DocSession, src: Pixels, params: FilterParams, mask: Uint16Array | null, signal?: AbortSignal, st: Size = d.history.current, o: { call?: FilterCall; area?: Region; tile?: number; /** begrenzing van de inhoud, ook buiten het document */ frame?: Region | null } = {}): Promise<Pixels | null> {
  const R = src.rect;
  if (isDesign(params)) return renderDesign(d.gpu, { rect: R, px: src.px, size: st, space: d.history.current.space, frame: o.frame, tile: o.tile, aa: (o.tile ?? TILE) < TILE ? 1 : 2 }, params, undefined, signal);
  let payload = src.px;
  if (mask) {
    payload = new Uint16Array(mask.length + src.px.length);
    payload.set(mask, 0);
    payload.set(src.px, mask.length);
  }
  const area = o.area && [o.area.x, o.area.y, o.area.w, o.area.h];
  const { payload: res } = await (o.call ?? mainCall(d))('filter', { w: R.w, h: R.h, x: R.x, y: R.y, docW: st.width, docH: st.height, tile: o.tile ?? TILE, params, sel: !!mask, ...(area ? { area } : {}) }, bufOf(payload));
  abort(signal);
  const [x, y, w, h] = new Int32Array(res, 0, 4);
  if (!w || !h) return null;
  return { rect: { x, y, w, h }, px: new Uint16Array(res, 16, w * h * 4) };
}

export async function runTransform(d: DocSession, src: Pixels, t: NonNullable<SmartObject['transform']>, bounds: SmartObject['bounds'], signal?: AbortSignal, st: Size = d.history.current): Promise<Pixels | null> {
  const R = src.rect;
  const res = await d.api.engineOp('transform', { w: R.w, h: R.h, sx: R.x, sy: R.y, bounds: [bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h], ...t, docW: st.width, docH: st.height, tile: TILE, interp: 'bicubic' }, bufOf(src.px));
  abort(signal);
  const [x, y, w, h] = new Int32Array(res, 0, 4);
  if (!w || !h) return null;
  return { rect: { x, y, w, h }, px: new Uint16Array(res, 16, w * h * 4) };
}

/** Mengt het resultaat van een slim filter met wat ervoor kwam: masker, dekking en overvloeimodus. */
export async function mixFilter(d: DocSession, a: Pixels, b: Pixels, f: SmartFilter, signal?: AbortSignal, lod = 0): Promise<Pixels> {
  const m = f.mask?.enabled ? f.mask : null;
  const op = f.opacity ?? 1;
  const mode = f.blend ?? 'normal';
  if (!m && op >= 1 && mode === 'normal') return b;
  const x = Math.min(a.rect.x, b.rect.x), y = Math.min(a.rect.y, b.rect.y);
  const R = { x, y, w: Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - x, h: Math.max(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - y };
  const mask = m && (await gatherMask(d, m.tiles, m.fill, R, signal, lod));
  const H = halfTable();
  const out = new Uint16Array(R.w * R.h * 4);
  const at = (p: Pixels, px: number, py: number) => {
    const u = px - p.rect.x, v = py - p.rect.y;
    return u < 0 || v < 0 || u >= p.rect.w || v >= p.rect.h ? -1 : (v * p.rect.w + u) * 4;
  };
  const ca: [number, number, number] = [0, 0, 0], cb: [number, number, number] = [0, 0, 0];
  let clock = performance.now();
  for (let j = 0; j < R.h; j++) {
    if (performance.now() - clock > 40) {
      // het venster blijft reageren en annuleren blijft werken
      await new Promise((r) => setTimeout(r));
      abort(signal);
      clock = performance.now();
    }
    for (let i = 0; i < R.w; i++) {
      const t = op * (mask ? H[mask[j * R.w + i]] : 1);
      const o = (j * R.w + i) * 4;
      const p = at(a, R.x + i, R.y + j), q = at(b, R.x + i, R.y + j);
      if (t <= 0 || q < 0) {
        if (p >= 0 && t <= 0) { out[o] = a.px[p]; out[o + 1] = a.px[p + 1]; out[o + 2] = a.px[p + 2]; out[o + 3] = a.px[p + 3]; }
        if (t <= 0 || p < 0) continue;
      }
      if (t >= 1 && mode === 'normal') {
        if (q >= 0) { out[o] = b.px[q]; out[o + 1] = b.px[q + 1]; out[o + 2] = b.px[q + 2]; out[o + 3] = b.px[q + 3]; }
        continue;
      }
      const aa = p < 0 ? 0 : H[a.px[p + 3]], ab = q < 0 ? 0 : H[b.px[q + 3]];
      for (let c = 0; c < 3; c++) {
        ca[c] = p < 0 ? 0 : H[a.px[p + c]];
        cb[c] = q < 0 ? 0 : H[b.px[q + c]];
      }
      if (mode !== 'normal' && aa > 0 && ab > 0) {
        const bl = blendColor(mode, ca, cb);
        for (let c = 0; c < 3; c++) cb[c] += (bl[c] - cb[c]) * aa;
      }
      const al = aa * (1 - t) + ab * t;
      if (al <= 0) continue;
      for (let c = 0; c < 3; c++) out[o + c] = toHalf((ca[c] * aa * (1 - t) + cb[c] * ab * t) / al);
      out[o + 3] = toHalf(al);
    }
  }
  return { rect: R, px: out };
}

function clean(rec: Record<string, TileRef | undefined>): Record<string, TileRef> {
  const out: Record<string, TileRef> = {};
  for (const [k, v] of Object.entries(rec)) if (v !== undefined) out[k] = v;
  return out;
}

/** De begrenzing van een slim object na zijn transformatie; die kan buiten het document steken. */
export function smartFrame(s: SmartObject, k = 1): Region | null {
  const b = s.bounds, t = s.transform;
  if (t && !('quad' in t)) return null;
  const p = t ? t.quad : [[b.x, b.y], [b.x + b.w, b.y + b.h]];
  const xs = p.map((q) => q[0] / k), ys = p.map((q) => q[1] / k), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Berekent de tegels van een slim object uit zijn bron: transformatie, dan de slimme filters. */
export async function renderSmart(d: DocSession, s: SmartObject, onProgress?: (f: number) => void, signal?: AbortSignal, st: Size = d.history.current, call: FilterCall = mainCall(d)): Promise<Record<string, TileRef>> {
  // na bijsnijden kan de bron groter zijn dan het document: met een transformatie telt ze helemaal mee
  if (!Object.keys(s.tiles).length) return {};
  const todo = s.filters.filter((f) => f.enabled);
  const steps = (s.transform ? 1 : 0) + todo.length;
  let done = 0;
  // zolang de videokaart het kan: rechtstreeks van tegels naar tegels
  let tiles = s.tiles;
  const drop = () => tiles !== s.tiles && d.tiles.release(Object.entries(tiles).flatMap(([k, t]) => (typeof t === 'string' && t !== s.tiles[k] ? [t] : [])));
  while (!s.transform && todo.length && (todo[0].blend ?? 'normal') === 'normal') {
    const f = todo[0];
    const job = gpuJob(d, f.params as FilterParams, st);
    if (!job) break;
    const from = tiles, mask = f.mask?.enabled ? f.mask : null, opacity = f.opacity ?? 1;
    const next = await runGpu(d, from, st, job, (p) => onProgress?.((done + p) / (steps + 1)), signal)
      .then((res) => (mask || opacity < 1 ? fadeTiles(d, from, res, new Set([...Object.keys(from), ...Object.keys(res)]), mask, opacity, signal) : res))
      .catch((e) => { drop(); throw e; });
    drop();
    tiles = next;
    todo.shift();
    done++;
  }
  if (!todo.length && tiles !== s.tiles) return tiles;
  const R = regionAround(s.transform ? UNBOUNDED : st, Object.keys(tiles), 0);
  if (!R) return {};
  let cur: Pixels | null;
  try {
    cur = { rect: R, px: await gatherColor(d, tiles, R, signal) };
  } finally {
    drop();
  }
  abort(signal);
  if (s.transform) {
    cur = await runTransform(d, cur, s.transform, s.bounds, signal, st);
    onProgress?.(++done / (steps + 1));
  }
  for (const f of todo) {
    if (!cur) break;
    const res = await runFilter(d, cur, f.params as FilterParams, null, signal, st, { call, frame: smartFrame(s) });
    cur = await mixFilter(d, cur, res ?? { rect: cur.rect, px: new Uint16Array(cur.px.length) }, f, signal);
    onProgress?.(++done / (steps + 1));
  }
  return cur ? clean(scatterColor(d, cur.px, cur.rect)) : {};
}

export function activePixelLayer(d: DocSession, filter = ''): PixelLayer {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') throw new Error('Kies eerst een pixellaag.');
  if (d.state.editMask) throw new Error('Dit werkt op de pixels van een laag, niet op een masker. Klik op de laagminiatuur.');
  if (!Object.keys(l.tiles).length && !l.smart && !GENERATES.has(filter)) throw new Error('Deze laag is leeg.');
  return l;
}

/** Een filter toevoegen aan een slim object; een selectie wordt het masker ervan. */
export function withFilter(d: DocSession, s: SmartObject, params: FilterParams, name: string, meta?: Pick<SmartFilter, 'spec' | 'values'>): SmartObject {
  const sel = d.history.current.selection;
  const mask = sel ? { mask: { tiles: sel.tiles, fill: 0, enabled: true } } : {};
  return { ...s, filters: [...s.filters, { id: newId('f'), name, params, enabled: true, ...meta, ...mask }] };
}

/** De laag met het filter toegepast (zonder geschiedenisstap): tegels, en bij een slim object de nieuwe bron. */
export async function filteredLayer(d: DocSession, l: PixelLayer, params: FilterParams, name: string, onProgress?: (f: number) => void, signal?: AbortSignal, meta?: Pick<SmartFilter, 'spec' | 'values'>, call: FilterCall = mainCall(d)): Promise<Partial<PixelLayer>> {
  if (l.smart) {
    const smart = withFilter(d, l.smart, params, name, meta);
    return { smart, tiles: await renderSmart(d, smart, onProgress, signal, undefined, call) };
  }
  const st = d.history.current;
  const sel = st.selection ?? null;
  let R = regionAround(st, Object.keys(l.tiles), 0);
  if (GENERATES.has(params.filter) && !params.difference) R = { x: 0, y: 0, w: st.width, h: st.height };
  if (!R) throw new Error('Deze laag is leeg.');
  const b = sel && (await selectionBounds(d, sel, signal));
  if (sel && !b) throw new Error('De selectie is leeg.');
  // wat de videokaart kan, wacht niet op de beeldmotor (die kan net aan het bewaren zijn)
  const job = gpuJob(d, params, st);
  if (job && !sel) return { tiles: await runGpu(d, l.tiles, st, job, onProgress, signal) };
  if (job && b) {
    // met een selectie: alleen de tegels die ze raakt
    const only = new Set(allTileKeys(st).filter((k) => {
      const [x, y] = parseKey(k);
      return sel!.tiles[k] !== undefined && x * TILE < b.x + b.w && (x + 1) * TILE > b.x && y * TILE < b.y + b.h && (y + 1) * TILE > b.y;
    }));
    const res = await runGpu(d, l.tiles, st, job, onProgress, signal, only);
    return { tiles: await fadeTiles(d, l.tiles, res, only, { tiles: sel!.tiles, fill: 0 }, 1, signal) };
  }
  const halo = await filterHalo(call, params, st);
  abort(signal);
  const tiles: Record<string, TileRef> = { ...l.tiles };
  const made: string[] = [];
  const put = (out: Pixels | null) => {
    if (!out) return;
    for (const [k, v] of Object.entries(scatterColor(d, out.px, out.rect))) {
      if (v === undefined) delete tiles[k];
      else {
        tiles[k] = v;
        if (typeof v === 'string') made.push(v);
      }
    }
  };
  const run = async (S: Region, area?: Region) => {
    const [px, mask] = await Promise.all([gatherColor(d, l.tiles, S, signal), sel ? gatherMask(d, sel.tiles, 0, S, signal) : null]);
    return runFilter(d, { rect: S, px }, params, mask, signal, st, { call, area });
  };
  if (halo === null) {
    if (b) {
      const x = Math.min(R.x, b.x), y = Math.min(R.y, b.y);
      R = cover(st, { x, y, w: Math.max(R.x + R.w, b.x + b.w) - x, h: Math.max(R.y + R.h, b.y + b.h) - y })!;
    }
    onProgress?.(0.2);
    put(await run(R));
    onProgress?.(0.9);
    return { tiles };
  }
  // Stroken: het filter ziet per strook alleen wat het nodig heeft, en met een selectie alleen het stuk
  // eromheen. Dat vraagt veel minder geheugen, en terwijl de motor rekent, wordt de volgende strook al
  // klaargezet en de vorige op de videokaart gezet.
  const down = (v: number) => Math.max(0, Math.floor(v / TILE) * TILE);
  const O = { x: down(R.x - halo), y: down(R.y - halo), x1: Math.min(st.width, Math.ceil((R.x + R.w + halo) / TILE) * TILE), y1: Math.min(st.height, Math.ceil((R.y + R.h + halo) / TILE) * TILE) };
  if (b) {
    const c = cover(st, b)!;
    O.x = Math.max(O.x, c.x);
    O.y = Math.max(O.y, c.y);
    O.x1 = Math.min(O.x1, c.x + c.w);
    O.y1 = Math.min(O.y1, c.y + c.h);
    if (O.x1 <= O.x || O.y1 <= O.y) return { tiles }; // de selectie raakt de laag niet
  }
  let rows = Math.max(2, Math.ceil(halo / TILE)) * TILE;
  if (O.y1 - O.y <= rows * 1.5) rows = O.y1 - O.y;
  const sx = Math.max(R.x, O.x - halo), sx1 = Math.min(R.x + R.w, O.x1 + halo);
  const bands: { area: Region; src: Region }[] = [];
  for (let y = O.y; y < O.y1; y += rows) {
    const h = Math.min(rows, O.y1 - y);
    const y0 = Math.max(R.y, y - halo), y1 = Math.min(R.y + R.h, y + h + halo);
    if (y1 > y0 && sx1 > sx) bands.push({ area: { x: O.x, y, w: O.x1 - O.x, h }, src: { x: sx, y: y0, w: sx1 - sx, h: y1 - y0 } });
  }
  try {
    const start = (i: number) => {
      const p = i < bands.length ? run(bands[i].src, bands[i].area) : null;
      p?.catch(() => undefined); // een fout komt hieronder boven, bij het wachten
      return p;
    };
    let now = start(0), next = start(1);
    for (let i = 0; now; i++) {
      const out = await now;
      now = next;
      next = start(i + 2);
      put(out);
      onProgress?.((i + 1) / (bands.length + 0.5));
    }
  } catch (e) {
    d.tiles.release(made);
    throw e;
  }
  return { tiles };
}

/** Filter toepassen op de actieve laag (op een slim object: als slim filter). */
export async function applyFilter(d: DocSession, params: FilterParams, name: string, onProgress?: (f: number) => void, signal?: AbortSignal, meta?: Pick<SmartFilter, 'spec' | 'values'>) {
  const l = activePixelLayer(d, params.filter);
  const patch = await filteredLayer(d, l, params, name, onProgress, signal, meta);
  d.commit(updateLayer(d.history.current, l.id, patch), name);
}

// ---------- slimme objecten ----------

/** Maakt van de actieve pixellaag een slim object (de pixels blijven bewaard als bron). */
export async function convertToSmart(d: DocSession, signal?: AbortSignal) {
  const l = activePixelLayer(d);
  if (l.smart) return;
  if (l.raw) throw new Error('Een RAW-laag blijft al altijd aan te passen in het RAW-venster. Rasteren of dupliceren kan wel.');
  const smart = await asSmart(d, l, signal);
  d.commit(updateLayer(d.history.current, l.id, { smart } as Partial<PixelLayer>), 'Omzetten naar slim object');
}

/** De laag als bron van een slim object, met de exacte begrenzing van de inhoud. */
export async function asSmart(d: DocSession, l: PixelLayer, signal?: AbortSignal): Promise<SmartObject> {
  const st = d.history.current;
  const R = regionAround(st, Object.keys(l.tiles), 0);
  if (!R) throw new Error('Deze laag is leeg.');
  // exacte begrenzing van de inhoud (alfa > 0)
  const px = await gatherColor(d, l.tiles, R, signal);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < R.h; y++) {
    let o = y * R.w * 4 + 3;
    for (let x = 0; x < R.w; x++, o += 4)
      if (px[o] & 0x7fff && !(px[o] & 0x8000)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  }
  if (x1 < x0) throw new Error('Deze laag is leeg.');
  return { tiles: l.tiles, bounds: { x: R.x + x0, y: R.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, transform: null, filters: [] };
}

/** Maakt van een slim object weer een gewone laag (de huidige pixels blijven, de bron verdwijnt). */
export function rasterize(d: DocSession) {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel' || !l.smart) return;
  d.commit(updateLayer(d.history.current, l.id, { smart: undefined, text: undefined, shape: undefined } as Partial<PixelLayer>), l.text ? 'Tekst rasteren' : l.shape ? 'Vorm rasteren' : 'Laag rasteren');
}

/** Slim filter aanpassen (aan/uit, nieuwe instellingen of weghalen) en de laag opnieuw berekenen. */
export async function updateSmartFilters(d: DocSession, layerId: string, change: (fs: SmartFilter[]) => SmartFilter[], label: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const f = find(d.history.current.layers, layerId);
  if (!f || f.layer.kind !== 'pixel' || !f.layer.smart) return;
  const smart: SmartObject = { ...f.layer.smart, filters: change(f.layer.smart.filters) };
  const tiles = await renderSmart(d, smart, onProgress, signal);
  d.commit(updateLayer(d.history.current, layerId, { smart, tiles } as Partial<PixelLayer>), label);
}

const FULL = (st: { width: number; height: number }) => Object.fromEntries(allTileKeys(st).map((k) => [k, { solid: 1 }]));

/** Het masker van een slim filter schilderen: het staat zolang als snelmasker in beeld. */
export function paintFilterMask(d: DocSession, layerId: string, f: SmartFilter) {
  const st = d.history.current;
  const tiles = !f.mask ? FULL(st) : f.mask.fill > 0 ? { ...Object.fromEntries(allTileKeys(st).map((k) => [k, { solid: f.mask!.fill }])), ...f.mask.tiles } : f.mask.tiles;
  d.commit({ ...st, quickMask: { tiles, filter: { layerId, filterId: f.id } }, selection: null, lastSelection: st.selection ?? st.lastSelection ?? null }, 'Filtermasker schilderen');
}

/** Klaar met schilderen: het snelmasker wordt het masker van het filter. */
export async function finishFilterMask(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const st = d.history.current, q = st.quickMask;
  if (!q?.filter) return;
  const { layerId, filterId } = q.filter;
  const l = find(st.layers, layerId)?.layer;
  if (!l || l.kind !== 'pixel' || !l.smart?.filters.some((x) => x.id === filterId)) {
    d.commit({ ...st, quickMask: null }, 'Filtermasker sluiten');
    return;
  }
  const smart: SmartObject = { ...l.smart, filters: l.smart.filters.map((x) => (x.id === filterId ? { ...x, mask: { tiles: q.tiles, fill: 0, enabled: true } } : x)) };
  const tiles = await renderSmart(d, smart, onProgress, signal);
  d.commit({ ...updateLayer(d.history.current, layerId, { smart, tiles } as Partial<PixelLayer>), quickMask: null }, 'Filtermasker');
}
