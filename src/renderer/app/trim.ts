// Randen wegknippen: rijen en kolommen aan de rand die leeg zijn of overal dezelfde kleur hebben (Trim).
import { TILE } from '../../core/document';
import type { Rect } from '../../core/crop';
import { fromHalf } from '../../core/half';
import { pixelsOf } from '../doc/compOps';
import type { DocSession } from '../doc/session';

export type TrimMode = 'transparent' | 'topLeft' | 'bottomRight';
export interface TrimSides { top: boolean; bottom: boolean; left: boolean; right: boolean }

/** Wat er overblijft, of null als alles rand is. `soft` = hoeveel een kanaal mag afwijken (0…1). */
export async function trimRect(d: DocSession, mode: TrimMode, sides: TrimSides, soft = 0.012, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<Rect | null> {
  const { width: W, height: H, layers } = d.state;
  let ref: [number, number, number, number] = [0, 0, 0, 0];
  if (mode === 'bottomRight') {
    const y = Math.floor((H - 1) / TILE) * TILE, x = Math.floor((W - 1) / TILE) * TILE, w = W - x, h = H - y;
    const px = new Uint16Array(await pixelsOf(d, layers, { x, y, w, h }, undefined, signal));
    ref = [0, 1, 2, 3].map((k) => fromHalf(px[(w * h - 1) * 4 + k])) as typeof ref;
  }
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y += TILE) {
    const h = Math.min(TILE, H - y);
    const px = new Uint16Array(await pixelsOf(d, layers, { x: 0, y, w: W, h }, undefined, signal));
    if (!y && mode === 'topLeft') ref = [0, 1, 2, 3].map((k) => fromHalf(px[k])) as typeof ref;
    const edge = (i: number) => {
      const a = fromHalf(px[i + 3]);
      if (mode === 'transparent') return a <= 0.002;
      if (a <= 0.002 && ref[3] <= 0.002) return true;
      for (let k = 0; k < 4; k++) if (Math.abs(fromHalf(px[i + k]) - ref[k]) > soft) return false;
      return true;
    };
    for (let r = 0; r < h; r++) {
      let a = 0, b = W - 1;
      while (a < W && edge((r * W + a) * 4)) a++;
      if (a === W) continue;
      while (edge((r * W + b) * 4)) b--;
      x0 = Math.min(x0, a);
      x1 = Math.max(x1, b);
      y0 = Math.min(y0, y + r);
      y1 = y + r;
    }
    onProgress?.((y + h) / H);
  }
  if (x1 < 0) return null;
  if (!sides.left) x0 = 0;
  if (!sides.right) x1 = W - 1;
  if (!sides.top) y0 = 0;
  if (!sides.bottom) y1 = H - 1;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
