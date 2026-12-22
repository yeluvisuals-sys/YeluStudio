// Lensvervaging met diepte: een AI-dieptekaart (bewaard als kanaal "Diepte", dus bij te werken)
// bepaalt per pixel hoeveel vervaging er komt. Het resultaat is een nieuwe laag boven de bron.
import type { DocSession } from './session';
import { find, insertLayer, newId, type PixelLayer } from '../../core/document';
import { convertColor } from '../../core/color';
import { halfTable } from './transformOps';
import { activePixelLayer } from './filterOps';
import { gatherColor, gatherMask, scatterColor, type Region } from './region';
import { depthTiles } from '../app/ai';

export const DEPTH_CHANNEL = 'Diepte';

export interface LensParams {
  /** 0..1: diepte die scherp is (1 = dichtbij) */
  focus: number;
  /** 0..1: hoe diep het scherpe gebied is */
  range: number;
  /** grootste vervaging in pixels (volle grootte) */
  radius: number;
}

export interface LensSource {
  layer: PixelLayer;
  R: Region;
  px: Uint16Array;
  depth: Uint16Array;
  small: { w: number; h: number; k: number; px: Uint16Array; depth: Uint16Array };
}

/** Haalt de pixels en de dieptekaart op; maakt de dieptekaart (en het kanaal) als die er nog niet is. */
export async function lensSource(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<LensSource | null> {
  const layer = activePixelLayer(d);
  let st = d.history.current;
  let ch = st.channels?.find((c) => c.name === DEPTH_CHANNEL);
  if (!ch) {
    const tiles = await depthTiles(d, (f) => progress(f * 0.7), signal);
    if (!tiles) return null;
    ch = { id: newId('c'), name: DEPTH_CHANNEL, tiles };
    d.commit({ ...st, channels: [...(st.channels ?? []), ch] }, 'Dieptekaart maken');
    st = d.history.current;
  }
  const R: Region = { x: 0, y: 0, w: st.width, h: st.height };
  const px = await gatherColor(d, layer.tiles, R, signal);
  const depth = await gatherMask(d, ch.tiles, 0, R, signal);
  progress(0.95);
  const k = Math.max(1, Math.ceil(Math.max(R.w, R.h) / 900));
  const w = Math.ceil(R.w / k), h = Math.ceil(R.h / k);
  const spx = new Uint16Array(w * h * 4), sd = new Uint16Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(R.w - 1, x * k + (k >> 1)), sy = Math.min(R.h - 1, y * k + (k >> 1));
      const i = sy * R.w + sx, o = y * w + x;
      spx.set(px.subarray(i * 4, i * 4 + 4), o * 4);
      sd[o] = depth[i];
    }
  return { layer, R, px, depth, small: { w, h, k, px: spx, depth: sd } };
}

/** Diepte (0..1) op een punt van het verkleinde beeld. */
export function depthAt(s: LensSource, x: number, y: number): number {
  const { w, h, depth } = s.small;
  const H = halfTable();
  const xi = Math.max(0, Math.min(w - 1, Math.round(x))), yi = Math.max(0, Math.min(h - 1, Math.round(y)));
  return H[depth[yi * w + xi]];
}

async function blur(d: DocSession, w: number, h: number, depth: Uint16Array, px: Uint16Array, p: LensParams): Promise<Uint16Array> {
  const buf = new Uint8Array(depth.byteLength + px.byteLength);
  buf.set(new Uint8Array(depth.buffer, depth.byteOffset, depth.byteLength), 0);
  buf.set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), depth.byteLength);
  const res = await d.api.engineOp('depth_blur', { w, h, focus: p.focus, range: p.range, radius: p.radius }, buf.buffer);
  return new Uint16Array(res);
}

/** Voorbeeld op het verkleinde beeld, als ImageData in sRGB. */
export async function lensPreview(d: DocSession, s: LensSource, p: LensParams): Promise<ImageData> {
  const { w, h, k } = s.small;
  const out = await blur(d, w, h, s.small.depth, s.small.px, { ...p, radius: p.radius / k });
  const H = halfTable();
  const space = d.history.current.space;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let c: [number, number, number] = [H[out[i * 4]], H[out[i * 4 + 1]], H[out[i * 4 + 2]]];
    if (space !== 'srgb') c = convertColor(c, space, 'srgb');
    img[i * 4] = c[0] * 255 + 0.5;
    img[i * 4 + 1] = c[1] * 255 + 0.5;
    img[i * 4 + 2] = c[2] * 255 + 0.5;
    img[i * 4 + 3] = H[out[i * 4 + 3]] * 255 + 0.5;
  }
  return new ImageData(img, w, h);
}

/** Rekent op volle grootte en zet het resultaat als nieuwe laag boven de bron. */
export async function applyLensBlur(d: DocSession, s: LensSource, p: LensParams, progress: (f: number) => void) {
  progress(0.1);
  const out = await blur(d, s.R.w, s.R.h, s.depth, s.px, p);
  progress(0.85);
  const tiles = Object.fromEntries(Object.entries(scatterColor(d, out, s.R)).filter(([, v]) => v !== undefined)) as PixelLayer['tiles'];
  const st = d.history.current;
  const layer: PixelLayer = { ...s.layer, id: newId('l'), name: 'Lensvervaging', tiles, smart: undefined, mask: null, visible: true };
  const f = find(st.layers, s.layer.id);
  d.commit({ ...st, layers: insertLayer(st.layers, f?.parent?.id ?? null, f ? f.index : 0, layer), activeLayerId: layer.id, editMask: false }, 'Lensvervaging');
  progress(1);
}
