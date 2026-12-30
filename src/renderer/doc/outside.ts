// Weggesneden delen bewaren: wat bij het bijsnijden buiten het beeld valt, blijft bij de laag en is terug te halen (Reveal All).
import type { DocSession } from './session';
import { TILE, flatList, parseKey, tileKey, type DocState, type Layer, type Mask, type MaskTileRef, type Outside, type PixelLayer, type TileRef } from '../../core/document';
import { cropPoint, turnStep, type CropStep, type Rect } from '../../core/crop';
import { fromHalf } from '../../core/half';
import { gatherColor, gatherMask, scatterColor, scatterMask, type Region } from './region';
import { cropColor, cropMask, stepDocument, turnAt } from './cropOps';

type Any = TileRef | MaskTileRef;
type Cropper<T extends Any> = (tiles: Record<string, T>, c: CropStep) => Promise<Record<string, T>>;

/** Alles van voor deze uitsnede bewaren. */
export const keepOutside = <T extends Any>(tiles: Record<string, T>, c: CropStep, at: [number, number] | undefined, crops?: CropStep[]): Outside<T> => ({
  tiles, W: c.W, H: c.H, x: c.x, y: c.y, at: at ?? [0, 0], ...(crops ? { crops } : {}),
});

/** Wat al bewaard was, meenemen in een latere stap. Een gewone uitsnede (zonder bewaren) of rechtzetten gooit het weg. */
export async function stepOutside<T extends Any>(o: Outside<T> | undefined, c: CropStep, crop: Cropper<T>): Promise<Outside<T> | undefined> {
  if (!o || c.angle) return undefined;
  const add = (s: CropStep) => (o.crops ? { crops: [...o.crops, s] } : {});
  if (c.scale) {
    const kx = c.w / c.W, ky = c.h / c.H;
    const s: CropStep = { angle: 0, x: 0, y: 0, W: o.W, H: o.H, w: Math.max(1, Math.round(o.W * kx)), h: Math.max(1, Math.round(o.H * ky)), scale: c.scale };
    return { ...o, tiles: await crop(o.tiles, s), W: s.w, H: s.h, x: Math.round(o.x * kx), y: Math.round(o.y * ky), at: [o.at[0] * kx, o.at[1] * ky], ...add(s) };
  }
  if (c.turn) {
    const s = turnStep(o.W, o.H, c.turn);
    const a = cropPoint(s, [o.x, o.y]), b = cropPoint(s, [o.x + c.W, o.y + c.H]);
    return { ...o, tiles: await crop(o.tiles, s), W: s.w, H: s.h, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), at: turnAt(c, o.at), ...add(s) };
  }
  // canvas groter: het bewaarde deel schuift mee; iets eraf snijden zonder te bewaren is echt weg
  return c.x <= 0 && c.y <= 0 && c.x + c.w >= c.W && c.y + c.h >= c.H ? { ...o, x: o.x + c.x, y: o.y + c.y } : undefined;
}

const shift = (l: Layer, o: Outside<Any>): [number, number] => [Math.round((l.at?.[0] ?? 0) - o.at[0]), Math.round((l.at?.[1] ?? 0) - o.at[1])];
const frame = (l: Layer, o: Outside<Any>): Rect => {
  const [dx, dy] = shift(l, o);
  return { x: dx - o.x, y: dy - o.y, w: o.W, h: o.H };
};

/** Het kader waar alles in past: het canvas, de bewaarde delen en slimme objecten die eroverheen steken. */
export function fullFrame(st: DocState, smart = true): Rect {
  let x0 = 0, y0 = 0, x1 = st.width, y1 = st.height;
  const grow = (r: Rect) => {
    x0 = Math.min(x0, Math.floor(r.x + 0.01));
    y0 = Math.min(y0, Math.floor(r.y + 0.01));
    x1 = Math.max(x1, Math.ceil(r.x + r.w - 0.01));
    y1 = Math.max(y1, Math.ceil(r.y + r.h - 0.01));
  };
  for (const l of flatList(st.layers)) {
    if (l.mask?.outside) grow(frame(l, l.mask.outside));
    if (l.kind !== 'pixel') continue;
    if (l.outside) grow(frame(l, l.outside));
    const t = l.smart?.transform;
    if (!smart || !l.smart) continue;
    if (!t) grow(l.smart.bounds);
    else if ('quad' in t) {
      const xs = t.quad.map((p) => p[0]), ys = t.quad.map((p) => p[1]);
      grow({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const hasOutside = (st: DocState) => flatList(st.layers).some((l) => l.mask?.outside || (l.kind === 'pixel' && l.outside));

interface Kind<T extends Any> { crop: Cropper<T>; gather: (tiles: Record<string, T>, R: Region) => Promise<Uint16Array>; scatter: (px: Uint16Array, R: Region) => Record<string, T | undefined>; ch: number }

/** De bewaarde pixels met daaroverheen wat er nu staat. */
async function weave<T extends Any>(tiles: Record<string, T>, o: Outside<T>, c: CropStep, d: [number, number], k: Kind<T>): Promise<Record<string, T>> {
  const size = { width: c.w, height: c.h };
  const A = await k.crop(o.tiles, { angle: 0, x: c.x + o.x - d[0], y: c.y + o.y - d[1], w: c.w, h: c.h, W: o.W, H: o.H });
  const B = await k.crop(tiles, c);
  // het huidige beeld, en het stuk ervan dat na een verschuiving nog altijd over het oude beeld ligt
  const now = { x0: -c.x, y0: -c.y, x1: -c.x + c.W, y1: -c.y + c.H };
  const sure = { x0: now.x0 + Math.max(0, d[0]), y0: now.y0 + Math.max(0, d[1]), x1: now.x1 + Math.min(0, d[0]), y1: now.y1 + Math.min(0, d[1]) };
  const out: Record<string, T> = {};
  for (const key of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const [tx, ty] = parseKey(key);
    const R: Region = { x: tx * TILE, y: ty * TILE, w: Math.min(TILE, size.width - tx * TILE), h: Math.min(TILE, size.height - ty * TILE) };
    if (R.x >= sure.x0 && R.y >= sure.y0 && R.x + R.w <= sure.x1 && R.y + R.h <= sure.y1) {
      if (B[key]) out[key] = B[key];
      continue;
    }
    if (R.x >= now.x1 || R.y >= now.y1 || R.x + R.w <= now.x0 || R.y + R.h <= now.y0) {
      if (A[key]) out[key] = A[key];
      continue;
    }
    const a = await k.gather(A, R), b = await k.gather(B, R);
    for (let y = 0; y < R.h; y++) {
      const Y = R.y + y;
      if (Y < now.y0 || Y >= now.y1) continue;
      for (let x = 0; x < R.w; x++) {
        const X = R.x + x;
        if (X < now.x0 || X >= now.x1) continue;
        const i = (y * R.w + x) * k.ch;
        if (k.ch === 4 && !(X >= sure.x0 && X < sure.x1 && Y >= sure.y0 && Y < sure.y1) && fromHalf(b[i + 3]) <= 0) continue;
        for (let q = 0; q < k.ch; q++) a[i + q] = b[i + q];
      }
    }
    const t = k.scatter(a, R)[tileKey(tx, ty)];
    if (t) out[key] = t;
  }
  return out;
}

export function weaveColor(d: DocSession, l: PixelLayer, c: CropStep, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  return weave<TileRef>(l.tiles, l.outside!, c, shift(l, l.outside!), {
    ch: 4,
    crop: (t, s) => cropColor(d, t, s, signal),
    gather: (t, R) => gatherColor(d, t, R, signal),
    scatter: (px, R) => scatterColor(d, px, R),
  });
}

export function weaveMask(d: DocSession, l: Layer, m: Mask, c: CropStep, signal?: AbortSignal): Promise<Record<string, MaskTileRef>> {
  return weave<MaskTileRef>(m.tiles, m.outside!, c, l.maskLoose ? [0, 0] : shift(l, m.outside!), {
    ch: 1,
    crop: (t, s) => cropMask(d, t, m.fill, s, signal),
    gather: (t, R) => gatherMask(d, t, m.fill, R, signal),
    scatter: (px, R) => scatterMask(d, px, R),
  });
}

/** Bijsnijdingen van een RAW-laag nadat alles terug getoond is. */
export function wovenCrops(l: PixelLayer, c: CropStep): CropStep[] {
  const o = l.outside!, [dx, dy] = shift(l, o);
  const s: CropStep = { angle: 0, x: c.x + o.x - dx, y: c.y + o.y - dy, w: c.w, h: c.h, W: o.W, H: o.H };
  return s.x || s.y || s.w !== s.W || s.h !== s.H ? [...(o.crops ?? []), s] : (o.crops ?? []);
}

/** Het canvas vergroten tot alles weer te zien is. null = er viel niets terug te halen. */
export async function revealAll(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal, smart = true): Promise<Rect | null> {
  const st = d.history.current, r = fullFrame(st, smart);
  const max = 30000;
  if (r.w > max || r.h > max) throw new Error(`alles tonen zou ${r.w} × ${r.h} pixels worden, meer dan de grens van ${max}`);
  if (!r.x && !r.y && r.w === st.width && r.h === st.height) return null;
  await stepDocument(d, { angle: 0, ...r, W: st.width, H: st.height }, 'Alles tonen', onProgress, signal, {}, undefined, 'reveal');
  return r;
}
