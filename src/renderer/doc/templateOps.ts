// Kant-en-klare ontwerpen: een document opbouwen uit een beschrijving, en daarna foto's, teksten en kleuren wijzigen.
// Elke laag is een gewone laag van YeluStudio. Een foto is een slim object met de hele foto erbij, zodat je ze in haar
// kader kunt verschuiven of vervangen, ook na het opnieuw openen.
import { defaultArt, withLook } from '../../core/art';
import { convertColor } from '../../core/color';
import { newDesign } from '../../core/design';
import { find, flatList, newAdjustLayer, newPixelLayer, updateLayer, type DocState, type Layer, type LayerSlot, type PixelLayer, type ShapeStyle, type SmartObject, type TextInfo, type TileRef } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { TEMPLATE_FORMATS, framePath, reflow, type PhotoTone, type PhotoView, type Template, type TemplateFormat, type TemplateLayer } from '../../core/templates';
import type { SpaceId, YeluApi } from '../../shared/api';
import { subjectShape } from '../app/ai';
import type { Gpu } from '../gpu/gpu';
import { applyLook, lookOf, LOOKS } from './chromeLooks';
import { applyDesign } from './designOps';
import { asSmart, renderSmart } from './filterOps';
import { FX_DEFAULTS } from './layerStyles';
import { gatherColor, gatherMask, scatterColor } from './region';
import { DocSession } from './session';
import { pathShape, shapePath, shapeSource } from './shapeOps';
import { renderSky, SKY_PRESETS } from './skies';
import { DEFAULT_TEXT_STYLE, drawText, loadTextFonts, makeTextLayer, rebuildText } from './textOps';

type PhotoSlot = Extract<LayerSlot, { kind: 'photo' }>;
type TextSlot = Extract<LayerSlot, { kind: 'text' }>;
export interface PhotoPixels { px: Uint16Array; w: number; h: number; space: SpaceId; /** uitgeknipt onderwerp, 0..1 per pixel; pas berekend als een kader het vraagt */ alpha?: Float32Array }
export interface TemplateFill { photos: Record<string, PhotoPixels | undefined>; texts: Record<string, string | undefined>; views?: Record<string, PhotoView>; colors?: Record<string, string> }

const stop = (s?: AbortSignal) => { if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError'); };
const clean = (t: Record<string, TileRef | undefined>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) as Record<string, TileRef>;
let table: Float32Array | null = null;
const floats = () => (table ??= Float32Array.from({ length: 65536 }, (_, i) => { const v = fromHalf(i); return Number.isFinite(v) ? v : 0; }));

// ---------- foto's ----------

/** Het beeld van een document als foto voor een ontwerp, niet groter dan nodig. */
export async function photoFrom(d: DocSession, o: { long: number; cut: boolean; progress?: (f: number) => void; signal?: AbortSignal }): Promise<PhotoPixels> {
  const { width: W, height: H, space } = d.history.current, T = floats();
  let mask: Uint16Array | null = null;
  const all = new Uint16Array(await d.compositePixels(undefined, o.signal));
  stop(o.signal);
  // een beeld met een doorzichtige achtergrond is al uitgeknipt
  let clear = 0;
  for (let i = 3; i < all.length; i += 64) if (all[i] < 0x3400) clear++;
  const free = clear > (all.length / 64) * 0.02;
  if (o.cut && !free) {
    const sel = await subjectShape(d, (f) => o.progress?.(f * 0.8), o.signal ?? new AbortController().signal);
    stop(o.signal);
    if (sel) mask = await gatherMask(d, sel.tiles, 0, { x: 0, y: 0, w: W, h: H }, o.signal);
  }
  const n = Math.max(1, Math.floor(Math.max(W, H) / o.long)), w = Math.floor(W / n), h = Math.floor(H / n);
  const px = n === 1 ? all : new Uint16Array(w * h * 4), alpha = mask ? new Float32Array(w * h) : undefined;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (n > 1) for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) s += T[all[((y * n + v) * W + x * n + u) * 4 + c]];
        px[i * 4 + c] = toHalf(s / (n * n));
      }
      if (mask) { let s = 0; for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) s += T[mask[(y * n + v) * W + x * n + u]]; const a = s / (n * n); alpha![i] = a < 0.04 ? 0 : a; }
    }
  o.progress?.(1);
  return { px, w, h, space, alpha: alpha ?? (o.cut && free ? Float32Array.from({ length: w * h }, (_, i) => (px[i * 4 + 3] ? 1 : 0)) : undefined) };
}

/** De foto bewaren bij haar laag; een uitgeknipte foto wordt eerst op maat van het onderwerp gesneden. */
async function store(d: DocSession, p: PhotoPixels, cut: boolean): Promise<NonNullable<PhotoSlot['src']>> {
  const T = floats();
  let { w, h } = p, x0 = 0, y0 = 0;
  if (cut && p.alpha) {
    let a = w, b = h, c = -1, e = -1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (p.alpha[i] > 0.1) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; }
    if (c >= a) { x0 = Math.max(0, a - 2); y0 = Math.max(0, b - 2); w = Math.min(p.w, c + 3) - x0; h = Math.min(p.h, e + 3) - y0; }
  }
  const out = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y + y0) * p.w + x + x0) * 4, o = (y * w + x) * 4;
    out[o] = p.px[s]; out[o + 1] = p.px[s + 1]; out[o + 2] = p.px[s + 2];
    out[o + 3] = cut && p.alpha ? toHalf(T[p.px[s + 3]] * p.alpha[s / 4]) : p.px[s + 3];
  }
  const space = d.history.current.space, px = p.space === space ? out : new Uint16Array(await d.api.convertPixels(p.space, space, out.buffer as ArrayBuffer));
  return { tiles: clean(scatterColor(d, px, { x: 0, y: 0, w, h })), w, h };
}

/** Welk stuk van de foto in het kader valt, in fotopixels. Uitgeknipt: het hele onderwerp past erin. */
export function cropOf(src: { w: number; h: number }, f: { w: number; h: number }, v: PhotoView, cut?: boolean) {
  const z = (cut ? Math.max(src.w / f.w, src.h / f.h) : Math.min(src.w / f.w, src.h / f.h)) / Math.max(0.2, v.zoom), w = f.w * z, h = f.h * z;
  return { x: (src.w - w) * v.fx, y: (src.h - h) * v.fy, w, h };
}

function applyTone(px: Uint16Array, tone: PhotoTone) {
  const T = floats(), k = 1 + (tone.contrast ?? 0) / 50, b = (tone.bright ?? 0) / 200;
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255), duo = tone.duo?.map(hex);
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    let r = T[px[i]], g = T[px[i + 1]], u = T[px[i + 2]];
    if (tone.bw || duo) r = g = u = 0.3 * r + 0.59 * g + 0.11 * u;
    const f = (v: number) => Math.min(1, Math.max(0, (v - 0.5) * k + 0.5 + b));
    r = f(r); g = f(g); u = f(u);
    if (duo) { const t = r; r = duo[0][0] + (duo[1][0] - duo[0][0]) * t; g = duo[0][1] + (duo[1][1] - duo[0][1]) * t; u = duo[0][2] + (duo[1][2] - duo[0][2]) * t; }
    px[i] = toHalf(r); px[i + 1] = toHalf(g); px[i + 2] = toHalf(u);
  }
}

/** Vult de vorm van het kader in alfa; `null` = gewone rechthoek. */
function frameMask(f: PhotoSlot['frame'], w: number, h: number): Uint8ClampedArray | null {
  const subs = framePath(f), r = f.r;
  if (!subs && !(Array.isArray(r) ? r.some((v) => v > 0) : r)) return null;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale(w / f.w, h / f.h);
  if (subs) {
    const s = pathShape(subs, { fill: '#fff' } as ShapeStyle);
    if (s) g.fill(shapePath(s), 'evenodd');
  } else { g.beginPath(); g.roundRect(0, 0, f.w, f.h, r); g.fill(); }
  return g.getImageData(0, 0, w, h).data;
}

/** De inhoud van een fotokader: het juiste stuk foto, in de vorm en de tint van het kader. */
async function photoSource(d: DocSession, slot: PhotoSlot): Promise<Pick<SmartObject, 'tiles' | 'bounds'>> {
  const f = slot.frame;
  let w: number, h: number, px: Uint16Array;
  if (slot.src) {
    const c = cropOf(slot.src, f, slot.view, slot.cut), x = Math.round(c.x), y = Math.round(c.y);
    w = Math.max(1, Math.round(c.w)); h = Math.max(1, Math.round(c.h));
    const X = Math.max(0, x), Y = Math.max(0, y), X1 = Math.min(slot.src.w, x + w), Y1 = Math.min(slot.src.h, y + h);
    px = new Uint16Array(w * h * 4);
    if (X1 > X && Y1 > Y) {
      const got = await gatherColor(d, slot.src.tiles, { x: X, y: Y, w: X1 - X, h: Y1 - Y });
      for (let v = 0; v < Y1 - Y; v++) px.set(got.subarray(v * (X1 - X) * 4, (v + 1) * (X1 - X) * 4), ((v + Y - y) * w + X - x) * 4);
    }
    if (slot.flip) for (let v = 0; v < h; v++) for (let u = 0; u < w >> 1; u++) for (let k = 0; k < 4; k++) { const a = (v * w + u) * 4 + k, b = (v * w + w - 1 - u) * 4 + k, t = px[a]; px[a] = px[b]; px[b] = t; }
    if (slot.tone) applyTone(px, slot.tone);
  } else {
    // nog geen foto: een grijs vlak met een lichte hoek, zodat het kader te zien is
    w = Math.max(2, Math.round(f.w / 4)); h = Math.max(2, Math.round(f.h / 4));
    px = new Uint16Array(w * h * 4);
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { const g = toHalf(0.62 + 0.14 * (u / w + v / h - 1)), o = (v * w + u) * 4; px[o] = px[o + 1] = px[o + 2] = g; px[o + 3] = 0x3c00; }
  }
  const m = frameMask(f, w, h), T = floats();
  if (m) for (let i = 3; i < px.length; i += 4) if (m[i] < 255) px[i] = m[i] ? toHalf((T[px[i]] * m[i]) / 255) : 0;
  return { tiles: clean(scatterColor(d, px, { x: 0, y: 0, w, h })), bounds: { x: 0, y: 0, w, h } };
}

/** Berekent een fotolaag opnieuw; plaats, draaiing en effecten van de laag blijven. */
async function rebuildPhoto(d: DocSession, l: PixelLayer, slot: PhotoSlot, signal?: AbortSignal): Promise<Partial<PixelLayer>> {
  const src = await photoSource(d, slot), b = l.smart!.bounds;
  const transform = l.smart!.transform ?? { quad: [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]] as [number, number][] };
  const smart = { ...l.smart!, ...src, transform };
  return { slot, smart, tiles: await renderSmart(d, smart, undefined, signal) };
}

// ---------- opbouwen ----------

const push = (d: DocSession, l: Layer) => { const st = d.history.current; d.commit({ ...st, layers: [l, ...st.layers], activeLayerId: l.id, selectedIds: undefined }, l.name); };

function softLayer(d: DocSession, o: Extract<TemplateLayer, { k: 'soft' }>): PixelLayer | null {
  const st = d.history.current, pad = (o.blur ?? 0) * 1.5, x0 = Math.max(0, Math.floor(o.x - pad)), y0 = Math.max(0, Math.floor(o.y - pad));
  const x1 = Math.min(st.width, Math.ceil(o.x + o.w + pad)), y1 = Math.min(st.height, Math.ceil(o.y + o.h + pad));
  if (x1 <= x0 || y1 <= y0) return null;
  // op tegelgrenzen beginnen
  const X = Math.floor(x0 / 512) * 512, Y = Math.floor(y0 / 512) * 512, W = x1 - X, H = y1 - Y, px = new Uint16Array(W * H * 4);
  const rgb = (c: string) => convertColor([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number], 'srgb', st.space);
  const stops = (o.grad ?? [[o.c ?? '#000000', 1] as [string, number]]).map(([c, a], i, all): { c: number[]; a: number; t: number } => ({ c: rgb(c), a, t: i / Math.max(1, all.length - 1) }));
  const an = ((o.angle ?? 0) * Math.PI) / 180, sx = Math.sin(an), sy = Math.cos(an), len = Math.abs(sx) * o.w + Math.abs(sy) * o.h, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const s01 = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); }, e = Math.max(1, (o.blur ?? 0) * 3);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const u = x + 0.5 - cx, v = y + 0.5 - cy;
    let a: number;
    if (o.oval) { const r = Math.hypot(u / (o.w / 2), v / (o.h / 2)), dist = (1 - r) * Math.min(o.w, o.h) / 2; a = s01((dist + e / 2) / e); }
    else a = s01((o.w / 2 - Math.abs(u) + e / 2) / e) * s01((o.h / 2 - Math.abs(v) + e / 2) / e);
    const t = Math.min(1, Math.max(0, (u * sx + v * sy) / len + 0.5));
    let i = 0;
    while (i < stops.length - 2 && t > stops[i + 1].t) i++;
    const p = stops[i], q = stops[Math.min(stops.length - 1, i + 1)], f = q.t > p.t ? (t - p.t) / (q.t - p.t) : 0;
    a *= p.a + (q.a - p.a) * f;
    if (a <= 1 / 4096) continue;
    const k = ((y - Y) * W + x - X) * 4;
    for (let c = 0; c < 3; c++) px[k + c] = toHalf(p.c[c] + (q.c[c] - p.c[c]) * f);
    px[k + 3] = toHalf(a);
  }
  return newPixelLayer(o.name ?? 'Schaduw', clean(scatterColor(d, px, { x: X, y: Y, w: W, h: H })));
}

/** De grootte waarbij de tekst binnen haar breedte past. */
function fitSize(info: TextInfo, max: number | undefined, size: number): TextInfo {
  const k = size / info.size, next = { ...info, size, tracking: info.tracking * k };
  if (!max || info.fit) return next;
  const r = drawText({ ...next, x: 4000, y: 4000 });
  if (!r || r.w <= max) return next;
  const s = max / r.w;
  return { ...next, size: next.size * s, tracking: next.tracking * s };
}

const turned = (b: { x: number; y: number; w: number; h: number }, rot: number): SmartObject['transform'] => {
  const a = (rot * Math.PI) / 180, cx = b.x + b.w / 2, cy = b.y + b.h / 2, at = (x: number, y: number): [number, number] => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
  return { quad: [at(-b.w / 2, -b.h / 2), at(b.w / 2, -b.h / 2), at(b.w / 2, b.h / 2), at(-b.w / 2, b.h / 2)] };
};

async function textLayer(d: DocSession, o: Extract<TemplateLayer, { k: 'text' }>, text: string): Promise<PixelLayer | null> {
  const size = o.size ?? 100, tr = o.set?.tracking ?? 0;
  let info: TextInfo = { ...DEFAULT_TEXT_STYLE, font: 'Archivo', color: '#ffffff', ...o.set, size, tracking: tr * size, content: text, vertical: false, x: o.x, y: o.y, ...(o.fit && { fit: o.fit, align: o.set?.align ?? 'center' }) };
  await loadTextFonts(info);
  if (!o.fit) {
    info = fitSize(info, o.max, size);
    // de letters zelf op de gevraagde plaats, niet hun regelvak
    const r = drawText({ ...info, x: 4000, y: 4000 });
    if (!r) return null;
    const ax = info.align === 'center' ? r.x + r.w / 2 : info.align === 'right' ? r.x + r.w : r.x;
    info = { ...info, x: 4000 + o.x - ax, y: 4000 + o.y - (o.v === 'mid' ? r.y + r.h / 2 : o.v === 'bottom' ? r.y + r.h : r.y) };
  }
  const l = await makeTextLayer(d, info);
  if (!l) return null;
  const slot: LayerSlot = { kind: 'text', id: o.id ?? l.id, label: o.label ?? 'Tekst', max: o.max, size };
  if (!o.rot) return { ...l, slot };
  const smart = { ...l.smart!, transform: turned(l.smart!.bounds, o.rot) };
  return { ...l, slot, smart, tiles: await renderSmart(d, smart) };
}

const recolored = <T,>(v: T, map: Record<string, string>): T => {
  if (typeof v === 'string') return (/^#[0-9a-f]{6}$/i.test(v) ? (map[v.toLowerCase()] ?? v) : v) as T;
  if (Array.isArray(v)) return v.map((x) => recolored(x, map)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, recolored(x, map)])) as T;
  return v;
};

/** Zet een beschreven laag in het document, met haar stijl en effecten. */
async function addLayer(d: DocSession, o: TemplateLayer, fill: TemplateFill, stored: Map<string, NonNullable<PhotoSlot['src']>>, signal?: AbortSignal) {
  const st = d.history.current;
  let l: Layer | null = null;
  if (o.k === 'fill') l = newAdjustLayer(o.name ?? 'Achtergrond', { type: 'fillColor', color: o.c });
  else if (o.k === 'art') l = newAdjustLayer(o.name ?? 'Verloop', { ...withLook(defaultArt(), o.look), ...o.set });
  else if (o.k === 'sky') {
    const sky = renderSky(SKY_PRESETS.find((s) => s.id === o.sky)!, st.space, st.width, st.height);
    l = newPixelLayer(o.name ?? 'Lucht', clean(scatterColor(d, sky.px, { x: 0, y: 0, w: sky.w, h: sky.h })));
  } else if (o.k === 'soft') l = softLayer(d, o);
  else if (o.k === 'shape') {
    const s = pathShape(o.subs, { fill: o.fill ?? null, stroke: o.stroke ?? null, strokeWidth: o.sw ?? 0, radius: 0, sides: 5, star: false, starDepth: 0.5, custom: '', arrow: false, ...(o.dash && { dash: o.dash }), ...(o.round && { cap: 'round', join: 'round' }) } as unknown as ShapeStyle, o.rule);
    const src = s && shapeSource(d, s);
    if (s && src) { const smart: SmartObject = { ...src, transform: null, filters: [] }; l = { ...newPixelLayer(o.name ?? 'Vorm', await renderSmart(d, smart)), smart, shape: { ...s } }; }
  } else if (o.k === 'text') l = await textLayer(d, o, fill.texts[o.id ?? ''] ?? o.t);
  else {
    const p = fill.photos[o.id], key = `${o.id}:${o.cut ? 1 : 0}`;
    if (p && !stored.has(key)) stored.set(key, await store(d, p, !!o.cut));
    const slot: PhotoSlot = { kind: 'photo', id: o.id, label: o.label ?? 'Foto', frame: { w: o.w, h: o.h, r: o.r, subs: o.subs }, view: fill.views?.[o.id] ?? { zoom: o.zoom ?? 1, fx: o.fx ?? 0.5, fy: o.fy ?? 0.5 }, cut: o.cut, flip: o.flip, tone: o.tone, src: stored.get(key) };
    const smart: SmartObject = { ...(await photoSource(d, slot)), transform: turned(o, o.rot ?? 0), filters: [] };
    l = { ...newPixelLayer(o.name ?? slot.label, await renderSmart(d, smart, undefined, signal)), smart, slot };
  }
  if (!l) return;
  stop(signal);
  if (o.name) l.name = o.name;
  if (o.op != null) l.opacity = o.op;
  if (o.blend) l.blend = o.blend as Layer['blend'];
  if (o.clip) l.clipped = true;
  if (o.style) l.style = Object.fromEntries(Object.entries(o.style).map(([k, v]) => [k, { ...FX_DEFAULTS[k as keyof typeof FX_DEFAULTS], ...(v as object) }])) as Layer['style'];
  push(d, l);
  if (o.design && l.kind === 'pixel') {
    const [family, style, values, colors, seed] = o.design, p = newDesign(family, style, seed ?? 1);
    Object.assign(p.values, values);
    if (colors) p.colors = [...colors];
    await applyDesign(d, find(d.history.current.layers, l.id)!.layer as PixelLayer, p, { whole: true, signal });
    // de gekozen laagstijl telt mee bovenop het effect
    if (o.style) d.commit(updateLayer(d.history.current, l.id, { style: l.style }), l.name);
  }
  if (o.k === 'text' && o.look) {
    const look = LOOKS.find((x) => x.id === o.look);
    if (look) await applyLook(d, look);
  }
}

/** Maakt een nieuw document van een ontwerp. */
export async function buildTemplate(gpu: Gpu, api: YeluApi, t: Template, format: string | TemplateFormat, fill: TemplateFill, o: { progress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<DocSession> {
  const f = typeof format === 'object' ? format : (TEMPLATE_FORMATS.find((x) => x.id === format) ?? TEMPLATE_FORMATS[0]);
  const list = recolored(reflow(t.layers(), t, f), fill.colors ?? {});
  const base = newPixelLayer('Basis', {});
  const d = await DocSession.fromTree(gpu, api, { title: t.nl, width: f.w, height: f.h, space: 'srgb' }, async () => ({ layers: [base] }), 'Ontwerp');
  try {
    const stored = new Map<string, NonNullable<PhotoSlot['src']>>();
    for (let i = 0; i < list.length; i++) {
      stop(o.signal);
      await addLayer(d, list[i], fill, stored, o.signal);
      o.progress?.((i + 1) / list.length);
    }
    const st = d.history.current, layers = st.layers.filter((l) => l.id !== base.id);
    d.history.reset({ ...st, layers, activeLayerId: layers.find((l) => l.kind === 'pixel' && l.text)?.id ?? layers[0].id, selectedIds: undefined, template: { id: t.id, format: f.id, ...(fill.colors && Object.keys(fill.colors).length && { colors: fill.colors }) } } as DocState, `Ontwerp: ${t.nl}`);
    d.scheduleAutosave();
    return d;
  } catch (e) {
    await d.close();
    throw e;
  }
}

// ---------- invullen in een open document ----------

export interface OpenField { id: string; label: string; layers: PixelLayer[] }
/** De foto's en teksten van een document. Teksten die niet van een ontwerp komen, doen ook mee. */
export function openFields(st: DocState): { photos: (OpenField & { slot: PhotoSlot })[]; texts: (OpenField & { text: string })[] } {
  const photos = new Map<string, OpenField & { slot: PhotoSlot }>(), texts = new Map<string, OpenField & { text: string }>();
  for (const l of flatList(st.layers)) {
    if (l.kind !== 'pixel') continue;
    if (l.slot?.kind === 'photo' && l.smart) { const h = photos.get(l.slot.id); if (h) h.layers.push(l); else photos.set(l.slot.id, { id: l.slot.id, label: l.slot.label, layers: [l], slot: l.slot }); }
    else if (l.text && l.smart) { const id = l.slot?.id ?? l.id, h = texts.get(id); if (h) h.layers.push(l); else texts.set(id, { id, label: l.slot?.label ?? 'Tekst', layers: [l], text: l.text.content }); }
  }
  return { photos: [...photos.values()].reverse(), texts: [...texts.values()].reverse() };
}

const patchAll = (st: DocState, patches: Map<string, Partial<PixelLayer>>): DocState => { let n = st; for (const [id, p] of patches) n = updateLayer(n, id, p as Partial<Layer>); return n; };

/** Zet een andere foto in een kader (en in elk ander kader met dezelfde foto). */
export async function setPhoto(d: DocSession, id: string, p: PhotoPixels, signal?: AbortSignal) {
  const f = openFields(d.history.current).photos.find((x) => x.id === id);
  if (!f) return;
  const src = new Map<boolean, NonNullable<PhotoSlot['src']>>(), out = new Map<string, Partial<PixelLayer>>();
  for (const l of f.layers) {
    const s = l.slot as PhotoSlot, cut = !!s.cut;
    if (!src.has(cut)) src.set(cut, await store(d, p, cut));
    out.set(l.id, await rebuildPhoto(d, l, { ...s, src: src.get(cut), view: { zoom: 1, fx: 0.5, fy: 0.5 } }, signal));
  }
  stop(signal);
  d.commit(patchAll(d.history.current, out), 'Foto in ontwerp');
}

/** Verschuift of vergroot een foto in haar kader. */
export async function setPhotoView(d: DocSession, id: string, view: PhotoView, signal?: AbortSignal, merge?: string) {
  const f = openFields(d.history.current).photos.find((x) => x.id === id);
  if (!f) return;
  const out = new Map<string, Partial<PixelLayer>>();
  for (const l of f.layers) out.set(l.id, await rebuildPhoto(d, l, { ...(l.slot as PhotoSlot), view }, signal));
  stop(signal);
  d.commit(patchAll(d.history.current, out), 'Foto verschuiven', merge);
}

/** Andere tekst in alle lagen met dit veld; te lange tekst wordt kleiner gezet. */
export async function setFieldText(d: DocSession, id: string, text: string, signal?: AbortSignal) {
  const f = openFields(d.history.current).texts.find((x) => x.id === id);
  if (!f || !text.trim()) return;
  const out = new Map<string, Partial<PixelLayer>>(), looks = new Map<string, string>();
  for (const l of f.layers) {
    if (l.text!.content === text) continue;
    const s = l.slot as TextSlot | undefined, plain = { ...l.text!, content: text, runs: undefined };
    await loadTextFonts(plain);
    const patch = await rebuildText(d, l, s?.max ? fitSize(plain, s.max, Math.max(plain.size, s.size ?? plain.size)) : plain);
    stop(signal);
    if (!patch) continue;
    out.set(l.id, patch);
    const g = lookOf(d.history.current.layers, l.id);
    if (g?.look) looks.set(l.id, g.look.id);
  }
  if (!out.size) return;
  const active = d.history.current.activeLayerId, merge = `ontwerp-tekst-${id}-${Date.now()}`;
  d.commit(patchAll(d.history.current, out), 'Tekst in ontwerp', merge);
  // chroom volgt de nieuwe letters
  for (const [lid, look] of looks) {
    d.commit({ ...d.history.current, activeLayerId: lid, selectedIds: undefined }, 'Tekst in ontwerp', merge);
    await applyLook(d, LOOKS.find((x) => x.id === look)!);
  }
  if (looks.size && active && find(d.history.current.layers, active)) d.commit({ ...d.history.current, activeLayerId: active }, 'Tekst in ontwerp', merge);
}

const HEX = /^#[0-9a-f]{6}$/i;
/** Waar in een laag haar kleuren staan (niet in de foto zelf). */
const colorParts = (l: Layer) => (l.kind === 'adjust' ? [l.adjust, l.style] : l.kind === 'pixel' ? [l.text, l.shape && { fill: l.shape.fill, stroke: l.shape.stroke }, l.style, ...(l.smart?.filters.map((f) => f.params) ?? []), l.slot?.kind === 'photo' ? l.slot.tone : null] : [l.style]);

/** De kleuren van het ontwerp, de meest gebruikte eerst. */
export function paletteOf(st: DocState): string[] {
  const n = new Map<string, number>();
  const visit = (v: unknown) => {
    if (typeof v === 'string') { if (HEX.test(v)) n.set(v.toLowerCase(), (n.get(v.toLowerCase()) ?? 0) + 1); }
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  for (const l of flatList(st.layers)) if (l.visible && !lookOf(st.layers, l.id)) colorParts(l).forEach(visit);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 12);
}

/** Vervangt een kleur overal in het ontwerp. */
export async function recolor(d: DocSession, from: string, to: string, signal?: AbortSignal, merge?: string) {
  const map = { [from.toLowerCase()]: to.toLowerCase() }, has = (v: unknown): boolean => (typeof v === 'string' ? v.toLowerCase() === from.toLowerCase() : v && typeof v === 'object' ? Object.values(v).some(has) : false);
  const st = d.history.current, out = new Map<string, Partial<Layer>>();
  for (const l of flatList(st.layers)) {
    if (lookOf(st.layers, l.id) || !colorParts(l).some(has)) continue;
    if (l.kind !== 'pixel') { out.set(l.id, { ...(l.kind === 'adjust' && { adjust: recolored(l.adjust, map) }), ...(l.style && { style: recolored(l.style, map) }) } as Partial<Layer>); continue; }
    const patch: Partial<PixelLayer> = { ...(l.style && { style: recolored(l.style, map) }) };
    const filters = l.smart && recolored(l.smart.filters.map((f) => f.params), map);
    let smart = l.smart && { ...l.smart, filters: l.smart.filters.map((f, i) => ({ ...f, params: filters![i] })) };
    if (l.text && has(l.text)) Object.assign(patch, await rebuildText(d, { ...l, smart }, recolored(l.text, map)));
    else if (l.shape && has([l.shape.fill, l.shape.stroke])) {
      patch.shape = { ...l.shape, fill: recolored(l.shape.fill, map), stroke: recolored(l.shape.stroke, map) };
      const src = shapeSource(d, patch.shape!);
      if (src && smart) { smart = { ...smart, ...src }; Object.assign(patch, { smart, tiles: await renderSmart(d, smart, undefined, signal) }); }
    } else if (l.slot?.kind === 'photo' && has(l.slot.tone)) Object.assign(patch, await rebuildPhoto(d, { ...l, smart }, { ...l.slot, tone: recolored(l.slot.tone, map) }, signal));
    else if (smart && has(l.smart!.filters.map((f) => f.params))) Object.assign(patch, { smart, tiles: await renderSmart(d, smart, undefined, signal) });
    stop(signal);
    out.set(l.id, patch as Partial<Layer>);
  }
  if (!out.size) return;
  const next = patchAll(d.history.current, out as Map<string, Partial<PixelLayer>>), a = from.toLowerCase(), b = to.toLowerCase();
  // onthouden, zodat hetzelfde ontwerp in een ander formaat ook deze kleuren krijgt
  if (next.template) {
    const colors = Object.fromEntries(Object.entries(next.template.colors ?? {}).map(([k, v]) => [k, v === a ? b : v]));
    next.template = { ...next.template, colors: { ...colors, ...(!(a in colors) && { [a]: b }) } };
  }
  d.commit(next, 'Kleur van ontwerp', merge);
}

/** Maakt van een gewone fotolaag een invulbaar kader, voor een eigen ontwerp. */
export async function makePhotoSlot(d: DocSession, l: PixelLayer, label: string, signal?: AbortSignal) {
  const smart = l.smart ?? (await asSmart(d, l, signal)), b = smart.bounds;
  const px = await gatherColor(d, smart.tiles, { x: b.x, y: b.y, w: b.w, h: b.h }, signal);
  const src = { tiles: clean(scatterColor(d, px, { x: 0, y: 0, w: b.w, h: b.h })), w: b.w, h: b.h };
  const slot: PhotoSlot = { kind: 'photo', id: l.id, label, frame: { w: b.w, h: b.h }, view: { zoom: 1, fx: 0.5, fy: 0.5 }, src };
  const patch = await rebuildPhoto(d, { ...l, smart }, slot, signal);
  stop(signal);
  d.commit(updateLayer(d.history.current, l.id, patch as Partial<Layer>), 'Foto invulbaar maken');
}

/** De ingevulde waarden, om hetzelfde ontwerp in een ander formaat te maken. */
export async function readFill(d: DocSession): Promise<TemplateFill> {
  const { photos, texts } = openFields(d.history.current), space = d.history.current.space;
  const out: TemplateFill = { photos: {}, texts: Object.fromEntries(texts.map((t) => [t.id, t.text])), views: {}, colors: d.history.current.template?.colors };
  for (const p of photos) {
    // de volle foto van een gewoon kader; is er alleen een uitgeknipte, dan zit het onderwerp al vrij
    const l = p.layers.find((x) => !(x.slot as PhotoSlot).cut && (x.slot as PhotoSlot).src) ?? p.layers.find((x) => (x.slot as PhotoSlot).src), s = l?.slot as PhotoSlot | undefined;
    if (!s?.src) continue;
    const px = await gatherColor(d, s.src.tiles, { x: 0, y: 0, w: s.src.w, h: s.src.h });
    const cut = p.layers.find((x) => (x.slot as PhotoSlot).cut && (x.slot as PhotoSlot).src);
    let alpha: Float32Array | undefined;
    if (cut && l === cut) { const T = floats(); alpha = Float32Array.from({ length: s.src.w * s.src.h }, (_, i) => (T[px[i * 4 + 3]] > 0 ? 1 : 0)); }
    out.photos[p.id] = { px, w: s.src.w, h: s.src.h, space, alpha };
    if (p.layers.length === 1) out.views![p.id] = s.view;
  }
  return out;
}
