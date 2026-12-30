// Kleine laagfuncties: solo, koppelen, kleurlabels, maskers verplaatsen en toepassen, laag als selectie,
// lagen naar een ander document, laagstijl naar losse lagen.
import type { DocSession } from './session';
import {
  assertNotSmart, find, flatList, insertLayer, mapLayer, moveLayer, newId, removeLayer, updateLayer,
  type DocState, type Layer, type LayerStyle, type Mask, type MaskTileRef, type PixelLayer, type SmartObject, type TileRef,
} from '../../core/document';
import type { SelectMode } from '../../core/selection';
import type { BlendMode } from '../../core/blend';
import { gatherColor, gatherMask, regionAround, scatterColor, scatterMask, wholeDoc, UNBOUNDED } from './region';
import { combine, setSelection } from './selectionOps';
import { mapSmart, mapVector, shiftPlane } from './layerOps';
import { pixelsOf } from './compOps';
import { renderSmart } from './filterOps';
import { FX_LIST, hasEffects, isMulti, type FxKey, canStyle } from './layerStyles';
import { opaqueBounds } from './clipOps';

/** Kleurlabels van lagen (Layer Color). */
export const LABELS: { id: string; nl: string; css: string }[] = [
  { id: 'red', nl: 'Rood', css: '#c0504a' },
  { id: 'orange', nl: 'Oranje', css: '#c98238' },
  { id: 'yellow', nl: 'Geel', css: '#bfa93a' },
  { id: 'green', nl: 'Groen', css: '#5f9a57' },
  { id: 'blue', nl: 'Blauw', css: '#4d7fb5' },
  { id: 'violet', nl: 'Paars', css: '#8765ad' },
  { id: 'gray', nl: 'Grijs', css: '#8a8a8a' },
];

// ---------- zichtbaarheid ----------

let solo: { doc: string; id: string; was: Map<string, boolean> } | null = null;

/** Alt+klik op het oog: alleen deze laag tonen; nog eens = terug zoals het was. */
export function soloLayer(d: DocSession, id: string) {
  const st = d.state;
  const keep = new Set<string>();
  const f = find(st.layers, id);
  if (!f) return;
  for (const l of flatList(st.layers)) if (l.id === id || isInside(st.layers, l.id, id) || isInside(st.layers, id, l.id)) keep.add(l.id);
  const others = flatList(st.layers).filter((l) => !keep.has(l.id));
  const back = solo && solo.doc === d.id && solo.id === id && others.every((l) => !l.visible) ? solo.was : null;
  let next = st;
  if (back) for (const [k, v] of back) next = updateLayer(next, k, { visible: v });
  else {
    const was = new Map(flatList(st.layers).map((l) => [l.id, l.visible]));
    for (const l of others) if (l.visible) next = updateLayer(next, l.id, { visible: false });
    for (const k of keep) if (!isInside(st.layers, k, id)) next = updateLayer(next, k, { visible: true });
    solo = { doc: d.id, id, was };
  }
  if (back) solo = null;
  d.commit(next, back ? 'Alle lagen terug tonen' : 'Alleen deze laag tonen');
}

/** Staat laag `id` in groep `inId`? */
function isInside(layers: Layer[], id: string, inId: string): boolean {
  const g = find(layers, inId)?.layer;
  return g?.kind === 'group' && id !== inId && flatList(g.children).some((l) => l.id === id);
}

// ---------- kiezen, koppelen en labels ----------

export function selectAllLayers(d: DocSession) {
  const ids = d.state.layers.map((l) => l.id);
  if (!ids.length) return;
  const active = ids.includes(d.state.activeLayerId!) ? d.state.activeLayerId! : ids[0];
  d.setUiState({ activeLayerId: active, selectedIds: ids.filter((i) => i !== active), editMask: false });
}

/** Alle lagen die aan een van deze vasthangen, samen met deze zelf. */
export function withLinked(layers: Layer[], ids: string[]): string[] {
  const links = new Set(ids.map((id) => find(layers, id)?.layer.link).filter(Boolean));
  if (!links.size) return ids;
  const all = flatList(layers).filter((l) => ids.includes(l.id) || (l.link && links.has(l.link))).map((l) => l.id);
  // zit de groep er al bij, dan verhuist de inhoud vanzelf
  return all.filter((id) => !all.some((o) => o !== id && isInside(layers, id, o)));
}

export function toggleLink(d: DocSession) {
  const ids = d.selectedLayerIds();
  const ls = ids.map((id) => find(d.state.layers, id)!.layer);
  const off = !!ls[0]?.link && ls.every((l) => l.link === ls[0].link);
  if (!off && ids.length < 2) throw new Error('Kies eerst twee of meer lagen (Ctrl+klik in het lagenpaneel).');
  const link = off ? undefined : newId('k');
  let next = d.state;
  for (const id of ids) next = updateLayer(next, id, { link });
  // een koppeling met maar één laag heeft geen zin
  const left = flatList(next.layers).filter((l) => l.link === ls[0].link);
  if (off && left.length === 1) next = updateLayer(next, left[0].id, { link: undefined });
  d.commit(next, off ? 'Koppeling opheffen' : 'Lagen koppelen');
}

export function setLabel(d: DocSession, label: string | undefined) {
  let next = d.state;
  for (const id of d.selectedLayerIds()) next = updateLayer(next, id, { label });
  d.commit(next, 'Kleurlabel');
}

// ---------- volgorde en verwijderen ----------

/** Meerdere lagen samen naar een andere plaats, in dezelfde volgorde. */
export function moveLayersTo(d: DocSession, ids: string[], parentId: string | null, index: number) {
  let s = d.state;
  if (parentId && ids.some((id) => id === parentId || isInside(s.layers, parentId, id))) return;
  // van onder naar boven invoegen boven een vast ankerpunt: de eerste laag eronder die niet meeverhuist
  const list = parentId ? (find(s.layers, parentId)?.layer as { children: Layer[] }).children : s.layers;
  const anchor = list.slice(index).find((l) => !ids.includes(l.id))?.id;
  for (const id of ids) {
    const now = parentId ? (find(s.layers, parentId)!.layer as { children: Layer[] }).children : s.layers;
    s = moveLayer(s, id, parentId, anchor ? now.findIndex((l) => l.id === anchor) : now.length);
  }
  if (s.layers !== d.state.layers) d.commit(s, ids.length > 1 ? `${ids.length} lagen verplaatsen in de lijst` : 'Laag verplaatsen in de lijst');
}

/** Helemaal vooraan of achteraan zetten, binnen de eigen groep. */
export function toEdge(d: DocSession, front: boolean) {
  const ids = d.selectedLayerIds();
  const f = ids.length ? find(d.state.layers, ids[0]) : null;
  if (f) moveLayersTo(d, ids.filter((id) => (find(d.state.layers, id)?.parent?.id ?? null) === (f.parent?.id ?? null)), f.parent?.id ?? null, front ? 0 : f.siblings.length);
}

export function deleteHidden(d: DocSession): number {
  const hidden: string[] = [];
  const visit = (ls: Layer[]) => ls.forEach((l) => (!l.visible ? hidden.push(l.id) : l.kind === 'group' && visit(l.children)));
  visit(d.state.layers);
  if (!hidden.length) return 0;
  let layers = d.state.layers;
  for (const id of hidden) layers = removeLayer(layers, id);
  const active = find(layers, d.state.activeLayerId) ? d.state.activeLayerId : (flatList(layers)[0]?.id ?? null);
  d.commit({ ...d.state, layers, activeLayerId: active, selectedIds: undefined, editMask: false }, 'Verborgen lagen verwijderen');
  return hidden.length;
}

// ---------- maskers ----------

/** Het masker van de ene laag naar de andere (of kopiëren). Een bestaand masker wordt vervangen. */
export function moveMaskTo(d: DocSession, from: string, to: string, copy: boolean) {
  const src = find(d.state.layers, from)?.layer;
  if (!src?.mask || from === to) return;
  let next = updateLayer(d.state, to, { mask: { ...src.mask } });
  if (!copy) next = updateLayer(next, from, { mask: null });
  d.commit({ ...next, activeLayerId: to, selectedIds: undefined, editMask: true }, copy ? 'Masker kopiëren' : 'Masker verplaatsen');
}

/** Het masker in de pixels bakken: wat verborgen was, is daarna weg. */
export async function applyMask(d: DocSession, signal?: AbortSignal) {
  const l = d.activeLayer;
  if (!l?.mask) throw new Error('Deze laag heeft geen masker.');
  if (l.kind !== 'pixel') throw new Error('Een masker toepassen kan alleen op een laag met pixels.');
  assertNotSmart(l);
  const st = d.history.current;
  const R = regionAround(st, Object.keys(l.tiles), 0);
  const alone = { ...l, visible: true, clipped: false, opacity: 1, fillOpacity: 1, blend: 'normal', style: undefined, blendIf: undefined, vectorMask: undefined } as Layer;
  const tiles = R ? clean(scatterColor(d, new Uint16Array(await pixelsOf(d, [alone], R, undefined, signal)), R)) : {};
  d.commit({ ...updateLayer(d.history.current, l.id, { tiles, mask: null, raw: undefined } as Partial<PixelLayer>), editMask: false }, 'Masker toepassen');
}

const clean = (t: Record<string, TileRef | undefined>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v)) as Record<string, TileRef>;

/** Ctrl+klik op een miniatuur: de vorm van de laag of haar masker als selectie. */
export async function layerToSelection(d: DocSession, id: string, what: 'layer' | 'mask', mode: SelectMode, signal?: AbortSignal) {
  const st = d.history.current;
  const l = find(st.layers, id)?.layer;
  if (!l) return;
  let tiles: Record<string, MaskTileRef> = {};
  if (what === 'mask') {
    if (!l.mask) return;
    const R = wholeDoc(st);
    tiles = scatterMask(d, await gatherMask(d, l.mask.tiles, l.mask.fill, R, signal), R);
  } else if (l.kind === 'adjust') throw new Error('Een aanpassingslaag heeft geen eigen vorm.');
  else {
    const R = l.kind === 'pixel' ? regionAround(st, Object.keys(l.tiles), 0) : wholeDoc(st);
    if (!R) throw new Error('Deze laag is leeg.');
    const px = l.kind === 'pixel' ? await gatherColor(d, l.tiles, R, signal) : new Uint16Array(await pixelsOf(d, [{ ...l, visible: true, clipped: false, mask: null } as Layer], R, undefined, signal));
    const a = new Uint16Array(R.w * R.h);
    for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
    tiles = scatterMask(d, a, R);
  }
  for (const [k, v] of Object.entries(tiles)) if (typeof v === 'object' && v.solid <= 0) delete tiles[k];
  if (!Object.keys(tiles).length) throw new Error('Er is niets om te selecteren: dit is leeg.');
  setSelection(d, await combine(d, st.selection ?? null, { tiles }, mode), what === 'mask' ? 'Masker als selectie' : 'Laag als selectie');
}

// ---------- naar een ander document ----------

/** Alle pixels van een tegelkaart in het andere document zetten, verschoven en in zijn werkruimte. */
async function carryColor(from: DocSession, to: DocSession, tiles: Record<string, TileRef>, dx: number, dy: number, free = false) {
  const a = free ? UNBOUNDED : from.history.current, b = free ? UNBOUNDED : to.history.current;
  const R = regionAround(a, Object.keys(tiles).filter((k) => tiles[k] !== undefined), 0);
  if (!R) return {};
  let px = await gatherColor(from, tiles, R);
  const s0 = from.history.current.space, s1 = to.history.current.space;
  if (s0 !== s1) px = new Uint16Array(await to.api.convertPixels(s0, s1, px.buffer as ArrayBuffer));
  const o = shiftPlane(b, px, R, dx, dy, 4);
  return o ? clean(scatterColor(to, o.px, o.T)) : {};
}

async function carryMask(from: DocSession, to: DocSession, m: Mask, dx: number, dy: number): Promise<Mask> {
  const st = from.history.current;
  const R = regionAround(st, Object.keys(m.tiles), 0);
  if (!R) return { ...m, tiles: {}, outside: undefined };
  const px = await gatherMask(from, m.tiles, m.fill, R);
  const o = shiftPlane(to.history.current, px, R, dx, dy, 1, m.fill);
  return { ...m, tiles: o ? scatterMask(to, o.px, o.T) : {}, outside: undefined };
}

/** Lagen met al hun instellingen klaarmaken voor een ander document. */
export async function carryLayer(from: DocSession, to: DocSession, l: Layer, dx: number, dy: number, keepRaw = false): Promise<Layer> {
  const move = (p: [number, number]): [number, number] => [p[0] + dx, p[1] + dy];
  const base = { ...l, id: newId(l.kind[0]), link: undefined, at: undefined, outside: undefined, mask: l.mask && (await carryMask(from, to, l.mask, dx, dy)), ...mapVector(l, move) } as Layer;
  if (base.kind === 'group') {
    const children: Layer[] = [];
    for (const c of base.children) children.push(await carryLayer(from, to, c, dx, dy, keepRaw));
    return { ...base, children, ...(base.artboard ? { artboard: { ...base.artboard, x: base.artboard.x + dx, y: base.artboard.y + dy } } : {}) };
  }
  if (base.kind === 'adjust') return base;
  if (!keepRaw) delete base.raw;
  if (!base.smart) return { ...base, tiles: await carryColor(from, to, base.tiles, dx, dy) };
  const s = base.smart;
  const filters = [];
  for (const f of s.filters) filters.push(f.mask ? { ...f, mask: await carryMask(from, to, f.mask, dx, dy) } : f);
  const own: SmartObject = { ...s, tiles: await carryColor(from, to, s.tiles, 0, 0, true), filters };
  const smart = dx || dy ? mapSmart(own, move) : own;
  // de hele foto van een ontwerp verhuist mee
  if (base.slot?.kind === 'photo' && base.slot.src) base.slot = { ...base.slot, src: { ...base.slot.src, tiles: await carryColor(from, to, base.slot.src.tiles, 0, 0, true) } };
  return { ...base, smart, tiles: await renderSmart(to, smart) };
}

/** De gekozen lagen naar een ander open document kopiëren, in het midden. */
export async function copyLayersTo(from: DocSession, to: DocSession, onProgress?: (f: number) => void) {
  const ids = from.selectedLayerIds(), a = from.state, b = to.state;
  const dx = Math.round((b.width - a.width) / 2), dy = Math.round((b.height - a.height) / 2);
  const out: Layer[] = [];
  for (const [i, id] of ids.entries()) {
    out.push(await carryLayer(from, to, find(a.layers, id)!.layer, dx, dy));
    onProgress?.((i + 1) / ids.length);
  }
  let layers = to.state.layers;
  out.forEach((l, i) => (layers = insertLayer(layers, null, i, l)));
  to.commit({ ...to.state, layers, activeLayerId: out[0].id, selectedIds: out.slice(1).map((l) => l.id), editMask: false }, out.length > 1 ? `${out.length} lagen uit "${a.title}"` : `Laag uit "${a.title}"`);
}

// ---------- laagstijl ----------

const BEHIND: FxKey[] = ['dropShadow', 'outerGlow'];

/** Elk effect van de laagstijl wordt een gewone laag: schaduw en gloed eronder, de rest geknipt erboven. */
export async function styleToLayers(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const f = find(d.history.current.layers, d.state.activeLayerId);
  const l = f?.layer;
  if (!f || !l || !canStyle(l) || !hasEffects(l.style)) throw new Error('Deze laag heeft geen laagstijl.');
  const style = l.style!;
  const todo: { key: FxKey; one: LayerStyle; blend: BlendMode }[] = [];
  // FX_LIST staat van boven naar onder, zoals de lagen
  for (const { id } of FX_LIST) {
    const list = [style[id], ...(isMulti(id) ? (style.more?.[id] ?? []) : [])] as ({ enabled: boolean; blend?: BlendMode } | undefined)[];
    for (const fx of list) if (fx?.enabled) todo.push({ key: id, blend: fx.blend ?? 'normal', one: { [id]: 'blend' in fx ? { ...fx, blend: 'normal' } : fx } });
  }
  const st = d.history.current, R = wholeDoc(st);
  const above: Layer[] = [], below: Layer[] = [];
  for (const [i, t] of todo.entries()) {
    const alone = { ...l, id: newId('l'), visible: true, clipped: false, opacity: 1, fillOpacity: 0, blend: 'normal', blendIf: undefined, style: t.one } as Layer;
    const px = new Uint16Array(await pixelsOf(d, [alone], R, undefined, signal));
    onProgress?.((i + 1) / todo.length);
    if (!opaqueBounds(px, R)) continue;
    // een lijn of reliëf buiten de laag mag niet weggeknipt worden
    const outside = t.key === 'stroke' || (t.key === 'bevel' && (style.bevel?.kind ?? 'inner') !== 'inner');
    const nl = FX_LIST.find((x) => x.id === t.key)!.nl;
    const made = { id: newId('l'), kind: 'pixel', name: `${nl} van ${l.name}`, visible: true, opacity: l.opacity, blend: t.blend, clipped: !BEHIND.includes(t.key) && !outside, mask: null, tiles: clean(scatterColor(d, px, R)) } as PixelLayer;
    (BEHIND.includes(t.key) ? below : above).push(made);
  }
  // geknipte lagen moeten vlak boven de laag staan, de andere daarboven
  above.sort((a, b) => Number(a.clipped) - Number(b.clipped));
  let layers = mapLayer(d.history.current.layers, l.id, (x) => ({ ...x, style: undefined }) as Layer);
  const at = f.index, parent = f.parent?.id ?? null;
  below.forEach((x, i) => (layers = insertLayer(layers, parent, at + 1 + i, x)));
  above.forEach((x, i) => (layers = insertLayer(layers, parent, at + i, x)));
  d.commit({ ...d.history.current, layers }, 'Laagstijl naar lagen');
}

/** De effecten met globale belichting in één stijl op deze hoek (en het reliëf op deze hoogte). */
export function lightStyle(s: LayerStyle, angle: number, altitude?: number): LayerStyle {
  const turn = <T extends { global?: boolean; angle: number }>(x: T): T => (x.global && x.angle !== angle ? { ...x, angle } : x);
  const out = { ...s };
  if (s.dropShadow) out.dropShadow = turn(s.dropShadow);
  if (s.innerShadow) out.innerShadow = turn(s.innerShadow);
  if (s.bevel) {
    out.bevel = turn(s.bevel);
    if (s.bevel.global && altitude !== undefined && s.bevel.altitude !== altitude) out.bevel = { ...out.bevel, altitude };
  }
  if (s.more) out.more = { ...s.more, ...(s.more.dropShadow && { dropShadow: s.more.dropShadow.map(turn) }), ...(s.more.innerShadow && { innerShadow: s.more.innerShadow.map(turn) }) };
  return out;
}

const lit = (s: LayerStyle) => [s.bevel, s.dropShadow, s.innerShadow, ...(s.more?.dropShadow ?? []), ...(s.more?.innerShadow ?? [])].find((x) => x?.enabled && x.global);

/** Na het wijzigen van een laagstijl: staat daar globale belichting aan, dan volgt de rest van het document. */
export function shareLight(st: DocState, style: LayerStyle | undefined): DocState {
  const angle = style && lit(style)?.angle;
  if (angle === undefined) return st;
  const altitude = style!.bevel?.enabled && style!.bevel.global ? style!.bevel.altitude : st.lightAltitude;
  let layers = st.layers;
  for (const l of flatList(st.layers)) {
    if (!l.style || !lit(l.style)) continue;
    const next = lightStyle(l.style, angle, altitude);
    if (JSON.stringify(next) !== JSON.stringify(l.style)) layers = mapLayer(layers, l.id, (x) => ({ ...x, style: next }) as Layer);
  }
  return { ...st, layers, lightAngle: angle, ...(altitude !== undefined && { lightAltitude: altitude }) };
}
