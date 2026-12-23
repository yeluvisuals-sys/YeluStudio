// De inhoud van een slim object apart openen en bewerken (Edit Contents). Bewaren zet het resultaat
// terug in het slim object; transformatie en slimme filters worden opnieuw toegepast.
import { DocSession } from './session';
import { TILE, find, updateLayer, type PixelLayer, type SmartObject, type TileRef } from '../../core/document';
import { UNBOUNDED, gatherColor, regionAround, scatterColor } from './region';
import { renderSmart } from './filterOps';

/** Nieuw document met de bronpixels van het slim object, op ware grootte. */
export async function openSmartContent(d: DocSession, l: PixelLayer, signal?: AbortSignal): Promise<DocSession> {
  const s = l.smart;
  if (!s) throw new Error('De actieve laag is geen slim object.');
  const R = regionAround(UNBOUNDED, Object.keys(s.tiles), 0);
  if (!R) throw new Error('Dit slim object is leeg.');
  const px = await gatherColor(d, s.tiles, R, signal);
  const b = s.bounds;
  const x0 = Math.floor(b.x), y0 = Math.floor(b.y), w = Math.ceil(b.x + b.w) - x0, h = Math.ceil(b.y + b.h) - y0;
  const out = new Uint16Array(w * h * 4);
  for (let y = Math.max(0, R.y - y0); y < Math.min(h, R.y + R.h - y0); y++) {
    const a = Math.max(x0, R.x), z = Math.min(x0 + w, R.x + R.w);
    if (z <= a) break;
    const o = ((y + y0 - R.y) * R.w + a - R.x) * 4;
    out.set(px.subarray(o, o + (z - a) * 4), (y * w + a - x0) * 4);
  }
  const c = await DocSession.fromLayers(d.gpu, d.api, { title: `${l.name} (inhoud)`, width: w, height: h, space: d.history.current.space }, [{ name: l.name, pixels: out.buffer }], 'Inhoud openen');
  c.contentOf = { docId: d.id, layerId: l.id };
  c.markSaved();
  return c;
}

/** Vierhoek voor een inhoud met andere afmetingen: zelfde plek linksboven en zelfde schaal. */
export function resizeQuad(q: [number, number][], kx: number, ky: number): [number, number][] {
  const [a, b, , e] = q;
  const u = [(b[0] - a[0]) * kx, (b[1] - a[1]) * kx], v = [(e[0] - a[0]) * ky, (e[1] - a[1]) * ky];
  const c = q[2];
  // afwijking van een parallellogram (perspectief) blijft in verhouding behouden
  const p = [c[0] - b[0] - e[0] + a[0], c[1] - b[1] - e[1] + a[1]];
  return [a, [a[0] + u[0], a[1] + u[1]], [a[0] + u[0] + v[0] + p[0] * kx * ky, a[1] + u[1] + v[1] + p[1] * kx * ky], [a[0] + v[0], a[1] + v[1]]];
}

/** Zet het (samengevoegde) beeld van het inhoudsdocument terug in het slim object. */
export async function saveSmartContent(c: DocSession, parent: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const id = c.contentOf!.layerId;
  const saved = c.history.current;
  const { width: w, height: h, space } = saved;
  let buf = await c.compositePixels((f) => onProgress?.(f * 0.4), signal);
  const target = parent.history.current.space;
  if (space !== target) buf = await c.api.convertPixels(space, target, buf);
  await replaceContent(parent, id, new Uint16Array(buf), w, h, 'Inhoud slim object bijwerken', {}, (f) => onProgress?.(0.4 + f * 0.6), signal);
  if (c.history.current === saved) c.markSaved();
}

/** Nieuwe pixels als inhoud van een slim object: transformatie en slimme filters worden opnieuw toegepast. */
export async function replaceContent(parent: DocSession, id: string, px: Uint16Array, w: number, h: number, label: string, extra: Partial<SmartObject>, onProgress?: (f: number) => void, signal?: AbortSignal, fit = false) {
  const before = find(parent.history.current.layers, id)?.layer;
  if (!before || before.kind !== 'pixel' || !before.smart) throw new Error('Het slim object bestaat niet meer in het andere document.');
  const { smart, tiles } = await newContent(parent, before.smart, px, w, h, extra, onProgress, signal, fit);
  parent.commit(updateLayer(parent.history.current, id, { smart, tiles } as Partial<PixelLayer>), label);
}

/** Een slim object met andere pixels erin, nog niet vastgelegd in het document. `fit`: past in het midden van de plaats die de oude inhoud innam. */
export async function newContent(parent: DocSession, old: SmartObject, px: Uint16Array, w: number, h: number, extra: Partial<SmartObject>, onProgress?: (f: number) => void, signal?: AbortSignal, fit = false): Promise<{ smart: SmartObject; tiles: Record<string, TileRef> }> {
  const x0 = Math.floor(old.bounds.x), y0 = Math.floor(old.bounds.y);
  const R = { x: Math.floor(x0 / TILE) * TILE, y: Math.floor(y0 / TILE) * TILE, w: 0, h: 0 };
  R.w = Math.ceil((x0 + w) / TILE) * TILE - R.x;
  R.h = Math.ceil((y0 + h) / TILE) * TILE - R.y;
  const all = new Uint16Array(R.w * R.h * 4);
  for (let y = 0; y < h; y++) all.set(px.subarray(y * w * 4, (y + 1) * w * 4), ((y + y0 - R.y) * R.w + x0 - R.x) * 4);
  const tiles: Record<string, TileRef> = {};
  for (const [k, v] of Object.entries(scatterColor(parent, all, R))) if (v !== undefined) tiles[k] = v;
  const ow = Math.ceil(old.bounds.x + old.bounds.w) - x0, oh = Math.ceil(old.bounds.y + old.bounds.h) - y0;
  const same = ow === w && oh === h;
  let transform = old.transform;
  if (!same && fit && (!transform || 'quad' in transform)) {
    const b = old.bounds, q = (transform?.quad ?? [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) as [number, number][];
    const s = Math.min(ow / w, oh / h), n = resizeQuad(q, (w * s) / ow, (h * s) / oh);
    const mid = (p: [number, number][], i: 0 | 1) => p.reduce((t, v) => t + v[i], 0) / 4, dx = mid(q, 0) - mid(n, 0), dy = mid(q, 1) - mid(n, 1);
    transform = { quad: n.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
  } else if (!same && transform && 'quad' in transform) transform = { ...transform, quad: resizeQuad(transform.quad as [number, number][], w / ow, h / oh) as never };
  const smart: SmartObject = { ...old, ...extra, tiles, bounds: same ? old.bounds : { x: x0, y: y0, w, h }, transform };
  return { smart, tiles: await renderSmart(parent, smart, onProgress, signal) };
}
