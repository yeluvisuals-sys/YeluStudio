// Hulp bij het bewerken van een laagstijl: effecten op volgorde lezen en zetten, het licht draaien,
// en een kant-en-klare stijl op lagen zetten.
import { find, mapLayer, type Layer, type LayerStyle } from '../../core/document';
import { scaleStyle } from '../../core/fxCompute';
import { canStyle, cleanStyle, defaultEffect, isMulti, type FxKey } from './layerStyles';
import { layerBounds } from './layerOps';
import { lightStyle } from './layerTools';
import type { DocSession } from './session';
import type { StylePreset } from './stylePresets';

/** Een effect met zijn instellingen, zonder te weten welk. */
export type AnyFx = Record<string, unknown> & { enabled: boolean };

export interface StyleLive {
  docId: string;
  layerId: string;
  style: LayerStyle;
  /** het gekozen effect; null = alleen het licht en de schaduwen */
  sel: { k: FxKey; i: number } | null;
  change: (fn: (s: LayerStyle) => LayerStyle) => void;
}

/** Alle effecten van een soort, het bovenste eerst. */
export function fxList(s: LayerStyle | undefined, k: FxKey): AnyFx[] {
  if (!s?.[k]) return [];
  return [s[k], ...(isMulti(k) ? (s.more?.[k] ?? []) : [])] as unknown as AnyFx[];
}
export const getFx = (s: LayerStyle | undefined, k: FxKey, i: number): AnyFx | undefined => fxList(s, k)[i];

export function setFxList(s: LayerStyle, k: FxKey, list: AnyFx[]): LayerStyle {
  const { [k]: _one, more, ...rest } = s;
  const others = { ...more } as Record<string, unknown>;
  delete others[k];
  if (list.length > 1) others[k] = list.slice(1);
  return { ...rest, ...(list.length ? { [k]: list[0] } : {}), ...(Object.keys(others).length ? { more: others } : {}) } as LayerStyle;
}
export function putFx(s: LayerStyle, k: FxKey, i: number, v: AnyFx): LayerStyle {
  const list = [...fxList(s, k)];
  list[Math.min(i, list.length)] = v;
  return setFxList(s, k, list);
}
/** Waarden van één effect wijzigen; bestaat het nog niet, dan begint het met de standaardwaarden. */
export const patchFx = (s: LayerStyle, k: FxKey, i: number, p: Record<string, unknown>): LayerStyle => putFx(s, k, i, { ...(getFx(s, k, i) ?? (defaultEffect(k) as unknown as AnyFx)), ...p });

/** De hoek (en hoogte) van een effect; met globale belichting draait alles mee wat dat licht volgt. */
export function aimFx(s: LayerStyle, k: FxKey, i: number, angle: number, altitude?: number): LayerStyle {
  const n = patchFx(s, k, i, { angle, ...(altitude !== undefined && k === 'bevel' ? { altitude } : {}) });
  return getFx(n, k, i)!.global ? lightStyle(n, angle, altitude) : n;
}

export const turn = (a: number) => {
  const r = Math.round(((((a + 180) % 360) + 360) % 360) - 180);
  return r === -180 ? 180 : r;
};

/** Effecten naar een andere laag slepen: alles, of één effect. Met `copy` blijven ze ook op de eerste laag. */
export function moveStyle(d: DocSession, from: string, to: string, fx: 'all' | { k: FxKey; i: number }, copy: boolean) {
  const st = d.history.current, a = find(st.layers, from)?.layer, b = find(st.layers, to)?.layer;
  if (!a?.style || !canStyle(b) || from === to) return;
  let mine: LayerStyle | undefined, theirs: LayerStyle | undefined;
  if (fx === 'all') theirs = a.style;
  else {
    const e = getFx(a.style, fx.k, fx.i)!;
    theirs = setFxList(b.style ?? {}, fx.k, isMulti(fx.k) ? [e, ...fxList(b.style, fx.k)] : [e]);
    mine = cleanStyle(setFxList(a.style, fx.k, fxList(a.style, fx.k).filter((_, i) => i !== fx.i)), true);
  }
  let layers = mapLayer(st.layers, to, (l) => ({ ...l, style: theirs }) as Layer);
  if (!copy) layers = mapLayer(layers, from, (l) => ({ ...l, style: mine }) as Layer);
  d.commit({ ...st, layers }, copy ? 'Laagstijl kopiëren' : 'Laagstijl verplaatsen');
}

// ---------- stijlen met één klik ----------

/** Op een laag van deze hoogte (kleinste zijde, in pixels) zijn de meegeleverde stijlen ontworpen. */
export const STYLE_REF = 400;

/** De maat waarmee een stijl meeschaalt; null als dat niet te meten valt. */
export async function styleSize(d: DocSession, l: Layer): Promise<number | null> {
  const b = await layerBounds(d, l);
  return b ? Math.max(1, Math.min(b.w, b.h)) : null;
}

export function fitPreset(p: StylePreset, size: number | null, fit: boolean): LayerStyle {
  const ref = p.id.startsWith('b:') ? STYLE_REF : p.ref;
  const k = fit && ref && size ? Math.min(12, Math.max(0.05, size / ref)) : 1;
  const s = scaleStyle(p.style, k);
  if (k === 1) return structuredClone(s);
  // nette getallen in het venster
  const tidy = (e: any): any => {
    if (!e || typeof e !== 'object') return e;
    if (Array.isArray(e)) return e.map(tidy);
    const o = { ...e };
    for (const f of ['distance', 'size', 'soften']) if (typeof o[f] === 'number') o[f] = o[f] < 10 ? Math.round(o[f] * 10) / 10 : Math.round(o[f]);
    if (typeof o.scale === 'number') o.scale = Math.max(1, Math.round(o.scale));
    if (o.more) o.more = tidy(o.more);
    return o;
  };
  return Object.fromEntries(Object.entries(structuredClone(s)).map(([k2, v]) => [k2, k2 === 'more' ? Object.fromEntries(Object.entries(v as object).map(([a, l]) => [a, tidy(l)])) : tidy(v)])) as LayerStyle;
}

/** Zet een stijl op alle gekozen lagen, als één stap. Geeft het aantal lagen terug. */
export async function applyPreset(d: DocSession, p: StylePreset, fit: boolean): Promise<number> {
  const ids = d.selectedLayerIds().filter((id) => canStyle(find(d.history.current.layers, id)?.layer));
  const made: [string, LayerStyle | undefined][] = [];
  for (const id of ids) made.push([id, cleanStyle(fitPreset(p, await styleSize(d, find(d.history.current.layers, id)!.layer), fit))]);
  let st = d.history.current;
  for (const [id, style] of made) st = { ...st, layers: mapLayer(st.layers, id, (l) => ({ ...l, style, fillOpacity: p.fillOpacity !== undefined && p.fillOpacity < 1 ? p.fillOpacity : undefined }) as Layer) };
  if (made.length) d.commit(st, `Stijl: ${p.name}`);
  return made.length;
}
