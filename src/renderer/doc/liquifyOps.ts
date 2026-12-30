// Uitvloeien (Liquify): de beeldmotor houdt het verplaatsingsveld en een verkleind voorbeeld bij;
// hier sturen we de penseelstreken door en tekenen we de gewijzigde stukjes van het voorbeeld.
// Toepassen herberekent de volle pixels van de laag (binnen de selectie, als er een is).
import type { DocSession } from './session';
import { assertNotSmart, updateLayer, type PixelLayer, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { convertColor } from '../../core/color';
import { gatherColor, gatherMask, regionAround, scatterColor, type Region } from './region';

export type LiquifyToolId = 'forwardWarp' | 'reconstruct' | 'smooth' | 'twirlCw' | 'pucker' | 'bloat' | 'pushLeft' | 'freeze' | 'thaw';

export interface LiquifyBrush {
  size: number;
  density: number;
  pressure: number;
  rate: number;
}

export interface LiquifySession {
  doc: DocSession;
  layerId: string;
  R: Region;
  /** voorbeeldgrootte en documentpixels per voorbeeldpixel */
  pw: number;
  ph: number;
  scale: number;
  canvas: HTMLCanvasElement;
  strokes: number;
  busy: Promise<unknown>;
}

const abort = (s?: AbortSignal) => {
  if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

const bufOf = (a: Uint16Array) => (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? (a.buffer as ArrayBuffer) : (a.slice().buffer as ArrayBuffer));

function layerOf(d: DocSession): PixelLayer {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') throw new Error('Uitvloeien werkt op een pixellaag. Kies eerst zo\'n laag.');
  if (d.state.editMask) throw new Error('Uitvloeien werkt op de pixels van een laag, niet op een masker. Klik op de laagminiatuur.');
  if (!l.visible) throw new Error('De actieve laag is verborgen.');
  assertNotSmart(l);
  return l;
}

/** Tekent een stukje voorbeeld (kop x0, y0, x1, y1 en voorvermenigvuldigde RGBA8) op het canvas. */
function paint(s: LiquifySession, buf: ArrayBuffer, offset = 0) {
  const head = new Uint32Array(buf.slice(offset, offset + 16));
  const [x0, y0, x1, y1] = head;
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  const src = new Uint8Array(buf, offset + 16, w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  const space = s.doc.history.current.space;
  for (let i = 0; i < w * h * 4; i += 4) {
    const a = src[i + 3];
    if (!a) continue;
    let c: [number, number, number] = [src[i] / a, src[i + 1] / a, src[i + 2] / a];
    if (space !== 'srgb') c = convertColor(c, space, 'srgb');
    out[i] = c[0] * 255 + 0.5;
    out[i + 1] = c[1] * 255 + 0.5;
    out[i + 2] = c[2] * 255 + 0.5;
    out[i + 3] = a;
  }
  s.canvas.getContext('2d')!.putImageData(new ImageData(out, w, h), x0, y0);
}

/** Begint uitvloeien op de actieve laag: haalt de pixels op en maakt het voorbeeld. */
export async function liquifyBegin(d: DocSession, canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<LiquifySession> {
  const l = layerOf(d);
  const st = d.history.current;
  const R = regionAround(st, Object.keys(l.tiles), 0);
  if (!R) throw new Error('Deze laag is leeg.');
  const px = await gatherColor(d, l.tiles, R, signal);
  abort(signal);
  const res = await d.api.engineOp('liquify_begin', { w: R.w, h: R.h, x: R.x, y: R.y, maxSide: 1600 }, bufOf(px));
  abort(signal);
  const [pw, ph, scale] = new Uint32Array(res.slice(0, 12));
  canvas.width = pw;
  canvas.height = ph;
  const s: LiquifySession = { doc: d, layerId: l.id, R, pw, ph, scale: scale / 1000, canvas, strokes: 0, busy: Promise.resolve() };
  paint(s, res, 12);
  return s;
}

/** Voorbeeldcoördinaat (canvaspixels) naar documentcoördinaat. */
export const toDocPoint = (s: LiquifySession, x: number, y: number): [number, number] => [s.R.x + x * s.scale, s.R.y + y * s.scale];

/** Eén bewerking tegelijk naar de beeldmotor, in volgorde. */
function queue<T>(s: LiquifySession, f: () => Promise<T>): Promise<T> {
  const p = s.busy.then(f, f);
  s.busy = p.catch(() => undefined);
  return p;
}

export function liquifyStroke(s: LiquifySession, params: Record<string, unknown>) {
  return queue(s, async () => {
    const res = await s.doc.api.engineOp('liquify_stroke', params, new ArrayBuffer(0));
    paint(s, res);
    if (params.phase === 'end') s.strokes++;
  });
}

/** Alles herstellen (amount 0–100) of het masker: alles bevriezen, ontdooien of omkeren. */
export function liquifyGlobal(s: LiquifySession, tool: 'reconstructAll' | 'freezeAll' | 'thawAll' | 'invertFreeze', amount?: number) {
  return queue(s, async () => {
    const res = await s.doc.api.engineOp('liquify_global', amount === undefined ? { tool } : { tool, amount }, new ArrayBuffer(0));
    paint(s, res);
    s.strokes++;
  });
}

/** Gezicht met zijn 478 punten in documentpixels en de stand van de schuiven (−100..100). */
export interface LiquifyFace {
  box: [number, number, number, number];
  pts: [number, number][];
  v: Partial<Record<FaceKey, number>>;
}
export const FACE_SLIDERS = [
  { key: 'eyeSize', nl: 'Ogen: grootte', en: 'Eye Size' },
  { key: 'eyeDistance', nl: 'Ogen: afstand', en: 'Eye Distance' },
  { key: 'noseWidth', nl: 'Neus: breedte', en: 'Nose Width' },
  { key: 'noseLength', nl: 'Neus: lengte', en: 'Nose Height' },
  { key: 'smile', nl: 'Mond: glimlach', en: 'Smile' },
  { key: 'mouthWidth', nl: 'Mond: breedte', en: 'Mouth Width' },
  { key: 'lips', nl: 'Mond: lippen', en: 'Mouth Height' },
  { key: 'faceWidth', nl: 'Gezicht: breedte', en: 'Face Width' },
  { key: 'jaw', nl: 'Gezicht: kaaklijn', en: 'Jawline' },
  { key: 'chin', nl: 'Gezicht: kin', en: 'Chin Height' },
  { key: 'forehead', nl: 'Gezicht: voorhoofd', en: 'Forehead' },
] as const;
export type FaceKey = (typeof FACE_SLIDERS)[number]['key'];
export const faceChanged = (f: LiquifyFace[]) => f.some((x) => Object.values(x.v).some((v) => v));

/** Past de gezichtsschuiven toe; de penseelstreken blijven erbovenop liggen. */
export function liquifyFaces(s: LiquifySession, faces: LiquifyFace[]) {
  return queue(s, async () => {
    const res = await s.doc.api.engineOp('liquify_face', { faces: faces.filter((f) => faceChanged([f])).map((f) => ({ pts: f.pts, v: f.v })) }, new ArrayBuffer(0));
    paint(s, res);
  });
}

export function liquifyUndo(s: LiquifySession) {
  return queue(s, async () => {
    if (!s.strokes) return;
    const res = await s.doc.api.engineOp('liquify_undo', {}, new ArrayBuffer(0));
    paint(s, res);
    s.strokes--;
  });
}

export function liquifyEnd(d: DocSession) {
  return d.api.engineOp('liquify_end', {}, new ArrayBuffer(0)).catch(() => undefined);
}

/** Past het uitvloeien toe op de volle pixels van de laag (binnen de selectie als er een is). */
export async function liquifyApply(s: LiquifySession, onProgress?: (f: number) => void, signal?: AbortSignal) {
  await s.busy;
  const d = s.doc;
  const l = d.history.current.layers.find((x) => x.id === s.layerId);
  if (!l || l.kind !== 'pixel') throw new Error('De laag bestaat niet meer.');
  const R = s.R;
  const orig = await gatherColor(d, l.tiles, R, signal);
  abort(signal);
  onProgress?.(0.15);
  const out = new Uint16Array(await d.api.engineOp('liquify_apply', { w: R.w, h: R.h, x: R.x, y: R.y }, bufOf(orig)));
  abort(signal);
  onProgress?.(0.8);
  const sel = d.history.current.selection;
  if (sel) {
    // alleen binnen de selectie (zachte randen mengen)
    const m = await gatherMask(d, sel.tiles, 0, R, signal);
    for (let i = 0; i < m.length; i++) {
      const k = fromHalf(m[i]);
      const o = i * 4;
      if (k >= 1) continue;
      if (k <= 0) {
        out[o] = orig[o];
        out[o + 1] = orig[o + 1];
        out[o + 2] = orig[o + 2];
        out[o + 3] = orig[o + 3];
        continue;
      }
      for (let c = 0; c < 4; c++) {
        const a = fromHalf(orig[o + c]);
        out[o + c] = toHalf(a + (fromHalf(out[o + c]) - a) * k);
      }
    }
  }
  const tiles: Record<string, TileRef> = { ...l.tiles };
  for (const [k, v] of Object.entries(scatterColor(d, out, R))) {
    if (v === undefined) delete tiles[k];
    else tiles[k] = v;
  }
  d.commit(updateLayer(d.history.current, l.id, { tiles }), 'Uitvloeien');
  onProgress?.(1);
}
