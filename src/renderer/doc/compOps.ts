// Laagcomposities toepassen en beheren. Toepassen is één geschiedenisstap, ook met verschoven lagen.
import type { DocSession } from './session';
import { compile } from '../gpu/compositor';
import { find, mapLayer, tileIds, type DocState, type Layer } from '../../core/document';
import { applyCompProps, captureComp, compMoves, type CompParts, type LayerComp } from '../../core/comps';
import { shiftLayer } from './layerOps';

/** Alle lagen zoals in de compositie (nog niet vastgelegd). */
export async function compLayers(d: DocSession, c: LayerComp, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<Layer[]> {
  const st = d.history.current;
  let layers = applyCompProps(st.layers, c);
  const moves = [...compMoves(st.layers, c)];
  for (const [i, [id, [dx, dy]]] of moves.entries()) {
    const n = await shiftLayer(d, find(layers, id)!.layer, dx, dy, signal);
    layers = mapLayer(layers, id, () => n);
    onProgress?.((i + 1) / moves.length);
  }
  return layers;
}

const list = (st: DocState) => st.comps ?? [];
const put = (d: DocSession, comps: LayerComp[], label: string) => d.commit({ ...d.history.current, comps }, label);

export function addComp(d: DocSession, parts: CompParts) {
  const st = d.history.current;
  let n = list(st).length + 1;
  while (list(st).some((c) => c.name === `Compositie ${n}`)) n++;
  put(d, [...list(st), captureComp(st.layers, `Compositie ${n}`, parts)], 'Laagcompositie maken');
}
export function updateComp(d: DocSession, id: string) {
  const st = d.history.current;
  put(d, list(st).map((c) => (c.id === id ? captureComp(st.layers, c.name, c.parts, c.id) : c)), 'Laagcompositie bijwerken');
}
export function patchComp(d: DocSession, id: string, patch: Partial<Pick<LayerComp, 'name' | 'parts'>>, label: string) {
  put(d, list(d.history.current).map((c) => (c.id === id ? { ...c, ...patch } : c)), label);
}
export function deleteComp(d: DocSession, id: string) {
  put(d, list(d.history.current).filter((c) => c.id !== id), 'Laagcompositie verwijderen');
}
export async function applyComp(d: DocSession, id: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const c = list(d.history.current).find((x) => x.id === id);
  if (!c) return;
  const layers = await compLayers(d, c, onProgress, signal);
  if (layers !== d.history.current.layers) d.commit({ ...d.history.current, layers }, `Compositie: ${c.name}`, undefined, 'move');
}

/** Het samengestelde beeld van andere lagen dan de huidige (bv. een compositie), zonder het document te wijzigen. */
export async function pixelsOf(d: DocSession, layers: Layer[], region?: { x: number; y: number; w: number; h: number }, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const cur = d.history.current;
  const st = { ...cur, layers, selection: null };
  try {
    await d.fx.ensure(layers);
    return await d.compositor.readComposite(st, compile(st, { fx: d.fx }), onProgress, signal, region);
  } finally {
    // tegels die alleen voor dit beeld gemaakt zijn
    const own = tileIds(cur);
    d.tiles.release([...tileIds(st)].filter((t) => !own.has(t)));
  }
}
