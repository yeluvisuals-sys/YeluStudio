// De documentmaat wijzigen (bijsnijden, rechtzetten, beeldgrootte en canvasgrootte): elke laag, elk masker, paden, hulplijnen en bewaarde selecties gaan mee.
// Slimme objecten, tekst en vormen houden hun volledige bron; RAW-lagen blijven opnieuw te ontwikkelen.
import type { DocSession } from './session';
import { TILE, allTileKeys, newPixelLayer, parseKey, type AlphaChannel, type DocState, type Layer, type LayerStyle, type MaskTileRef, type PixelLayer, type Selection, type ShapeInfo, type SmartFilter, type SmartObject, type TextInfo, type TileRef } from '../../core/document';
import { cropPoint, mapSubPath, roundRect, turnPixels, turnStep, uncropPoint, type Crop, type CropStep, type Turn, type Pt, type Rect } from '../../core/crop';
import { engine, gatherColor, gatherMask, regionAround, scatterColor, scatterMask, type Region } from './region';
import { FILTER_BY_ID } from '../app/filters';
import { toHalf } from '../../core/half';
import type { LayerComp } from '../../core/comps';
import { renderSmart, runTransform } from './filterOps';
import { cover } from './retouchOps';
import { hasOutside, keepOutside, revealAll, stepOutside, weaveColor, weaveMask, wovenCrops } from './outside';
import { inverseTable, mapBoard, mapFilterMasks, mapVector } from './layerOps';
import { loadTextFonts, textSource } from './textOps';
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
function cut(src: Uint16Array, R: Region, c: CropStep, ch: number, fill = 0): Uint16Array {
  const out = new Uint16Array(c.w * c.h * ch);
  if (fill) out.fill(toHalf(fill));
  for (let y = 0; y < c.h; y++) {
    const sy = y + c.y - R.y;
    if (sy < 0 || sy >= R.h) continue;
    const x0 = Math.max(0, R.x - c.x), x1 = Math.min(c.w, R.x + R.w - c.x);
    if (x1 > x0) out.set(src.subarray((sy * R.w + x0 + c.x - R.x) * ch, (sy * R.w + x1 + c.x - R.x) * ch), (y * c.w + x0) * ch);
  }
  return out;
}

/** Gedraaide pixels liggen niet meer op tegelgrenzen: eerst in een gebied van hele tegels zetten. */
function scatterAt<T>(src: Uint16Array, S: Region, c: CropStep, ch: number, fill: number, put: (px: Uint16Array, R: Region) => T): T {
  const t = turnPixels(src, S, c, ch), R = cover({ width: c.w, height: c.h }, t.R)!;
  if (R.x === t.R.x && R.y === t.R.y && R.w === t.R.w && R.h === t.R.h) return put(t.px, R);
  const out = new Uint16Array(R.w * R.h * ch);
  if (fill) out.fill(toHalf(fill));
  for (let y = 0; y < t.R.h; y++) out.set(t.px.subarray(y * t.R.w * ch, (y + 1) * t.R.w * ch), ((y + t.R.y - R.y) * R.w + t.R.x - R.x) * ch);
  return put(out, R);
}

const present = <T,>(o: Record<string, T | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, T>;

/** Een laag (ch 4) of masker (ch 1) herberekenen naar de nieuwe documentmaat. */
async function resample(d: DocSession, src: Uint16Array, R: Region, c: CropStep, ch: 1 | 4, fill: number, signal?: AbortSignal) {
  const res = await engine(d, 'resize', { w: R.w, h: R.h, sx: R.x, sy: R.y, docW: c.W, docH: c.H, outW: c.w, outH: c.h, tile: TILE, interp: c.scale, ch, fill }, src, signal);
  const [x, y, w, h] = new Int32Array(res.buffer, 0, 4);
  return { rect: { x, y, w, h }, px: res.subarray(8) };
}

export async function cropColor(d: DocSession, tiles: Record<string, TileRef>, c: CropStep, signal?: AbortSignal): Promise<Record<string, TileRef>> {
  if (c.scale) {
    const S = regionAround({ width: c.W, height: c.H }, Object.keys(tiles), 0);
    if (!S) return {};
    const o = await resample(d, await gatherColor(d, tiles, S, signal), S, c, 4, 0, signal);
    return present(scatterColor(d, o.px, o.rect));
  }
  if (c.turn) {
    const S = regionAround({ width: c.W, height: c.H }, Object.keys(tiles), 0);
    if (!S) return {};
    return present(scatterAt(await gatherColor(d, tiles, S, signal), S, c, 4, 0, (px, W) => scatterColor(d, px, W)));
  }
  const R = sourceRegion(c);
  if (!R || !Object.keys(tiles).length) return {};
  const px = await gatherColor(d, tiles, R, signal);
  if (!c.angle) return present(scatterColor(d, cut(px, R, c, 4), { x: 0, y: 0, w: c.w, h: c.h }));
  const out = await runTransform(d, { rect: R, px }, { quad: quadOf(c, R) }, R, signal, sizeOf(c));
  return out ? present(scatterColor(d, out.px, out.rect)) : {};
}

export async function cropMask(d: DocSession, tiles: Record<string, MaskTileRef>, fill: number, c: CropStep, signal?: AbortSignal): Promise<Record<string, MaskTileRef>> {
  if (c.scale) {
    const S = regionAround({ width: c.W, height: c.H }, Object.keys(tiles), 0);
    if (!S) return {};
    const o = await resample(d, await gatherMask(d, tiles, fill, S, signal), S, c, 1, fill, signal);
    return scatterMask(d, o.px, o.rect);
  }
  if (c.turn) {
    const S = regionAround({ width: c.W, height: c.H }, Object.keys(tiles), 0);
    return S ? scatterAt(await gatherMask(d, tiles, fill, S, signal), S, c, 1, fill, (px, W) => scatterMask(d, px, W)) : {};
  }
  const R = sourceRegion(c);
  if (!R || !Object.keys(tiles).length) return {};
  const m = await gatherMask(d, tiles, fill, R, signal);
  const whole: Region = { x: 0, y: 0, w: c.w, h: c.h };
  if (!c.angle) return scatterMask(d, cut(m, R, c, 1, fill), whole);
  // als alfakanaal door dezelfde bemonstering; bij een wit masker het gat in plaats van het wit
  const inv = fill >= 0.5 ? inverseTable() : null;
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

const near1 = (v: number) => Math.abs(v - 1) < 0.004;

/** Instellingen in pixels meeschalen, zodat een filter er na het verkleinen hetzelfde uitziet. */
function scaleFilter(f: SmartFilter, k: number): SmartFilter {
  const spec = f.spec ? FILTER_BY_ID[f.spec] : undefined;
  if (!spec || !f.values) return f;
  const values = { ...f.values };
  for (const p of spec.params) if ((!p.kind || p.kind === 'num') && 'unit' in p && p.unit === 'px' && typeof values[p.key] === 'number') values[p.key] = Math.max(p.min, Math.min(p.max, (values[p.key] as number) * k));
  const params = spec.build(values) as Record<string, unknown>;
  // het toevalsgetal (korrel) blijft hetzelfde
  if ('seed' in f.params) params.seed = f.params.seed;
  return { ...f, values, params };
}

function scaleStyle(s: LayerStyle, k: number): LayerStyle {
  const { more, ...rest } = structuredClone(s);
  const out = { ...rest, ...(more ? { more } : {}) } as LayerStyle;
  const all = [...Object.values(rest), ...Object.values(more ?? {}).flat()] as unknown as Record<string, unknown>[];
  for (const fx of all) for (const key of ['distance', 'size', 'soften']) if (typeof fx[key] === 'number') fx[key] = (fx[key] as number) * k;
  return out;
}

/** Laagcomposities onthouden plaatsen en laagstijlen in pixels: die schalen mee. */
function scaleComp(c: LayerComp, k: number): LayerComp {
  return { ...c, layers: Object.fromEntries(Object.entries(c.layers).map(([id, l]) => [id, { ...l, at: [l.at[0] * k, l.at[1] * k] as [number, number], ...(l.style ? { style: scaleStyle(l.style, k) } : {}) }])) };
}

function scaleText(t: TextInfo, k: number, f: (p: Pt) => Pt): TextInfo {
  const [x, y] = f([t.x, t.y]);
  return {
    ...t, x, y, size: t.size * k, tracking: t.tracking * k,
    ...(t.box ? { box: t.box * k } : {}),
    ...(t.runs ? { runs: t.runs.map((r) => (r.s ? { ...r, s: { ...r.s, ...(r.s.size !== undefined ? { size: r.s.size * k } : {}), ...(r.s.tracking !== undefined ? { tracking: r.s.tracking * k } : {}) } } : r)) } : {}),
    ...(t.path ? { path: { ...t.path, sp: mapSubPath(t.path.sp, f), start: t.path.start * k } } : {}),
  };
}

async function cropSmart(d: DocSession, l: PixelLayer, c: CropStep, signal?: AbortSignal): Promise<Partial<PixelLayer>> {
  const kx = c.scale ? c.w / c.W : 1, ky = c.scale ? c.h / c.H : 1;
  const k = Math.sqrt(kx * ky);
  const s = await mapFilterMasks(c.scale ? { ...l.smart!, filters: l.smart!.filters.map((x) => scaleFilter(x, k)) } : l.smart!, (m) => cropMask(d, m.tiles, m.fill, c, signal));
  const f = (p: Pt) => cropPoint(c, p);
  const size = sizeOf(c);
  if (!c.angle && !c.turn && near1(kx / ky) && !s.transform && (l.text || l.shape)) {
    // tekst en vormen schuiven of schalen gewoon mee en blijven scherp
    const text: TextInfo | undefined = l.text && c.scale ? scaleText(l.text, k, f) : l.text && { ...l.text, x: l.text.x - c.x, y: l.text.y - c.y, ...(l.text.path ? { path: { ...l.text.path, sp: mapSubPath(l.text.path.sp, f) } } : {}) };
    const shape: ShapeInfo | undefined = l.shape && { ...l.shape, a: f(l.shape.a), b: f(l.shape.b), ...(c.scale ? { strokeWidth: l.shape.strokeWidth * k, radius: l.shape.radius * k } : {}) };
    if (text) await loadTextFonts(text);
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
        : 'planes' in t
          ? { planes: t.planes.map((x) => ({ p: x.p, q: x.q.map(f) })) }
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
export interface CropOptions {
  /** het kader mag buiten de foto steken: daar komt canvas bij */
  free?: boolean;
  /** kleur onder dat nieuwe canvas; null = doorzichtig */
  fill?: [number, number, number] | null;
  /** weggesneden pixels bij de lagen bewaren */
  keep?: boolean;
  /** daarna herberekenen naar precies deze maat */
  size?: [number, number];
}

export async function cropDocument(d: DocSession, crop: Crop, label = 'Bijsnijden', onProgress?: (f: number) => void, signal?: AbortSignal, o: CropOptions = {}): Promise<boolean> {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const angle = Math.abs(crop.angle) < 0.005 ? 0 : crop.angle;
  if (o.free || o.keep || o.size) {
    const r = o.free ? { x: Math.round(crop.x), y: Math.round(crop.y), w: Math.max(1, Math.round(crop.w)), h: Math.max(1, Math.round(crop.h)) } : roundRect(W, H, angle, crop);
    const same = !angle && !r.x && !r.y && r.w === W && r.h === H;
    if (same && (!o.size || (o.size[0] === W && o.size[1] === H))) return false;
    await d.atomic(label, async () => {
      if (!same) await cropSteps(d, { angle, ...r }, o, label, onProgress, signal);
      if (o.size) await resizeDocument(d, o.size[0], o.size[1], 'auto', undefined, onProgress, signal);
    });
    return true;
  }
  const c: CropStep = { angle, ...roundRect(W, H, angle, crop), W, H };
  if (!angle && !c.x && !c.y && c.w === W && c.h === H) return false;
  await stepDocument(d, c, label, onProgress, signal);
  return true;
}

async function cropSteps(d: DocSession, crop: Crop, o: CropOptions, label: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  let { angle, x, y } = crop;
  const { w, h } = crop;
  const under = (ls: Layer[]) => {
    if (!o.fill) return ls;
    const tiles = Object.fromEntries(allTileKeys({ width: w, height: h }).map((k) => [k, { solid: [...o.fill!, 1] } as TileRef]));
    return [...ls, newPixelLayer('Rand', tiles)];
  };
  if (!o.keep) {
    const { width: W, height: H } = d.history.current;
    return stepDocument(d, { angle, x, y, w, h, W, H }, label, onProgress, signal, {}, under);
  }
  if (hasOutside(d.history.current)) {
    // wat vroeger al bewaard werd, eerst weer uitvouwen; het kader schuift mee met het grotere canvas
    const { width: W, height: H } = d.history.current;
    const u = await revealAll(d, undefined, signal, false);
    if (u) {
      const a = (angle * Math.PI) / 180, dx = W / 2 - u.x - u.w / 2, dy = H / 2 - u.y - u.h / 2;
      x += dx * Math.cos(a) - dy * Math.sin(a) + u.w / 2 - W / 2;
      y += dx * Math.sin(a) + dy * Math.cos(a) + u.h / 2 - H / 2;
      x = Math.round(x);
      y = Math.round(y);
    }
  }
  if (angle) {
    // eerst draaien op een canvas waar de hele foto op past, dan pas uitsnijden
    const { width: W, height: H } = d.history.current;
    const p = ([[0, 0], [W, 0], [W, H], [0, H]] as Pt[]).map((q) => cropPoint({ angle, x: 0, y: 0, w: W, h: H, W, H }, q));
    const x0 = Math.floor(Math.min(x, ...p.map((q) => q[0]))), y0 = Math.floor(Math.min(y, ...p.map((q) => q[1])));
    const x1 = Math.ceil(Math.max(x + w, ...p.map((q) => q[0]))), y1 = Math.ceil(Math.max(y + h, ...p.map((q) => q[1])));
    await stepDocument(d, { angle, x: x0, y: y0, w: x1 - x0, h: y1 - y0, W, H }, label, onProgress, signal);
    x -= x0;
    y -= y0;
  }
  const { width: W, height: H } = d.history.current;
  await stepDocument(d, { angle: 0, x, y, w, h, W, H }, label, onProgress, signal, {}, under, 'keep');
}

/** Beeldgrootte: alle lagen herberekenen naar w × h (en/of alleen de resolutie voor afdrukken wijzigen). */
export async function resizeDocument(d: DocSession, w: number, h: number, interp: string, ppi?: number, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<boolean> {
  const st = d.history.current;
  const extra = ppi && ppi !== (st.ppi ?? 300) ? { ppi } : {};
  if (w === st.width && h === st.height) {
    if (!('ppi' in extra)) return false;
    d.commit({ ...st, ...extra }, 'Resolutie wijzigen');
    return true;
  }
  await stepDocument(d, { angle: 0, x: 0, y: 0, w, h, W: st.width, H: st.height, scale: interp }, 'Beeldgrootte', onProgress, signal, extra);
  return true;
}

/** Canvasgrootte: rand erbij of eraf. (ox, oy) = plaats van het oude beeld in het nieuwe; kleur = laag met alleen de rand. */
export async function canvasDocument(d: DocSession, w: number, h: number, ox: number, oy: number, color: [number, number, number] | null, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<boolean> {
  const st = d.history.current;
  if (w === st.width && h === st.height && !ox && !oy) return false;
  const grows = ox > 0 || oy > 0 || ox + st.width < w || oy + st.height < h;
  await stepDocument(d, { angle: 0, x: -ox, y: -oy, w, h, W: st.width, H: st.height }, 'Canvasgrootte', onProgress, signal, {}, (layers) => {
    if (!color || !grows) return layers;
    return [...layers, newPixelLayer('Rand', borderTiles(d, w, h, { x: ox, y: oy, w: st.width, h: st.height }, color))];
  });
  return true;
}

/** Effen kleur overal behalve in de rechthoek `hole`. */
function borderTiles(d: DocSession, w: number, h: number, hole: Rect, color: [number, number, number]): Record<string, TileRef> {
  const out: Record<string, TileRef> = {};
  const px = [...color.map(toHalf), toHalf(1)];
  for (const key of allTileKeys({ width: w, height: h })) {
    const [tx, ty] = parseKey(key);
    const X = tx * TILE, Y = ty * TILE;
    const x0 = Math.max(X, hole.x), y0 = Math.max(Y, hole.y), x1 = Math.min(X + TILE, w, hole.x + hole.w), y1 = Math.min(Y + TILE, h, hole.y + hole.h);
    if (x1 <= x0 || y1 <= y0) {
      out[key] = { solid: [...color, 1] };
      continue;
    }
    if (x0 === X && y0 === Y && x1 === Math.min(X + TILE, w) && y1 === Math.min(Y + TILE, h)) continue;
    const buf = new Uint16Array(TILE * TILE * 4);
    for (let y = Y; y < Math.min(Y + TILE, h); y++)
      for (let x = X; x < Math.min(X + TILE, w); x++) if (x < x0 || x >= x1 || y < y0 || y >= y1) buf.set(px, ((y - Y) * TILE + x - X) * 4);
    out[key] = d.tiles.upload('color', buf, 0, TILE * 8, TILE, TILE);
  }
  d.tiles.flushMips();
  return out;
}

/** Een verschuiving mee draaien of spiegelen. */
export const turnAt = (c: CropStep, v: [number, number]): [number, number] => {
  const o = cropPoint(c, [0, 0]), p = cropPoint(c, v);
  return [p[0] - o[0], p[1] - o[1]];
};

const TURN_NL: Record<Turn, string> = { cw: 'Foto 90° rechtsom draaien', ccw: 'Foto 90° linksom draaien', half: 'Foto 180° draaien', flipH: 'Foto horizontaal spiegelen', flipV: 'Foto verticaal spiegelen' };

/** De hele foto draaien of spiegelen, met alle lagen en het canvas mee; geen enkele pixel wordt herrekend. */
export async function turnDocument(d: DocSession, turn: Turn, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const st = d.history.current;
  await stepDocument(d, turnStep(st.width, st.height, turn), TURN_NL[turn], onProgress, signal);
}

/** Voert een wijziging van de documentmaat uit op alles wat erin zit (één stap in de geschiedenis). */
export async function stepDocument(d: DocSession, c: CropStep, label: string, onProgress?: (f: number) => void, signal?: AbortSignal, extra: Partial<DocState> = {}, finish: (layers: Layer[]) => Layer[] = (l) => l, outside: 'keep' | 'reveal' | null = null): Promise<void> {
  const st = d.history.current;
  const angle = c.angle;
  const isCrop = !c.scale && !c.turn && c.x >= 0 && c.y >= 0 && c.x + c.w <= c.W && c.y + c.h <= c.H;
  let total = 0, done = 0;
  const count = (ls: Layer[]) => ls.forEach((l) => (total++, l.kind === 'group' && count(l.children)));
  count(st.layers);
  const one = async (l: Layer): Promise<Layer> => {
    if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const k = c.scale ? Math.sqrt((c.w * c.h) / (c.W * c.H)) : 1;
    const soft = <T extends { feather?: number }>(m: T): T => (m.feather ? { ...m, feather: m.feather * k } : m);
    const mask = l.mask && soft({
      ...l.mask,
      tiles: outside === 'reveal' && l.mask.outside ? await weaveMask(d, l, l.mask, c, signal) : await cropMask(d, l.mask.tiles, l.mask.fill, c, signal),
      outside: outside === 'reveal' ? undefined : outside ? keepOutside(l.mask.tiles, c, l.at) : await stepOutside(l.mask.outside, c, (t, s) => cropMask(d, t, l.mask!.fill, s, signal)),
    });
    let out: Layer;
    if (l.kind === 'group') out = { ...l, mask, children: await all(l.children) };
    else if (l.kind === 'adjust') out = { ...l, mask };
    else {
      const back = outside === 'reveal' && l.outside && !l.smart;
      const px = l.smart ? await cropSmart(d, l, c, signal) : { tiles: back ? await weaveColor(d, l, c, signal) : await cropColor(d, l.tiles, c, signal) };
      const kept = l.smart || outside === 'reveal' ? undefined : outside ? keepOutside(l.tiles, c, l.at, l.raw?.crops ?? []) : await stepOutside(l.outside, c, (t, s) => cropColor(d, t, s, signal));
      const fx = c.scale && l.style ? { style: scaleStyle(l.style, k) } : {};
      out = { ...l, mask, ...px, outside: kept, ...fx, ...(l.raw ? { raw: { ...l.raw, crops: back ? wovenCrops(l, c) : [...(l.raw.crops ?? []), c] } } : {}) };
    }
    const vec = mapVector(l, (p) => cropPoint(c, p)).vectorMask;
    if (vec) out = { ...out, vectorMask: soft(vec) };
    out = { ...out, ...mapBoard(l, (p) => cropPoint(c, p)), ...(l.at && c.scale ? { at: [l.at[0] * k, l.at[1] * k] } : l.at && c.turn ? { at: turnAt(c, l.at) } : {}) } as Layer;
    onProgress?.(++done / total);
    return out;
  };
  const all = async (ls: Layer[]) => {
    const r: Layer[] = [];
    for (const l of ls) r.push(await one(l));
    return r;
  };
  const layers = finish(await all(st.layers));
  const channels: AlphaChannel[] | undefined = st.channels && [];
  for (const ch of st.channels ?? []) channels!.push({ ...ch, tiles: await cropMask(d, ch.tiles, 0, c, signal) });
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const f = (p: Pt) => cropPoint(c, p);
  let selection: Selection | null = null;
  const sel = st.quickMask ?? st.selection;
  if (sel && !isCrop && !angle) {
    const t = Object.fromEntries(Object.entries(await cropMask(d, sel.tiles, 0, c, signal)).filter(([, r]) => typeof r === 'string' || r.solid > 0));
    if (Object.keys(t).length) selection = { tiles: t };
  }
  const next: DocState = {
    ...st,
    ...extra,
    width: c.w,
    height: c.h,
    layers,
    selection,
    ...(st.quickMask ? { quickMask: null } : {}),
    lastSelection: null,
    // na draaien liggen hulplijnen niet meer recht; ze verdwijnen dan
    guides: angle ? { h: [], v: [] } : c.turn === 'cw' || c.turn === 'ccw' ? { h: st.guides.v.map((x) => f([x, 0])[1]), v: st.guides.h.map((y) => f([0, y])[0]) } : { h: st.guides.h.map((y) => f([0, y])[1]).filter((y) => y >= 0 && y <= c.h), v: st.guides.v.map((x) => f([x, 0])[0]).filter((x) => x >= 0 && x <= c.w) },
    ...(channels ? { channels } : {}),
    ...(st.comps && c.scale ? { comps: st.comps.map((x) => scaleComp(x, Math.sqrt((c.w * c.h) / (c.W * c.H)))) } : {}),
    ...(st.comps && c.turn ? { comps: st.comps.map((x) => ({ ...x, layers: Object.fromEntries(Object.entries(x.layers).map(([id, l]) => [id, { ...l, at: turnAt(c, l.at) }])) })) } : {}),
    // meetpunten en notities die buiten de nieuwe foto vallen, verdwijnen (een notitie blijft dan aan de rand)
    ...(st.samplers ? { samplers: st.samplers.map((q) => f([q.x, q.y])).filter(([x, y]) => x >= 0 && y >= 0 && x < c.w && y < c.h).map(([x, y]) => ({ x, y })) } : {}),
    ...(st.notes ? { notes: st.notes.map((q) => { const [x, y] = f([q.x, q.y]); return { ...q, x: Math.max(0, Math.min(c.w - 1, x)), y: Math.max(0, Math.min(c.h - 1, y)) }; }) } : {}),
    ...(st.paths ? { paths: st.paths.map((p) => ({ ...p, subpaths: p.subpaths.map((sp) => mapSubPath(sp, f)) })) } : {}),
  };
  d.commit(next, label);
}
