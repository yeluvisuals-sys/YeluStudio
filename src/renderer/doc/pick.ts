// Welke lagen staan er onder een punt van de foto? Voor kiezen met Ctrl+klik en het rechtsklikmenu.
import { TILE, tileKey, walk, type Layer, type PixelLayer } from '../../core/document';
import { fromHalf } from '../../core/half';
import type { DocSession } from './session';

/** Zichtbare lagen met pixels op dit punt, van boven naar onder. */
export async function layersAt(d: DocSession, x: number, y: number, max = 12): Promise<string[]> {
  const st = d.state;
  if (x < 0 || y < 0 || x >= st.width || y >= st.height) return [];
  const key = tileKey(Math.floor(x / TILE), Math.floor(y / TILE));
  const todo: PixelLayer[] = [];
  const collect = (ls: Layer[]) => {
    for (const l of ls) {
      if (!l.visible) continue;
      if (l.kind === 'group') collect(l.children);
      else if (l.kind === 'pixel' && l.tiles[key] !== undefined) todo.push(l);
    }
  };
  collect(st.layers);
  const out: string[] = [];
  const px = Math.floor(x) % TILE, py = Math.floor(y) % TILE;
  // rechtstreeks uit de tegels: veel vlugger dan elke laag apart laten tekenen
  const alpha = async (l: PixelLayer) => {
    const t = l.tiles[key], a = typeof t === 'string' ? fromHalf(new Uint16Array(await d.tiles.readback(t))[(py * TILE + px) * 4 + 3]) : t.solid[3];
    if (a <= 0.05 || !l.mask?.enabled) return a;
    const m = l.mask.tiles[key], v = m === undefined ? l.mask.fill : typeof m === 'string' ? fromHalf(new Uint16Array(await d.tiles.readback(m))[py * TILE + px]) : m.solid;
    return a * (1 - (l.mask.density ?? 1) * (1 - v));
  };
  for (const l of todo) {
    if ((await alpha(l)) > 0.05) out.push(l.id);
    if (out.length >= max) break;
  }
  return out;
}

export const namesOf = (d: DocSession, ids: string[]) => {
  const names = new Map<string, string>();
  walk(d.state.layers, (l) => void names.set(l.id, l.name));
  return ids.map((id) => ({ id, name: names.get(id) ?? id }));
};
