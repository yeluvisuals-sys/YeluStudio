// Kleine voorbeelden van de designstijlen, met dezelfde formules als op de foto: op de eigen laag, of op letters.
import { newDesign, styleOf, type DesignFamily } from '../../core/design';
import { convertColor } from '../../core/color';
import { fromHalf, toHalfArray } from '../../core/half';
import type { PixelLayer } from '../../core/document';
import { regionAround, gatherColor } from '../doc/region';
import type { DocSession } from '../doc/session';
import { renderDesign } from './design';
import type { Gpu } from './gpu';

export const THUMB_W = 176, THUMB_H = 132;
/** Een voorbeeld als sRGB-pixels (rechte alfa) ter grootte van een miniatuur. */
export interface Sample { key: string; px: Uint16Array }

const canvas = (w = THUMB_W, h = THUMB_H) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
const sampleOf = (key: string, c: OffscreenCanvasRenderingContext2D): Sample => {
  const im = c.getImageData(0, 0, THUMB_W, THUMB_H).data, f = new Float32Array(im.length);
  for (let i = 0; i < f.length; i++) f[i] = im[i] / 255;
  return { key, px: toHalfArray(f) as Uint16Array };
};

/** Letters als voorbeeld, voor als er nog geen laag is of de foto eerst uitgeknipt moet worden. */
export async function letterSample(word = 'Aa', color = '#ff5a3c'): Promise<Sample> {
  await document.fonts.load("90px 'Archivo Black'").catch(() => undefined);
  const c = canvas();
  c.font = "90px 'Archivo Black', Arial";
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const m = c.measureText(word), k = Math.min(1, 124 / m.width);
  c.translate(THUMB_W / 2, THUMB_H / 2);
  c.scale(k, k);
  c.fillText(word, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  return sampleOf(`letters:${word}:${color}`, c);
}

/** De laag zelf, verkleind; `fill` = een foto die de miniatuur helemaal vult. */
export async function layerSample(d: DocSession, tiles: PixelLayer['tiles'], fill: boolean, key: string): Promise<Sample | null> {
  const st = d.history.current, R0 = regionAround(st, Object.keys(tiles), 0);
  if (!R0) return null;
  const lod = Math.max(0, Math.min(6, Math.floor(Math.log2(Math.max(R0.w, R0.h) / 360)))), k = 2 ** lod;
  const x = Math.floor(R0.x / k), y = Math.floor(R0.y / k), R = { x, y, w: Math.ceil((R0.x + R0.w) / k) - x, h: Math.ceil((R0.y + R0.h) / k) - y };
  const px = await gatherColor(d, tiles, R, undefined, lod);
  const im = new ImageData(R.w, R.h);
  let x0 = R.w, y0 = R.h, x1 = -1, y1 = -1;
  for (let i = 0, j = 0; j < R.h; j++) for (let u = 0; u < R.w; u++, i += 4) {
    const a = fromHalf(px[i + 3]);
    if (a < 0.02) continue;
    if (u < x0) x0 = u;
    if (u > x1) x1 = u;
    if (j < y0) y0 = j;
    y1 = j;
    const c = convertColor([fromHalf(px[i]), fromHalf(px[i + 1]), fromHalf(px[i + 2])], st.space, 'srgb');
    for (let q = 0; q < 3; q++) im.data[i + q] = c[q] * 255;
    im.data[i + 3] = a * 255;
  }
  if (x1 < x0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, tmp = canvas(R.w, R.h), c = canvas();
  tmp.putImageData(im, 0, 0);
  const s = fill ? Math.max(THUMB_W / w, THUMB_H / h) : Math.min((THUMB_W * 0.7) / w, (THUMB_H * 0.62) / h);
  c.imageSmoothingQuality = 'high';
  c.drawImage(tmp.canvas, x0, y0, w, h, (THUMB_W - w * s) / 2, (THUMB_H - h * s) / 2, w * s, h * s);
  return sampleOf(key, c);
}

const cache = new Map<string, ImageData>();

/** De stijl op het voorbeeld, op haar eigen achtergrond. */
export async function designThumb(gpu: Gpu, s: Sample, family: DesignFamily, style: string): Promise<ImageData> {
  const key = `${s.key}|${family}|${style}`, had = cache.get(key);
  if (had) return had;
  const size = { width: THUMB_W, height: THUMB_H }, bg = parseInt(styleOf(family, style).bg.slice(1), 16);
  const res = await renderDesign(gpu, { rect: { x: 0, y: 0, w: THUMB_W, h: THUMB_H }, px: s.px, size, space: 'srgb', tile: 4 }, newDesign(family, style, 3));
  const out = new ImageData(THUMB_W, THUMB_H), back = [(bg >> 16) & 255, (bg >> 8) & 255, bg & 255];
  for (let i = 0; i < out.data.length; i += 4) { for (let q = 0; q < 3; q++) out.data[i + q] = back[q]; out.data[i + 3] = 255; }
  if (res) for (let y = 0; y < res.rect.h; y++) for (let x = 0; x < res.rect.w; x++) {
    const o = ((y + res.rect.y) * THUMB_W + x + res.rect.x) * 4, i = (y * res.rect.w + x) * 4, a = fromHalf(res.px[i + 3]);
    for (let q = 0; q < 3; q++) out.data[o + q] = back[q] * (1 - a) + fromHalf(res.px[i + q]) * 255 * a;
  }
  if (cache.size > 160) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
