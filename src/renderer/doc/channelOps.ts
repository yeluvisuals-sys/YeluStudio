// Kanalen: een kleurkanaal (of de helderheid) als selectie laden, en selecties bewaren als alfakanaal.
import { newId } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import type { DocSession } from './session';
import { scatterMask } from './region';
import { setSelection } from './selectionOps';

const NAMES = ['RGB (helderheid)', 'Rood', 'Groen', 'Blauw'];

/** 0 = helderheid (RGB), 1 rood, 2 groen, 3 blauw. */
export async function channelToSelection(d: DocSession, ch: number, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const px = new Uint16Array(await d.compositePixels((f) => onProgress?.(f * 0.8), signal));
  const out = new Uint16Array(W * H);
  const T = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) T[i] = fromHalf(i);
  for (let i = 0, o = 0; o < out.length; i += 4, o++) {
    const r = T[px[i]], g = T[px[i + 1]], b = T[px[i + 2]], a = T[px[i + 3]];
    const v = ch === 1 ? r : ch === 2 ? g : ch === 3 ? b : 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[o] = toHalf(Math.min(1, Math.max(0, v)) * Math.min(1, Math.max(0, a)));
  }
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const tiles = scatterMask(d, out, { x: 0, y: 0, w: W, h: H });
  setSelection(d, { tiles }, `Kanaal laden: ${NAMES[ch]}`);
}

export function saveSelectionAsChannel(d: DocSession) {
  const st = d.history.current;
  if (!st.selection) return false;
  const list = st.channels ?? [];
  const name = `Alfa ${list.length + 1}`;
  d.commit({ ...st, channels: [...list, { id: newId('c'), name, tiles: st.selection.tiles }] }, 'Selectie bewaren');
  return true;
}

export function loadChannel(d: DocSession, id: string) {
  const c = d.history.current.channels?.find((x) => x.id === id);
  if (c) setSelection(d, { tiles: c.tiles }, `Kanaal laden: ${c.name}`);
}

export function deleteChannel(d: DocSession, id: string) {
  const st = d.history.current;
  d.commit({ ...st, channels: (st.channels ?? []).filter((x) => x.id !== id) }, 'Kanaal verwijderen');
}

export function renameChannel(d: DocSession, id: string, name: string) {
  const st = d.history.current;
  d.commit({ ...st, channels: (st.channels ?? []).map((x) => (x.id === id ? { ...x, name } : x)) }, 'Kanaal hernoemen');
}
