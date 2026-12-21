import type { DocSession } from './session';
import { TILE, find, updateLayer, type PixelLayer } from '../../core/document';
import { gatherColor, regionAround, scatterColor } from './region';

/** Verschuift meerdere gewone pixellagen tegelijk over (dx, dy) hele pixels; één stap in de geschiedenis. */
export async function shiftLayers(d: DocSession, ids: string[], dx: number, dy: number) {
  dx = Math.round(dx);
  dy = Math.round(dy);
  if (!dx && !dy) return;
  let st = d.state;
  let n = 0;
  for (const id of ids) {
    const l = find(st.layers, id)?.layer;
    if (!l || l.kind !== 'pixel' || l.smart) continue;
    const R = regionAround(st, Object.keys(l.tiles), 0);
    if (!R) continue;
    const src = await gatherColor(d, l.tiles, R);
    // doelgebied: verschoven bron, geknipt tot het document, uitgelijnd op tegels
    const x0 = Math.max(0, R.x + dx), y0 = Math.max(0, R.y + dy);
    const x1 = Math.min(st.width, R.x + R.w + dx), y1 = Math.min(st.height, R.y + R.h + dy);
    let tiles: PixelLayer['tiles'] = {};
    if (x1 > x0 && y1 > y0) {
      const tx = Math.floor(x0 / TILE) * TILE, ty = Math.floor(y0 / TILE) * TILE;
      const T = { x: tx, y: ty, w: Math.min(st.width, Math.ceil(x1 / TILE) * TILE) - tx, h: Math.min(st.height, Math.ceil(y1 / TILE) * TILE) - ty };
      const out = new Uint16Array(T.w * T.h * 4);
      for (let y = y0; y < y1; y++) {
        const s = ((y - dy - R.y) * R.w + (x0 - dx - R.x)) * 4;
        out.set(src.subarray(s, s + (x1 - x0) * 4), ((y - T.y) * T.w + (x0 - T.x)) * 4);
      }
      tiles = Object.fromEntries(Object.entries(scatterColor(d, out, T)).filter(([, t]) => t)) as PixelLayer['tiles'];
    }
    st = updateLayer(st, id, { tiles } as Partial<PixelLayer>);
    n++;
  }
  if (!n) throw new Error('Alleen gewone pixellagen kunnen samen verplaatst worden (geen tekst, vorm of slim object).');
  d.commit(st, `${n} lagen verplaatsen`);
}
