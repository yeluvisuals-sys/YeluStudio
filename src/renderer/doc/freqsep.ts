// Frequentiescheiding: een laag opsplitsen in een lage frequentie (kleur en licht, vervaagd)
// en een hoge frequentie (structuur, grijs rond 50 %, overvloeimodus lineair licht).
// Samen geven ze exact het origineel terug; de originele laag blijft verborgen bewaard.
import type { DocSession } from './session';
import { engine, gatherColor, regionAround, scatterColor, type Region } from './region';
import { find, insertLayer, newGroup, newPixelLayer, updateLayer, type TileRef } from '../../core/document';

export interface FreqSource {
  layerId: string;
  R: Region;
  data: Uint16Array;
}

/** Haalt de pixels van de actieve pixellaag op; null als er geen bruikbare laag is. */
export async function freqSource(d: DocSession, signal?: AbortSignal): Promise<FreqSource | null> {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') return null;
  const R = regionAround(d.history.current, Object.keys(l.tiles), 0);
  if (!R) return null;
  return { layerId: l.id, R, data: await gatherColor(d, l.tiles, R, signal) };
}

function present(t: Record<string, TileRef | undefined>): Record<string, TileRef> {
  const out: Record<string, TileRef> = {};
  for (const [k, v] of Object.entries(t)) if (v !== undefined) out[k] = v;
  return out;
}

/** Alleen de lage frequentie, om de straal te kiezen. */
export async function freqPreview(d: DocSession, src: FreqSource, radius: number, signal?: AbortSignal) {
  const low = await engine(d, 'blur_rgba', { w: src.R.w, h: src.R.h, sigma: radius }, src.data, signal);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return present(scatterColor(d, low, src.R));
}

/** Maakt de groep met beide lagen boven de originele laag, die verborgen wordt. */
export async function applyFreqSep(d: DocSession, src: FreqSource, radius: number, signal?: AbortSignal) {
  const { R } = src;
  const out = await engine(d, 'freq_sep', { w: R.w, h: R.h, sigma: radius }, src.data, signal);
  const n = R.w * R.h * 4;
  const low = present(scatterColor(d, out.subarray(0, n), R));
  const high = present(scatterColor(d, out.subarray(n, 2 * n), R));
  const st = d.history.current;
  const f = find(st.layers, src.layerId);
  if (!f) throw new Error('de laag bestaat niet meer');
  const lowL = newPixelLayer('Lage frequentie', low);
  const highL = { ...newPixelLayer('Hoge frequentie', high), blend: 'linearLight' as const };
  const g = newGroup(`Frequentiescheiding (${radius} px)`, [highL, lowL]);
  const hidden = updateLayer(st, src.layerId, { visible: false });
  const layers = insertLayer(hidden.layers, f.parent?.id ?? null, f.index, g);
  d.commit({ ...hidden, layers, activeLayerId: highL.id, editMask: false }, 'Frequentiescheiding');
}
