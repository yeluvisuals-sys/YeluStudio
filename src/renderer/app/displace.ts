// De kaart voor het filter Verplaatsen (Displace): uit het beeld onder de laag of uit een bestand.
import type { DocSession } from '../doc/session';
import { compile } from '../gpu/compositor';
import { find, type Layer, type SmartFilter } from '../../core/document';
import { fromHalf } from '../../core/half';
import { applyFilter } from '../doc/filterOps';
import { FILTER_BY_ID, packMap } from './filters';

export type FilterValues = NonNullable<SmartFilter['values']>;
const MAX = 1024;

function b64(b: Uint8Array) {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Alleen wat onder de laag ligt: de laag zelf en alles erboven verborgen. */
export function hideFrom(layers: Layer[], id: string): Layer[] {
  const i = layers.findIndex((l) => l.id === id || (l.kind === 'group' && !!find(l.children, id)));
  if (i < 0) return layers;
  return layers.map((l, j) => {
    if (j > i) return l;
    if (j === i && l.kind === 'group' && l.id !== id) return { ...l, children: hideFrom(l.children, id) };
    return { ...l, visible: false };
  });
}

/** Helderheid van het beeld onder de laag; ligt er niets onder, dan van de foto zelf. */
export async function mapFromBelow(d: DocSession, layerId: string): Promise<string> {
  const st = d.history.current;
  await d.fx.ensure(st.layers);
  const f = find(st.layers, layerId);
  const under = !f || !!f.parent || f.siblings.slice(f.index + 1).some((l) => l.visible);
  const s = under ? { ...st, layers: hideFrom(st.layers, layerId) } : st;
  const img = await d.compositor.thumbnail(s, compile(s, { fx: d.fx }), MAX, 'displace');
  if (!img) throw new Error('het beeld is nog niet klaar, probeer het opnieuw');
  const out = new Uint8Array(img.width * img.height * 2);
  for (let i = 0, o = 0; o < out.length; i += 4, o += 2) out[o] = out[o + 1] = Math.round(0.3 * img.data[i] + 0.59 * img.data[i + 1] + 0.11 * img.data[i + 2]);
  return packMap({ w: img.width, h: img.height, scale: st.width / img.width, data: b64(out), name: '' });
}

/** Kaart uit een afbeelding: rood = horizontaal, groen = verticaal (een grijze foto stuurt beide). */
export async function mapFromFile(path: string): Promise<string> {
  const img = await window.yelu.decodeImage(path, 'srgb');
  const { width: W, height: H } = img.info;
  const px = new Uint16Array(img.pixels);
  const scale = Math.max(1, W / MAX, H / MAX);
  const w = Math.max(1, Math.round(W / scale)), h = Math.max(1, Math.round(H / scale));
  const out = new Uint8Array(w * h * 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * W) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * W) / w));
      const y0 = Math.floor((y * H) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * H) / h));
      let r = 0, g = 0, c = 0;
      for (let b = y0; b < y1; b++)
        for (let a = x0; a < x1; a++, c++) {
          const o = (b * W + a) * 4;
          r += fromHalf(px[o]);
          g += fromHalf(px[o + 1]);
        }
      const o = (y * w + x) * 2;
      out[o] = Math.round(Math.min(1, Math.max(0, r / c)) * 255);
      out[o + 1] = Math.round(Math.min(1, Math.max(0, g / c)) * 255);
    }
  return packMap({ w, h, scale, data: b64(out), name: img.name });
}

/** Vult de waarden aan met wat pas bij het uitvoeren bekend is (de kaart uit het beeld eronder). */
export async function prepareValues(d: DocSession, id: string, v: FilterValues, layerId = d.activeLayer?.id ?? ''): Promise<FilterValues> {
  return id === 'displace' && v.source === 'below' ? { ...v, map: await mapFromBelow(d, layerId) } : v;
}

/** Waarden om te onthouden of op te nemen: zonder de kaart die bij één foto hoort. */
export const portable = (id: string, v: FilterValues): FilterValues => (id === 'displace' && v.source === 'below' ? { ...v, map: '' } : v);

/** Een filter uit de lijst toepassen op de actieve laag. */
export async function applySpec(d: DocSession, id: string, values: FilterValues, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const spec = FILTER_BY_ID[id];
  const v = await prepareValues(d, id, values);
  await applyFilter(d, spec.build(v), spec.nl, onProgress, signal, { spec: id, values: v });
}
