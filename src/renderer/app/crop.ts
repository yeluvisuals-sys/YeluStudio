// Bijsnijden en rechtzetten: scheefstand meten, onderwerpen vinden en een uitsnede voorstellen.
import type { DocSession } from '../doc/session';
import { compile } from '../gpu/compositor';
import { largest, suggestCrop, uncropPoint, type Crop, type Focus, type Rect } from '../../core/crop';
import { cropDocument } from '../doc/cropOps';
import { findFaces } from './ai';

/** Verkleind samengesteld beeld (sRGB) van het hele document. */
export async function docPreview(d: DocSession, max = 1600): Promise<ImageData> {
  const st = d.history.current;
  await d.fx.ensure(st.layers);
  const img = await d.compositor.thumbnail(st, compile(st, { fx: d.fx }), max, 'crop');
  if (!img) throw new Error('het beeld is nog niet klaar, probeer het opnieuw');
  return img;
}

function gray(img: ImageData): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0, o = 0; o < out.length; i += 4, o++) out[o] = 0.3 * img.data[i] + 0.59 * img.data[i + 1] + 0.11 * img.data[i + 2];
  return out;
}

/** Hoek (graden, met de klok mee) die de foto recht zet, of null als er te weinig duidelijke lijnen zijn. */
export async function levelAngle(d: DocSession, img: ImageData): Promise<number | null> {
  const { head } = await d.api.engineCall('tilt', { w: img.width, h: img.height }, gray(img).buffer as ArrayBuffer);
  if (head.angle == null || head.support < 0.2 || head.lines < 3) return null;
  return Math.round(-head.angle * 100) / 100;
}

/** Waar het in de foto druk is (randen en contrast), voor foto's zonder gezichten. In delen van de foto. */
export function busyArea(img: ImageData): Rect | null {
  const g = gray(img), W = img.width, H = img.height;
  const nx = 24, ny = 16;
  const e = new Float32Array(nx * ny);
  for (let y = 1; y < H - 1; y += 2)
    for (let x = 1; x < W - 1; x += 2) {
      const i = y * W + x;
      e[Math.floor((y / H) * ny) * nx + Math.floor((x / W) * nx)] += Math.hypot(g[i + 1] - g[i - 1], g[i + W] - g[i - W]);
    }
  const mean = e.reduce((a, b) => a + b, 0) / e.length;
  const sd = Math.sqrt(e.reduce((a, b) => a + (b - mean) ** 2, 0) / e.length);
  if (sd < mean * 0.25) return null; // overal even druk: geen duidelijk onderwerp
  const col = new Float32Array(nx), row = new Float32Array(ny);
  e.forEach((v, i) => {
    const s = Math.max(0, v - mean - sd * 0.3);
    col[i % nx] += s;
    row[Math.floor(i / nx)] += s;
  });
  const span = (a: Float32Array): [number, number] => {
    const t = a.reduce((p, q) => p + q, 0);
    let acc = 0, lo = 0, hi = a.length;
    for (let i = 0; i < a.length; i++) {
      if (acc < t * 0.08) lo = i;
      acc += a[i];
      if (acc <= t * 0.92) hi = i + 2;
    }
    return [lo / a.length, Math.min(1, hi / a.length)];
  };
  const [x0, x1] = span(col), [y0, y1] = span(row);
  return (x1 - x0) * (y1 - y0) > 0.7 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Onderwerpen in documentpixels: gezichten, of anders het drukste deel van de foto. */
export async function findFocus(d: DocSession, img: ImageData, signal?: AbortSignal): Promise<Focus[]> {
  const W = d.state.width, H = d.state.height;
  const faces = await findFaces(d, undefined, signal).catch(() => []);
  if (faces.length) {
    const big = Math.max(...faces.map((f) => (f.box[2] - f.box[0]) * (f.box[3] - f.box[1])));
    return faces
      .map((f) => ({ x: f.box[0], y: f.box[1], w: f.box[2] - f.box[0], h: f.box[3] - f.box[1], face: true, weight: ((f.box[2] - f.box[0]) * (f.box[3] - f.box[1])) / big }))
      .filter((f) => f.weight > 0.12);
  }
  const b = busyArea(img);
  return b ? [{ x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H, weight: 1 }] : [];
}

/** Kader dat de onderwerpen mooi plaatst, voor deze draaihoek en verhouding. */
export function suggest(W: number, H: number, angle: number, ratio: number, focus: Focus[]): Rect {
  const turned = focus.map((f) => {
    const [cx, cy] = uncropPoint({ angle: -angle, x: 0, y: 0, w: W, h: H, W, H }, [f.x + f.w / 2, f.y + f.h / 2]);
    return { ...f, x: cx - f.w / 2, y: cy - f.h / 2 };
  });
  return suggestCrop(W, H, angle, ratio, turned);
}

/** Zonder venster: rechtzetten (en eventueel het voorstel nemen), voor acties en batch. */
export async function autoCrop(d: DocSession, mode: 'level' | 'suggest', ratio: number | null, progress?: (f: number) => void, signal?: AbortSignal): Promise<boolean> {
  const W = d.state.width, H = d.state.height;
  const img = await docPreview(d);
  const angle = (await levelAngle(d, img)) ?? 0;
  const r = mode === 'suggest' ? suggest(W, H, angle, ratio ?? W / H, await findFocus(d, img, signal)) : largest(W, H, angle, ratio ?? W / H);
  return cropDocument(d, { angle, ...r } as Crop, mode === 'suggest' ? 'Bijsnijden (voorstel)' : 'Rechtzetten', progress, signal);
}
