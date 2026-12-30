// Afbeelding toepassen (Apply Image) en berekeningen (Calculations): een laag, kanaal of ander document
// mengen met de actieve laag, een masker of een nieuw kanaal. Het mengen zelf doet de videokaart, met
// precies dezelfde overvloeimodi als in het lagenpaneel.
import { DocSession } from './session';
import { compile } from '../gpu/compositor';
import { find, flatList, newId, newPixelLayer, updateLayer, type Layer, type Mask, type MaskTileRef, type PixelLayer, type TileRef, SMART_MSG } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { toHalf } from '../../core/half';
import { gatherColor, gatherMask, scatterColor, scatterMask, wholeDoc } from './region';
import { halfTable } from './transformOps';

export type SourceChannel = 'rgb' | 'gray' | 'r' | 'g' | 'b' | 'alpha' | 'mask' | 'selection' | `c:${string}`;
export interface ImageSource {
  docId: string;
  /** null = het samengevoegde beeld */
  layerId: string | null;
  channel: SourceChannel;
  invert: boolean;
}
export interface MathOptions {
  /** 'add' en 'sub' rekenen met schaal en verschuiving */
  blend: BlendMode | 'add' | 'sub';
  opacity: number;
  scale: number;
  offset: number;
  mask: ImageSource | null;
}
export interface ApplyOptions extends MathOptions {
  source: ImageSource;
  keepAlpha: boolean;
}

export const CHANNEL_NL: Record<string, [string, string]> = { rgb: ['RGB', 'RGB'], gray: ['Helderheid', 'Gray'], r: ['Rood', 'Red'], g: ['Groen', 'Green'], b: ['Blauw', 'Blue'], alpha: ['Transparantie', 'Transparency'], mask: ['Laagmasker', 'Layer Mask'], selection: ['Selectie', 'Selection'] };

/** Welke kanalen een bron heeft. */
export function channelsOf(d: DocSession, layerId: string | null, single: boolean): { id: SourceChannel; nl: string; en: string }[] {
  const st = d.history.current;
  const l = layerId ? find(st.layers, layerId)?.layer : null;
  const ids: SourceChannel[] = [...(single ? [] : (['rgb'] as const)), 'gray', 'r', 'g', 'b', ...(l ? (['alpha'] as const) : []), ...(l?.mask ? (['mask'] as const) : []), ...(st.selection ? (['selection'] as const) : [])];
  return [...ids.map((id) => ({ id, nl: CHANNEL_NL[id][0], en: CHANNEL_NL[id][1] })), ...(st.channels ?? []).map((c) => ({ id: `c:${c.id}` as const, nl: c.name, en: 'Alpha Channel' }))];
}
/** Lagen met eigen pixels, van boven naar onder. */
export const sourceLayers = (d: DocSession) => flatList(d.history.current.layers).filter((l): l is PixelLayer => l.kind === 'pixel' && Object.keys(l.tiles).length > 0);

const stop = (s?: AbortSignal) => {
  if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

/** De bron als RGBA (half floats), in de werkruimte van `to`; één kanaal wordt grijs. */
async function sourcePixels(docs: DocSession[], s: ImageSource, to: DocSession, signal?: AbortSignal): Promise<Uint16Array> {
  const d = docs.find((x) => x.id === s.docId);
  if (!d) throw new Error('Het brondocument is niet meer open.');
  const st = d.history.current, R = wholeDoc(st);
  const l = s.layerId ? find(st.layers, s.layerId)?.layer : null;
  if (s.layerId && !l) throw new Error('De bronlaag bestaat niet meer.');
  const one = toHalf(1), H = halfTable();
  const channel = s.channel;
  let px: Uint16Array;
  if (channel === 'mask' || channel === 'selection' || channel.startsWith('c:')) {
    const tiles: Record<string, MaskTileRef> | undefined = channel === 'mask' ? l?.mask?.tiles : channel === 'selection' ? st.selection?.tiles : st.channels?.find((c) => `c:${c.id}` === channel)?.tiles;
    if (!tiles) throw new Error('Dit kanaal bestaat niet meer.');
    const m = await gatherMask(d, tiles, channel === 'mask' ? l!.mask!.fill : 0, R, signal);
    px = new Uint16Array(m.length * 4);
    for (let i = 0, o = 0; i < m.length; i++, o += 4) {
      px[o] = px[o + 1] = px[o + 2] = m[i];
      px[o + 3] = one;
    }
  } else {
    px = l ? await gatherColor(d, (l as PixelLayer).tiles, R, signal) : new Uint16Array(await d.compositePixels(undefined, signal));
    if (channel === 'rgb') {
      const space = to.history.current.space;
      if (st.space !== space) px = new Uint16Array(await d.api.convertPixels(st.space, space, px.buffer as ArrayBuffer));
    } else {
      const c = { r: 0, g: 1, b: 2, alpha: 3, gray: -1 }[channel as 'r'];
      for (let o = 0; o < px.length; o += 4) {
        const v = c >= 0 ? px[o + c] : toHalf(0.2126 * H[px[o]] + 0.7152 * H[px[o + 1]] + 0.0722 * H[px[o + 2]]);
        px[o] = px[o + 1] = px[o + 2] = v;
        if (channel === 'alpha') px[o + 3] = one;
      }
    }
  }
  if (s.invert) for (let o = 0; o < px.length; o += 4) for (let c = 0; c < 3; c++) px[o + c] = toHalf(1 - Math.min(1, Math.max(0, H[px[o + c]])));
  stop(signal);
  return px;
}

/** Mengt `top` over `base` op de videokaart; geeft de pixels van het hele document. */
async function blend(docs: DocSession[], d: DocSession, top: Uint16Array, base: { px: Uint16Array; tiles?: Record<string, TileRef> }, o: MathOptions, keepAlpha: boolean, limit: boolean, signal?: AbortSignal): Promise<Uint16Array> {
  const st = d.history.current, R = wholeDoc(st), H = halfTable();
  const made: string[] = [];
  const own = <T,>(t: Record<string, T>) => {
    for (const v of Object.values(t)) if (typeof v === 'string') made.push(v);
    return t;
  };
  const colour = (px: Uint16Array) => own(Object.fromEntries(Object.entries(scatterColor(d, px, R)).filter(([, v]) => v)) as Record<string, TileRef>);
  try {
    if (o.blend === 'add' || o.blend === 'sub') {
      const k = o.blend === 'add' ? 1 : -1;
      for (let i = 0; i < top.length; i += 4) for (let c = 0; c < 3; c++) top[i + c] = toHalf(Math.min(1, Math.max(0, (H[base.px[i + c]] + k * H[top[i + c]]) / o.scale + o.offset / 255)));
    }
    let mask: Mask | null = null;
    const sel = limit ? st.selection : null;
    if (o.mask || sel) {
      const m = new Uint16Array(R.w * R.h).fill(toHalf(1));
      if (o.mask) {
        const px = await sourcePixels(docs, o.mask, d, signal);
        for (let i = 0; i < m.length; i++) m[i] = toHalf(H[px[i * 4]] * H[px[i * 4 + 3]]);
      }
      if (sel) {
        const s = await gatherMask(d, sel.tiles, 0, R, signal);
        for (let i = 0; i < m.length; i++) m[i] = toHalf(H[m[i]] * H[s[i]]);
      }
      mask = { tiles: own(scatterMask(d, m, R)), fill: 1, enabled: true };
    }
    const layers: Layer[] = [
      { ...newPixelLayer('bron', colour(top)), blend: o.blend === 'add' || o.blend === 'sub' ? 'normal' : o.blend, opacity: o.opacity, mask, clipped: keepAlpha },
      newPixelLayer('doel', base.tiles ?? colour(base.px)),
    ];
    const tmp = { ...st, layers, selection: null };
    return new Uint16Array(await d.compositor.readComposite(tmp, compile(tmp), undefined, signal));
  } finally {
    d.tiles.release(made);
  }
}

const toMask = (d: DocSession, px: Uint16Array) => {
  const m = new Uint16Array(px.length / 4);
  for (let i = 0; i < m.length; i++) m[i] = px[i * 4];
  return scatterMask(d, m, wholeDoc(d.history.current));
};
const grayOf = (m: Uint16Array) => {
  const one = toHalf(1);
  const px = new Uint16Array(m.length * 4);
  for (let i = 0, o = 0; i < m.length; i++, o += 4) {
    px[o] = px[o + 1] = px[o + 2] = m[i];
    px[o + 3] = one;
  }
  return px;
};

/** Of de bewerking naar het laagmasker gaat in plaats van naar de pixels. */
export const onMask = (d: DocSession) => !!(d.history.current.editMask && find(d.history.current.layers, d.history.current.activeLayerId)?.layer.mask);

/** De nieuwe tegels van de laag (of haar masker), nog niet vastgelegd. */
export async function applyImage(docs: DocSession[], d: DocSession, layerId: string, o: ApplyOptions, signal?: AbortSignal): Promise<Partial<PixelLayer>> {
  const st = d.history.current, R = wholeDoc(st);
  const l = find(st.layers, layerId)?.layer;
  if (!l) throw new Error('De laag bestaat niet meer.');
  const top = await sourcePixels(docs, o.source, d, signal);
  if (onMask(d) && l.mask) {
    const px = grayOf(await gatherMask(d, l.mask.tiles, l.mask.fill, R, signal));
    return { mask: { ...l.mask, tiles: toMask(d, await blend(docs, d, top, { px }, o, true, true, signal)) } };
  }
  if (l.kind !== 'pixel') throw new Error('Kies een pixellaag, of klik op een laagmasker.');
  if (l.smart) throw new Error(SMART_MSG);
  const px = o.blend === 'add' || o.blend === 'sub' ? await gatherColor(d, l.tiles, R, signal) : new Uint16Array(0);
  const out = await blend(docs, d, top, { px, tiles: l.tiles }, o, o.keepAlpha && Object.keys(l.tiles).length > 0, true, signal);
  return { tiles: Object.fromEntries(Object.entries(scatterColor(d, out, R)).filter(([, v]) => v)) as Record<string, TileRef> };
}

/** Bron 1 over bron 2, als één grijs kanaal (RGBA-pixels, rood telt). */
export async function calculate(docs: DocSession[], d: DocSession, a: ImageSource, b: ImageSource, o: MathOptions, signal?: AbortSignal): Promise<Uint16Array> {
  const top = await sourcePixels(docs, a, d, signal);
  const px = await sourcePixels(docs, b, d, signal);
  return blend(docs, d, top, { px }, o, false, false, signal);
}

export type CalcResult = 'channel' | 'selection' | 'mask' | 'document';

export async function storeCalculation(d: DocSession, px: Uint16Array, as: CalcResult): Promise<DocSession | null> {
  const st = d.history.current;
  if (as === 'document') {
    const c = await DocSession.fromLayers(d.gpu, d.api, { title: `${st.title} (berekening)`, width: st.width, height: st.height, space: st.space }, [{ name: 'Berekening', pixels: px.slice().buffer as ArrayBuffer }], 'Berekening');
    return c;
  }
  const tiles = toMask(d, px);
  if (as === 'channel') {
    const list = st.channels ?? [];
    d.commit({ ...st, channels: [...list, { id: newId('c'), name: `Berekening ${list.length + 1}`, tiles }] }, 'Berekening naar kanaal');
  } else if (as === 'selection') d.commit({ ...st, selection: { tiles }, lastSelection: st.selection ?? st.lastSelection ?? null }, 'Berekening naar selectie');
  else {
    const l = find(st.layers, st.activeLayerId)?.layer;
    if (!l) throw new Error('Kies eerst een laag.');
    d.commit({ ...updateLayer(st, l.id, { mask: { tiles, fill: 1, enabled: true } }), editMask: true }, 'Berekening naar laagmasker');
  }
  return null;
}
