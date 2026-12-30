// Designstijlen op een laag zetten. De stijl is een slim filter: tekst blijft te typen en een foto blijft bewaard.
// Een foto die het beeld vult heeft geen rand voor een sticker of 3D-vorm; daarvan komt een uitgeknipte kopie,
// met de foto zelf verborgen eronder.
import { designName, familyOf, isDesign, styleOf, type DesignParams } from '../../core/design';
import { find, insertLayer, newAdjustLayer, newId, newPixelLayer, updateLayer, type AdjustLayer, type DocState, type Layer, type PixelLayer, type Selection, type SmartFilter, type SmartObject, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { subjectShape } from '../app/ai';
import { opaqueBounds } from './clipOps';
import { pixelsOf } from './compOps';
import { asSmart, renderSmart } from './filterOps';
import { gatherColor, gatherMask, regionAround, scatterColor } from './region';
import type { DocSession } from './session';
import { DEFAULT_TEXT_STYLE, drawText, loadTextFonts, makeTextLayer } from './textOps';

const stop = (s?: AbortSignal) => { if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError'); };
const clean = (t: Record<string, TileRef | undefined>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) as Record<string, TileRef>;

export const designFilter = (l: Layer | null | undefined): SmartFilter | null => (l?.kind === 'pixel' && l.smart?.filters.find((f) => isDesign(f.params as { filter?: unknown }))) || null;
export const designOf = (l: Layer | null | undefined): DesignParams | null => (designFilter(l)?.params as unknown as DesignParams) ?? null;

/** De laag waar een stijl op komt: de gekozen laag, of bij een aanpassingslaag de eerste laag met pixels eronder. */
export function designTarget(d: DocSession): PixelLayer | null {
  const st = d.state, f = find(st.layers, st.activeLayerId);
  if (f?.layer.kind === 'pixel') return f.layer;
  const from = f ? (f.parent?.kind === 'group' ? f.parent.children : st.layers) : st.layers;
  const next = from.slice(f ? f.index + (f.layer.kind === 'group' ? 0 : 1) : 0).find((l) => l.kind === 'pixel' && l.visible);
  return f?.layer.kind === 'group' ? null : ((next as PixelLayer | undefined) ?? null);
}

export interface PhotoShape { /** helemaal gevulde rechthoek: er valt iets uit te knippen */ photo: boolean; /** vult het document */ covers: boolean; /** overal dezelfde kleur, zoals de achtergrond van een nieuw document */ blank?: boolean }
const shapes = new WeakMap<Record<string, TileRef>, Promise<PhotoShape>>();

/** Is dit een gewone foto (rechthoekig, zonder doorzichtige delen)? Gemeten op een verkleinde versie. */
export function photoShape(d: DocSession, l: PixelLayer): Promise<PhotoShape> {
  if (l.text || l.shape) return Promise.resolve({ photo: false, covers: false });
  const tiles = designOf(l) ? l.smart!.tiles : l.tiles;
  let p = shapes.get(tiles);
  if (!p) {
    p = (async () => {
      const st = d.history.current, lod = Math.max(0, Math.min(4, Math.floor(Math.log2(Math.max(st.width, st.height) / 256)))), k = 2 ** lod;
      const R = { x: 0, y: 0, w: Math.ceil(st.width / k), h: Math.ceil(st.height / k) };
      const px = await gatherColor(d, tiles, R, undefined, lod), b = opaqueBounds(px, R);
      if (!b) return { photo: false, covers: false };
      // de buitenste rij kan door het verkleinen half doorzichtig zijn
      let n = 0, on = 0, same = true;
      const c = ((b.y + (b.h >> 1)) * R.w + b.x + (b.w >> 1)) * 4;
      for (let y = b.y + 1; y < b.y + b.h - 1; y++) for (let x = b.x + 1; x < b.x + b.w - 1; x++) { const o = (y * R.w + x) * 4; n++; if (px[o + 3] > 0x3b00) on++; if (same && (Math.abs(px[o] - px[c]) > 8 || Math.abs(px[o + 1] - px[c + 1]) > 8 || Math.abs(px[o + 2] - px[c + 2]) > 8)) same = false; }
      const area = (b.w * b.h) / (R.w * R.h);
      const photo = n > 0 && on / n > 0.995 && area > 0.02;
      return { photo: photo && !same, covers: area > 0.9, blank: photo && same && area > 0.9 };
    })();
    shapes.set(tiles, p);
    p.catch(() => shapes.delete(tiles));
  }
  return p;
}

const filterOf = (p: DesignParams, old?: SmartFilter | null, sel?: Selection | null): SmartFilter =>
  ({ ...(old ?? { id: newId('f') }), name: designName(p), enabled: true, params: structuredClone(p) as unknown as Record<string, unknown>, ...(sel && { mask: { tiles: sel.tiles, fill: 0, enabled: true } }) });

/** Kopie van de laag als slim object: maskers ingebakken, en met `cut` alleen dat stuk. */
async function copyFor(d: DocSession, l: PixelLayer, cut: Selection | null, signal?: AbortSignal): Promise<SmartObject> {
  const st = d.history.current;
  const bare = designFilter(l) ? { ...l, tiles: await renderSmart(d, { ...l.smart!, filters: l.smart!.filters.filter((f) => !isDesign(f.params as { filter?: unknown })) }, undefined, signal) } : l;
  const R = regionAround(st, Object.keys(bare.tiles), 0);
  if (!R) throw new Error('Deze laag is leeg.');
  const px = new Uint16Array(await pixelsOf(d, [{ ...bare, visible: true, clipped: false, opacity: 1, fillOpacity: undefined, blend: 'normal', blendIf: undefined, style: undefined } as Layer], R, undefined, signal));
  stop(signal);
  if (cut) {
    const m = await gatherMask(d, cut.tiles, 0, R, signal), one = toHalf(1);
    for (let i = 0, o = 3; i < m.length; i++, o += 4) {
      if (m[i] === one) continue;
      const a = fromHalf(m[i]);
      // een zweem van de AI-selectie telt niet mee als rand
      px[o] = a < 0.04 ? 0 : toHalf(fromHalf(px[o]) * a);
    }
  }
  const bounds = opaqueBounds(px, R);
  if (!bounds) throw new Error(cut ? 'In de selectie is op deze laag niets te zien.' : 'Deze laag is leeg.');
  return { tiles: clean(scatterColor(d, px, R)), bounds, transform: null, filters: [] };
}

/** De hele foto als plaatje op een achtergrond: iets kleiner, op papier een tikje gedraaid. */
function laid(st: { width: number; height: number }, b: SmartObject['bounds'], p: DesignParams): SmartObject['transform'] {
  const k = p.family === 'paper' ? 0.78 : 0.7, a = p.family === 'paper' && p.style !== 'instant' ? (-3 * Math.PI) / 180 : 0;
  const cx = st.width / 2, cy = st.height / 2, w = (b.w * k) / 2, h = (b.h * k) / 2;
  const at = (x: number, y: number): [number, number] => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
  return { quad: [at(-w, -h), at(w, -h), at(w, h), at(-w, h)] };
}

const BACK = 'Achtergrond bij stijl';
/** De egale achtergrond die bij een stijl hoort, vlak onder de laag. */
function backOf(st: DocState, id: string): AdjustLayer | null {
  const f = find(st.layers, id);
  if (!f) return null;
  const l = (f.parent?.kind === 'group' ? f.parent.children : st.layers)[f.index + 1];
  return l?.kind === 'adjust' && l.adjust.type === 'fillColor' && l.name.startsWith(BACK) ? l : null;
}
const colorOf = (l: AdjustLayer) => (l.adjust as { color: string }).color;
const bg = (p: DesignParams) => styleOf(p.family, p.style).bg;

/** Een andere stijl brengt haar eigen achtergrond mee, tenzij die zelf gekozen is. */
function followBack(st: DocState, id: string, old: DesignParams | null, now: DesignParams): DocState {
  const b = old && backOf(st, id);
  return b && colorOf(b).toLowerCase() === bg(old!) && bg(old!) !== bg(now) ? updateLayer(st, b.id, { adjust: { type: 'fillColor', color: bg(now) } } as Partial<AdjustLayer>) : st;
}

/** Zet de achtergrondkleur van de stijl vlak onder de laag. */
export function addBackdrop(d: DocSession, id: string) {
  const st = d.state, p = designOf(find(st.layers, id)?.layer);
  if (!p) return;
  const b = backOf(st, id);
  if (b) return d.commit(updateLayer(st, b.id, { adjust: { type: 'fillColor', color: bg(p) } } as Partial<AdjustLayer>), 'Achtergrond bij stijl');
  const f = find(st.layers, id)!;
  d.commit({ ...st, layers: insertLayer(st.layers, f.parent?.id ?? null, f.index + 1, newAdjustLayer(BACK, { type: 'fillColor', color: bg(p) })) }, 'Achtergrond bij stijl');
}

/** Bestaande stijl aanpassen. `merge` voegt opeenvolgende wijzigingen samen tot één stap; `done` = al berekend. */
export async function updateDesign(d: DocSession, id: string, p: DesignParams, o: { merge?: string; done?: Partial<PixelLayer> | null; progress?: (f: number) => void; signal?: AbortSignal } = {}) {
  const l = find(d.history.current.layers, id)?.layer, f = designFilter(l);
  if (!f || l?.kind !== 'pixel') return;
  const old = designOf(l);
  let patch = o.done;
  if (!patch) {
    const smart = { ...l.smart!, filters: l.smart!.filters.map((x) => (x.id === f.id ? filterOf(p, x) : x)) };
    patch = { smart, tiles: await renderSmart(d, smart, o.progress, o.signal) };
    stop(o.signal);
  }
  d.commit(followBack(updateLayer(d.history.current, id, patch), id, old, p), old?.style === p.style ? `${designName(p)} aanpassen` : `Stijl: ${designName(p)}`, o.merge);
}

export async function removeDesign(d: DocSession, id: string, signal?: AbortSignal) {
  const l = find(d.history.current.layers, id)?.layer, f = designFilter(l);
  if (!f || l?.kind !== 'pixel') return;
  const smart = { ...l.smart!, filters: l.smart!.filters.filter((x) => x.id !== f.id) };
  const tiles = await renderSmart(d, smart, undefined, signal);
  d.commit(updateLayer(d.history.current, id, { smart, tiles } as Partial<PixelLayer>), 'Stijl weghalen');
}

/**
 * Zet een stijl op de laag. Geeft de id van de laag met de stijl, of null als er geen onderwerp gevonden is.
 * `whole`: een foto niet uitknippen maar in haar geheel gebruiken.
 */
export async function applyDesign(d: DocSession, l: PixelLayer, p: DesignParams, o: { whole?: boolean; progress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<string | null> {
  const { signal } = o, st = d.history.current, sel = st.selection ?? null, label = `Stijl: ${designName(p)}`;
  if (!Object.keys(l.tiles).length && !l.smart) throw new Error('Deze laag is leeg. Kies een laag met tekst, een logo of een foto.');
  const shape = familyOf(p.family).shape, look = await photoShape(d, l), old = designFilter(l);
  const cutOut = shape && (!!sel || (look.photo && !(o.whole && !look.covers)));
  if (old && !cutOut) {
    await updateDesign(d, l.id, p, o);
    return l.id;
  }
  const quiet = { fillOpacity: undefined, ...(l.style && { style: { ...l.style, off: true } }) };
  const masked = !!(l.mask?.enabled && (l.mask.fill < 1 || Object.keys(l.mask.tiles).length)) || !!l.vectorMask;
  if (!cutOut && !masked && !l.raw) {
    const from = l.smart ?? (await asSmart(d, l, signal));
    const smart = { ...from, filters: [...from.filters, filterOf(p, null, sel)] };
    const tiles = await renderSmart(d, smart, o.progress, signal);
    stop(signal);
    d.commit({ ...updateLayer(d.history.current, l.id, { smart, tiles, ...quiet } as Partial<PixelLayer>), activeLayerId: l.id, editMask: false, ...(sel && { selection: null }) }, label);
    return l.id;
  }
  // een uitgeknipte kopie boven de laag
  let cut = shape ? sel : null;
  const whole = shape && !sel && look.photo && !!o.whole;
  if (cutOut && !cut && !whole) {
    cut = await subjectShape(d, (f) => o.progress?.(f * 0.7), signal ?? new AbortController().signal);
    if (!cut) return null;
  }
  const src = await copyFor(d, l, cut, signal);
  const smart: SmartObject = { ...src, transform: whole ? laid(st, src.bounds, p) : null, filters: [filterOf(p, null, shape ? null : sel)] };
  const tiles = await renderSmart(d, smart, (f) => o.progress?.(0.7 + f * 0.3), signal);
  stop(signal);
  const next: PixelLayer = { ...newPixelLayer(cut || whole ? `${l.name} ${designName(p).toLowerCase()}` : l.name, tiles), smart, opacity: l.opacity, blend: l.blend === 'passThrough' ? 'normal' : l.blend };
  const now = d.history.current, f = find(now.layers, l.id)!, parent = f.parent?.id ?? null;
  // neon staat het mooist op de foto zelf; al de rest vervangt haar
  const keep = p.family === 'neon' && cutOut && !whole;
  let layers = keep ? now.layers : updateLayer(now, l.id, { visible: false } as Partial<PixelLayer>).layers;
  if (cutOut && !keep && look.covers) layers = insertLayer(layers, parent, f.index, newAdjustLayer(BACK, { type: 'fillColor', color: bg(p) }));
  layers = insertLayer(layers, parent, f.index, next);
  d.commit({ ...now, layers, activeLayerId: next.id, selectedIds: undefined, editMask: false, ...(sel && { selection: null }) }, label);
  return next.id;
}

/** Een woord midden in beeld, meteen in deze stijl. */
export async function addDesignWord(d: DocSession, word: string, p: DesignParams, signal?: AbortSignal): Promise<string | null> {
  const st = d.history.current, base = { ...DEFAULT_TEXT_STYLE, font: 'Archivo Black', color: p.colors[0] ?? '#ff5a3c', align: 'center' as const, content: word.trim(), x: 0, y: 0, vertical: false };
  // eerst op proef, om de maat te kennen
  await loadTextFonts({ ...base, size: 100 });
  const raw = drawText({ ...base, size: 100, x: 4000, y: 4000 });
  if (!raw) return null;
  const size = Math.max(8, Math.round(100 * Math.min((st.width * 0.72) / raw.w, (st.height * 0.5) / raw.h))), k = size / 100;
  const l = await makeTextLayer(d, { ...base, size, x: st.width / 2 + (4000 - (raw.x + raw.w / 2)) * k, y: st.height / 2 + (4000 - (raw.y + raw.h / 2)) * k });
  if (!l) return null;
  const smart = { ...l.smart!, filters: [filterOf(p)] };
  const tiles = await renderSmart(d, smart, undefined, signal);
  stop(signal);
  const now = d.history.current, { parentId, index } = d.activeContext();
  d.commit({ ...now, layers: insertLayer(now.layers, parentId, index, { ...l, smart, tiles }), activeLayerId: l.id, selectedIds: undefined, editMask: false }, `Tekst: ${designName(p)}`);
  return l.id;
}

