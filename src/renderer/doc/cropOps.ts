// Het document bijsnijden en rechtzetten: elke laag, elk masker, paden, hulplijnen en bewaarde selecties gaan mee.
// Slimme objecten, tekst en vormen houden hun volledige bron; RAW-lagen blijven opnieuw te ontwikkelen.
import type { DocSession } from './session';
import type { AlphaChannel, DocState, Layer, MaskTileRef, PixelLayer, SmartObject, TextInfo, TileRef } from '../../core/document';
import { cropPoint, mapSubPath, roundRect, uncropPoint, type Crop, type CropStep, type Pt } from '../../core/crop';
import { gatherColor, gatherMask, scatterColor, scatterMask, type Region } from './region';
import { fromHalf, toHalf } from '../../core/half';
import { renderSmart, runTransform } from './filterOps';
import { cover } from './retouchOps';
import { textSource } from './textOps';
import { shapeSource } from './shapeOps';

const sizeOf = (c: CropStep) => ({ width: c.w, height: c.h });

/** Het stuk van het oude document dat nodig is voor het nieuwe (met wat rand voor het bemonsteren). */
function sourceRegion(c: CropStep): Region | null {
  const p = ([[0, 0], [c.w, 0], [c.w, c.h], [0, c.h]] as Pt[]).map((q) => uncropPoint(c, q));
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const m = c.angle ? 4 : 0;
  const x = Math.min(...xs) - m, y = Math.min(...ys) - m;
  return cover({ width: c.W, height: c.H }, { x, y, w: Math.max(...xs) + m - x, h: Math.max(...ys) + m - y });
}

const quadOf = (c: CropStep, r: { x: number; y: number; w: number; h: number }): Pt[] => ([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]] as Pt[]).map((q) => cropPoint(c, q));

/** Rechthoek zonder draaien overnemen: exact dezelfde pixels. */
function cut(src: Uint16Array, R: Region, c: CropStep, ch: number): Uint16Array {
  const out = new Uint16Array(c.w * c.h * ch);
  for (let y = 0; y < c.h; y++) {
    const sy = y + c.y - R.y;
    if (sy < 0 || sy >= R.h) continue;
    const x0 = Math.max(0, R.x - c.x), x1 = Math.min(c.w, R.x + R.w - c.x);
    if (x1 > x0) out.set(src.subarray((sy * R.w + x0 + c.x - R.x) * ch, (sy * R.w + x1 + c.x - R.x) * ch), (y * c.w + x0) * ch);
  }
  return out;
}

const present = <T,>(o: Record<string, T | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, T>;

export async function cropColor(d: DocSession, tiles: Record<string, TileRef>, c: CropStep, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  const R = sourceRegion(c);
  if (!R || !Object.keys(tiles).length) return {};
  const px = await gatherColor(d, tiles, R, signal);
  if (!c.angle) return present(scatterColor(d, cut(px, R, c, 4), { x: 0, y: 0, w: c.w, h: c.h }));
  const out = await runTransform(d, { rect: R, px }, { quad: quadOf(c, R) }, R, signal, sizeOf(c));
  return out ? present(scatterColor(d, out.px, out.rect)) : {};
}

let INV: Uint16Array | null = null;
/** 1 − waarde, voor alle half floats */
function inverse() {
  if (!INV) {
    INV = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) INV[i] = toHalf(1 - fromHalf(i));
  }
  return INV;
}

export async function cropMask(d: DocSession, tiles: Record<string, MaskTileRef>, fill: number, c: CropStep, signal?: AbortSignal): Promise<Record<string, MaskTileRef>> {
  const R = sourceRegion(c);
  if (!R || !Object.keys(tiles).length) return {};
  const m = await gatherMask(d, tiles, fill, R, signal);
  const whole: Region = { x: 0, y: 0, w: c.w, h: c.h };
  if (!c.angle) return scatterMask(d, cut(m, R, c, 1), whole);
  // als alfakanaal door dezelfde bemonstering; bij een wit masker het gat in plaats van het wit
  const inv = fill >= 0.5 ? inverse() : null;
  const px = new Uint16Array(m.length * 4);
  const one = toHalf(1);
  for (let i = 0, o = 0; i < m.length; i++, o += 4) {
    px[o] = px[o + 1] = px[o + 2] = one;
    px[o + 3] = inv ? inv[m[i]] : m[i];
  }
  const res = await runTransform(d, { rect: R, px }, { quad: quadOf(c, R) }, R, signal, sizeOf(c));
  if (!res) return {};
  const a = new Uint16Array(res.rect.w * res.rect.h);
  for (let i = 0; i < a.length; i++) a[i] = inv ? inv[res.px[i * 4 + 3]] : res.px[i * 4 + 3];
  return scatterMask(d, a, res.rect);
}

async function cropSmart(d: DocSession, l: PixelLayer, c: CropStep, signal?: AbortSignal): Promise<Partial<PixelLayer>> {
  const s = l.smart!;
  const f = (p: Pt) => cropPoint(c, p);
  const size = sizeOf(c);
  if (!c.angle && !s.transform && (l.text || l.shape)) {
    // tekst en vormen schuiven gewoon mee en blijven scherp
    const text: TextInfo | undefined = l.text && { ...l.text, x: l.text.x - c.x, y: l.text.y - c.y, ...(l.text.path ? { path: { ...l.text.path, sp: mapSubPath(l.text.path.sp, f) } } : {}) };
    const shape = l.shape && { ...l.shape, a: f(l.shape.a), b: f(l.shape.b) };
    const src = text ? textSource(d, text, size) : shapeSource(d, shape!, size);
    if (src) {
      const smart: SmartObject = { ...s, ...src };
      return { ...(text ? { text } : { shape }), smart, tiles: await renderSmart(d, smart, undefined, signal, size) };
    }
  }
  const t = s.transform;
  const transform: SmartObject['transform'] = !t
    ? { quad: quadOf(c, s.bounds) }
    : 'quad' in t
      ? { quad: t.quad.map(f) }
      : 'mesh' in t
        ? { mesh: t.mesh.map(f) }
        : { pins: t.pins.map((p) => [p[0], p[1], ...f([p[2], p[3]]), ...p.slice(4)]) };
  const smart: SmartObject = { ...s, transform };
  return { smart, tiles: await renderSmart(d, smart, undefined, signal, size) };
}

/** Pixels van een opnieuw ontwikkelde RAW door alle bijsnijdingen van het document halen. */
export async function recrop(d: DocSession, tiles: Record<string, TileRef>, steps: CropStep[], signal?: AbortSignal) {
  for (const c of steps) tiles = await cropColor(d, tiles, c, signal);
  return tiles;
}

/** Snijdt het document bij (één stap in de geschiedenis). false = er verandert niets. */
export async function cropDocument(d: DocSession, crop: Crop, label = 'Bijsnijden', onProgress?: (f: number) => void, signal?: AbortSignal): Promise<boolean> {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const angle = Math.abs(crop.angle) < 0.005 ? 0 : crop.angle;
  const c: CropStep = { angle, ...roundRect(W, H, angle, crop), W, H };
  if (!angle && !c.x && !c.y && c.w === W && c.h === H) return false;
  let total = 0, done = 0;
  const count = (ls: Layer[]) => ls.forEach((l) => (total++, l.kind === 'group' && count(l.children)));
  count(st.layers);
  const one = async (l: Layer): Promise<Layer> => {
    if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const mask = l.mask && { ...l.mask, tiles: await cropMask(d, l.mask.tiles, l.mask.fill, c, signal) };
    let out: Layer;
    if (l.kind === 'group') out = { ...l, mask, children: await all(l.children) };
    else if (l.kind === 'adjust') out = { ...l, mask };
    else {
      const px = l.smart ? await cropSmart(d, l, c, signal) : { tiles: await cropColor(d, l.tiles, c, signal) };
      out = { ...l, mask, ...px, ...(l.raw ? { raw: { ...l.raw, crops: [...(l.raw.crops ?? []), c] } } : {}) };
    }
    onProgress?.(++done / total);
    return out;
  };
  const all = async (ls: Layer[]) => {
    const r: Layer[] = [];
    for (const l of ls) r.push(await one(l));
    return r;
  };
  const layers = await all(st.layers);
  const channels: AlphaChannel[] | undefined = st.channels && [];
  for (const ch of st.channels ?? []) channels!.push({ ...ch, tiles: await cropMask(d, ch.tiles, 0, c, signal) });
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const f = (p: Pt) => cropPoint(c, p);
  const next: DocState = {
    ...st,
    width: c.w,
    height: c.h,
    layers,
    selection: null,
    lastSelection: null,
    // na draaien liggen hulplijnen niet meer recht; ze verdwijnen dan
    guides: angle ? { h: [], v: [] } : { h: st.guides.h.map((y) => y - c.y).filter((y) => y >= 0 && y <= c.h), v: st.guides.v.map((x) => x - c.x).filter((x) => x >= 0 && x <= c.w) },
    ...(channels ? { channels } : {}),
    ...(st.paths ? { paths: st.paths.map((p) => ({ ...p, subpaths: p.subpaths.map((sp) => mapSubPath(sp, f)) })) } : {}),
  };
  d.commit(next, label);
  return true;
}
