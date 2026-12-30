// PSD openen en opslaan met alles wat bewerkbaar kan blijven: lagen, groepen, maskers, aanpassingslagen,
// vullagen, laagstijlen, tekst, vormen, slimme objecten, tekengebieden, hulplijnen en paden.
// De pixels van elke laag gaan ook mee: zo ziet het beeld er meteen goed uit, ook zonder het lettertype.
import { DocSession } from '../doc/session';
import { UNBOUNDED, gatherColor, gatherMask, regionAround, wholeDoc, type Region } from '../doc/region';
import { fillPixels } from '../doc/artOps';
import { TILE, newAdjustLayer, newGroup, newId, newPixelLayer, type DocState, type Layer, type Mask, type PixelLayer, type SmartObject, type TextInfo } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import type { SpaceId } from '../../shared/api';
import type { PatternRef } from '../../core/adjust';
import { ui } from './store';
import { isFill } from '../../core/adjust';
import { convertColor, hexToRgb, rgbToHex } from '../../core/color';
import { applyH, corners, mulH, squareToQuad, type Pt } from '../../core/homography';
import { layoutLines } from '../../core/textLayout';
import { patternPixels, patternRef } from '../../core/pattern';
import { hasEffects, canStyle } from '../doc/layerStyles';
import { halfTable } from '../doc/transformOps';
import { renderSmart } from '../doc/filterOps';
import { FONT_GROUPS } from '../doc/fonts';
import { canvasMeasure, loadTextFonts, textSource } from '../doc/textOps';
import { pathShape, shapeContours, shapeSource } from '../doc/shapeOps';
import { toHalf } from '../../core/half';
import * as map from './psdMap';

const api = () => window.yelu;
type J = any;
const NONE = new ArrayBuffer(0);

interface PsdNode {
  index: number;
  name: string;
  kind: 'pixel' | 'group' | 'adjust';
  blend: BlendMode | 'passThrough';
  opacity: number;
  visible: boolean;
  clipped: boolean;
  hasMask?: boolean;
  maskEnabled?: boolean;
  expanded?: boolean;
  children?: PsdNode[];
  meta?: J;
}

export interface PsdInfo {
  w: number;
  h: number;
  depth: number;
  mode: string;
  space: SpaceId;
  profile: string | null;
  converted: boolean;
  layers: PsdNode[];
  doc: { ppi: number; light?: { angle: number; altitude: number }; guides: { h: number[]; v: number[] }; paths: { name: string; path: J }[] } | null;
  patterns: { id: string; name: string; w: number; h: number }[];
}

export interface PsdOpenResult {
  doc: DocSession;
  info: PsdInfo;
  /** wat anders of niet overgenomen is, in gewone taal (leeg = alles) */
  notes: string[];
  /** ziet er hetzelfde uit, maar is niet meer met zijn eigen instellingen aan te passen */
  soft: string[];
  /** het samengevoegde beeld staat er als verborgen laag bij */
  flat: boolean;
}

const abortCheck = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

function countNodes(ns: PsdNode[]): number {
  return ns.reduce((n, x) => n + 1 + (x.children ? countNodes(x.children) : 0), 0);
}

/** Telt gelijke meldingen: "tekst (als gewone pixels)" wordt "2× tekst (…)". */
class Tally {
  private n = new Map<string, number>();
  add(s: string) {
    this.n.set(s, (this.n.get(s) ?? 0) + 1);
  }
  get list() {
    return [...this.n].map(([s, n]) => (n > 1 ? `${n}× ${s}` : s));
  }
}

const KNOWN_FONTS = () => FONT_GROUPS.flatMap((g) => g.fonts);
/** Grootste patroon dat in het document past (het patroon zit in het project zelf). */
const PATTERN_LIMIT = 1024;

function usedPatterns(ns: PsdNode[], out = new Set<string>()): Set<string> {
  for (const n of ns) {
    const c = n.meta?.content;
    if (c?.type === 'fill' && c.v.Pattern) out.add(c.v.Pattern.id);
    for (const e of n.meta?.effects ?? []) {
      const id = e.PatternOverlay?.id ?? e.BevelEmboss?.texture?.id ?? e.Stroke?.paint?.Pattern?.id;
      if (id) out.add(id);
    }
    usedPatterns(n.children ?? [], out);
  }
  return out;
}

/** Opent een PSD of PSB als document met lagen. */
export async function openPsd(path: string, progress: (f: number) => void, signal?: AbortSignal): Promise<PsdOpenResult> {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const { head } = await api().engineCall('psd_open', { path, space: 'auto', fallback: ui().prefs.defaultSpace }, NONE);
  const info = head as unknown as PsdInfo;
  const title = path.split(/[\\/]/).pop() ?? 'PSD';
  const lost = new Tally(), soft = new Tally();
  const ctx: map.MapCtx = { space: info.space, ppi: info.doc?.ppi || 300, notes: new Set(), light: info.doc?.light ?? { angle: 120, altitude: 30 } };
  let flat = false;
  try {
    const total = Math.max(1, countNodes(info.layers));
    let done = 0;
    const patterns = new Map<string, PatternRef>();
    const wanted = usedPatterns(info.layers);
    for (const p of info.patterns ?? []) {
      if (!wanted.has(p.id) || p.w > PATTERN_LIMIT || p.h > PATTERN_LIMIT || !p.w || !p.h) continue;
      const px = new Uint8Array((await api().engineCall('psd_pattern', { pattern: p.id }, NONE)).payload);
      if (info.space !== 'srgb')
        for (let i = 0; i < px.length; i += 4) {
          const c = convertColor([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255], info.space, 'srgb');
          for (let k = 0; k < 3; k++) px[i + k] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
        }
      patterns.set(p.id, patternRef(p.name, { w: p.w, h: p.h, px }));
    }
    const pattern = (id: string) => patterns.get(id) ?? null;
    const doc = await DocSession.fromTree(gpu, api(), { title, width: info.w, height: info.h, space: info.space }, async (h) => {
      const s = h.session;
      const mask = async (n: PsdNode): Promise<Mask | null> => {
        if (!n.hasMask) return null;
        const r = await api().engineCall('psd_layer_mask', { index: n.index, tile: TILE }, NONE);
        if (!r.head.mask) return null;
        const R: Region = { x: r.head.x, y: r.head.y, w: r.head.w, h: r.head.h };
        const tiles = R.w > 0 && R.h > 0 ? h.mask(new Uint16Array(r.payload), R) : {};
        return { tiles, fill: r.head.fill, enabled: n.maskEnabled !== false };
      };
      const pixels = async (n: PsdNode): Promise<PixelLayer> => {
        const r = await api().engineCall('psd_layer_pixels', { index: n.index }, NONE);
        const { x, y, w, h: hh } = r.head;
        return w > 0 && hh > 0 ? h.pixels(n.name, new Uint8Array(r.payload), w, hh, x, y) : newPixelLayer(n.name, {});
      };
      const text = async (v: J): Promise<Partial<PixelLayer> | null> => {
        const fonts = KNOWN_FONTS();
        const t = map.textIn(v, ctx, (name, post) => map.matchFamily(name, post, fonts));
        if (!t) return null;
        let o: TextInfo = t.info;
        for (const f of new Set([o.font, ...(o.runs ?? []).map((r) => r.s?.font ?? o.font)])) if (!fonts.includes(f)) soft.add(`lettertype ${f} (niet in YeluStudio: de tekst verandert zodra je ze bewerkt)`);
        await loadTextFonts(o);
        if (t.baseline) {
          const first = layoutLines(o, canvasMeasure)[0];
          if (first) o = { ...o, y: o.y - first.base };
        }
        const src = textSource(s, o, t.matrix ? UNBOUNDED : undefined);
        if (!src) return null;
        let transform: SmartObject['transform'] = null;
        if (t.matrix) {
          const [a, b, c, d] = t.matrix, [ox, oy] = t.origin;
          transform = { quad: corners(src.bounds).map(([x, y]) => [ox + a * (x - ox) + c * (y - oy), oy + b * (x - ox) + d * (y - oy)] as Pt) };
        }
        return { text: o, smart: { ...src, transform, filters: [] } };
      };
      const shape = (v: J): Partial<PixelLayer> | null => {
        const q = map.shapeInMeta(v, ctx);
        if (!q) return null;
        const info = q.live ? { ...q.style, ...q.live } : pathShape(q.subs, q.style, q.rule === 'nonzero' ? 'nonzero' : undefined);
        const src = info && shapeSource(s, info);
        return src ? { shape: info!, smart: { ...src, transform: null, filters: [] } } : null;
      };
      const smart = async (n: PsdNode, v: J): Promise<Partial<PixelLayer> | null> => {
        if (!v.embedded || v.warp || v.filters || v.stack) return null;
        const r = await api().engineCall('psd_smart_pixels', { index: n.index }, NONE).catch(() => null);
        if (!r) return null;
        const w = r.head.w as number, hh = r.head.h as number;
        const [a, b, c, d, e, f] = v.transform as number[];
        const at = (p: Pt): Pt => (v.perspective ? applyH((v.perspective as number[]).flat(), p) : [a * p[0] + c * p[1] + e, b * p[0] + d * p[1] + f]);
        const src = h.source(new Uint8Array(r.payload), w, hh);
        const bounds = { x: 0, y: 0, w, h: hh };
        return { smart: { tiles: src.tiles, bounds, transform: { quad: corners(bounds).map(at) }, filters: [] } };
      };
      /** Een laag met pixels, en wat ervan bewerkbaar blijft. */
      const pixelLayer = async (n: PsdNode): Promise<PixelLayer | null> => {
        const base = await pixels(n);
        const c = n.meta?.content;
        const style = map.styleIn(n.meta?.effects ?? [], ctx, pattern);
        let extra: Partial<PixelLayer> | null = null;
        if (c) {
          if (c.type === 'text') extra = await text(c.v);
          else if (c.type === 'shape') extra = shape(c.v);
          else if (c.type === 'smart') extra = await smart(n, c.v);
          const name = c.type === 'text' ? 'tekst' : c.type === 'shape' ? 'vorm' : c.type === 'smart' ? 'slim object' : 'laag';
          if (!extra) {
            if (!Object.keys(base.tiles).length) return null;
            soft.add(`${name} "${n.name}" (als gewone pixels)`);
          }
        }
        const out: PixelLayer = { ...base, ...extra, ...(style && { style }) };
        // sommige programma's bewaren alleen de instellingen, geen pixels
        if (extra?.smart && !Object.keys(base.tiles).length) out.tiles = await renderSmart(s, extra.smart, undefined, signal);
        return out;
      };
      const build = async (nodes: PsdNode[]): Promise<Layer[]> => {
        const out: Layer[] = [];
        for (const n of nodes) {
          abortCheck(signal);
          const c = n.meta?.content;
          let layer: Layer | null = null;
          if (n.kind === 'group') {
            const g = newGroup(n.name, await build(n.children ?? []));
            g.expanded = n.expanded !== false;
            if (c?.type === 'artboard') {
              const { rect: r, background: b } = c.v;
              const color = b === 'White' ? '#ffffff' : b === 'Black' ? '#000000' : b?.Custom ? rgbToHex(convertColor(b.Custom.rgb, info.space, 'srgb')) : null;
              g.artboard = { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0, color };
            }
            if (g.artboard && n.meta?.effects?.length) lost.add(`laagstijl op tekengebied "${n.name}"`);
            layer = g;
          } else if (c?.type === 'adjust' || c?.type === 'fill') {
            const a = c.type === 'adjust' ? map.adjustIn(c.v, ctx) : map.fillIn(c.v, ctx, pattern);
            if (a) layer = { ...newAdjustLayer(n.name, a), mask: null };
            else if (n.kind === 'pixel') {
              layer = await pixels(n);
              soft.add(`vullaag "${n.name}" (als gewone pixels)`);
            }
          } else if (n.kind === 'pixel') layer = await pixelLayer(n);
          if (layer) {
            const m = n.meta;
            layer.blend = layer.kind !== 'group' && n.blend === 'passThrough' ? 'normal' : n.blend;
            layer.opacity = n.opacity;
            layer.visible = n.visible;
            layer.clipped = n.clipped;
            layer.mask = await mask(n);
            if (m) {
              const vm = map.vectorMaskIn(m.vectorMask), bi = map.blendIfIn(m.blendIf), locks = map.locksIn(m.locks);
              if (vm && c?.type !== 'shape') layer.vectorMask = vm;
              if (bi) layer.blendIf = bi;
              if (locks) layer.locks = locks;
              if (m.fillOpacity < 0.999) layer.fillOpacity = m.fillOpacity;
              const style = layer.kind !== 'pixel' && canStyle(layer) ? map.styleIn(m.effects ?? [], ctx, pattern) : undefined;
              if (style) layer.style = style;
            }
            out.push(layer);
          } else lost.add(`laag "${n.name}"`);
          progress(++done / total);
        }
        return out;
      };
      const layers = await build(info.layers);
      for (const n of ctx.notes) lost.add(n);
      // Wat niet precies over te nemen is, zit wel in het samengevoegde beeld: dat bovenaan (verborgen) erbij.
      flat = lost.list.length > 0;
      if (!layers.length || flat) {
        const r = await api().engineCall('psd_composite', {}, NONE);
        const all = h.pixels(layers.length ? 'Samengevoegd beeld uit PSD' : title.replace(/\.[^.]+$/, ''), new Uint8Array(r.payload), info.w, info.h, 0, 0);
        all.visible = !layers.length;
        layers.unshift(all);
      }
      const D = info.doc;
      const inside = (l: number[], max: number) => l.filter((v) => v >= 0 && v <= max);
      const extra: Partial<DocState> = D
        ? {
            ppi: D.ppi,
            ...(D.light && { lightAngle: D.light.angle, lightAltitude: D.light.altitude }),
            guides: { h: inside(D.guides.h, info.h), v: inside(D.guides.v, info.w) },
            ...(D.paths.length && { paths: D.paths.map((p) => ({ id: newId('p'), name: p.name, subpaths: map.pathIn(p.path) })) }),
          }
        : {};
      return { layers, extra };
    }, 'PSD openen');
    doc.sourcePath = path;
    return { doc, info, notes: lost.list, soft: soft.list, flat };
  } finally {
    await api().engineCall('psd_close', {}, NONE).catch(() => undefined);
  }
}

export interface PsdSaveReport {
  bytes: number;
  layers: number;
  /** wat niet als aparte laag in de PSD kon (wel in het samengevoegde beeld) */
  notes: string[];
  /** wat erin zit, maar niet meer op dezelfde manier aan te passen is */
  soft: string[];
}

function tileRegion(d: DocSession, keys: string[]): Region | null {
  return regionAround(d.state, keys, 0);
}

/** De vierhoek van een transformatie als matrix; null = verbogen (raster, pinnen, vlakken). */
function smartMatrix(s: SmartObject): number[] | null {
  const b = s.bounds;
  if (!s.transform) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (!('quad' in s.transform)) return null;
  const q = squareToQuad(s.transform.quad as Pt[]);
  return q && mulH(q, [1 / b.w, 0, -b.x / b.w, 0, 1 / b.h, -b.y / b.h, 0, 0, 1]);
}
const isAffine = (m: number[]) => Math.abs(m[6] / m[8]) < 1e-9 && Math.abs(m[7] / m[8]) < 1e-9;
const toAffine = (m: number[]) => [m[0], m[3], m[1], m[4], m[2], m[5]].map((v) => v / m[8]);

/** Slaat het document op als PSD (16 bit, met het profiel van de werkruimte). */
export async function savePsd(d: DocSession, path: string, progress: (f: number) => void, signal?: AbortSignal): Promise<PsdSaveReport> {
  const st = d.state;
  const lost = new Tally(), soft = new Tally();
  const ctx: map.MapCtx = { space: st.space, ppi: st.ppi ?? 300, notes: new Set(), light: { angle: st.lightAngle ?? 120, altitude: st.lightAltitude ?? 30 } };
  let count = 0;
  const walk = (ls: Layer[]) => ls.forEach((l) => (count++, l.kind === 'group' && walk(l.children)));
  walk(st.layers);
  const total = count + 2;
  let done = 0;
  const step = () => progress(Math.min(0.99, ++done / total));
  await api().engineCall('psd_begin', { w: st.width, h: st.height, space: st.space }, NONE);
  try {
    // elk patroon één keer, met een eigen kenmerk zoals Photoshop dat verwacht
    const patterns = new Map<string, { uuid: string; ref: PatternRef }>();
    const pattern = (p: PatternRef) => {
      const key = p.data ? p.id + p.data.length : p.id;
      let e = patterns.get(key);
      if (!e) patterns.set(key, (e = { uuid: crypto.randomUUID(), ref: p }));
      return e.uuid;
    };
    const sendPatterns = async () => {
      for (const { uuid, ref } of patterns.values()) {
        const p = patternPixels(ref);
        const px = new Uint8Array(p.px);
        if (st.space !== 'srgb')
          for (let i = 0; i < px.length; i += 4) {
            const c = convertColor([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255], 'srgb', st.space);
            for (let k = 0; k < 3; k++) px[i + k] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
          }
        await api().engineCall('psd_pattern_add', { pattern: uuid, name: ref.name, w: p.w, h: p.h }, px.buffer);
      }
    };

    /** Het masker, en of het vectormasker er al in verwerkt zit. */
    const maskOf = async (l: Layer): Promise<{ box?: Record<string, number>; px: Uint16Array; baked: boolean }> => {
      const m: Mask | null = l.mask;
      if (m?.enabled && (m.feather || (m.density ?? 1) < 1)) {
        // dichtheid en zachte rand van een gewoon masker gaan als pixels mee
        const R = { x: 0, y: 0, w: st.width, h: st.height };
        const cov = await d.fx.masks.coverage(l, R, halfTable());
        abortCheck(signal);
        if (l.vectorMask?.enabled) soft.add(`vectormasker van "${l.name}" (als gewoon masker)`);
        if (cov) return { box: { ...R, fill: 0 }, px: Uint16Array.from(cov, toHalf), baked: true };
      }
      if (!m) return { px: new Uint16Array(0), baked: false };
      // buiten het vak kent een PSD alleen zwart of wit: een grijs masker gaat over het hele document mee
      const flat = m.fill < 0.002 || m.fill > 0.998;
      const R = flat ? tileRegion(d, Object.keys(m.tiles)) : { x: 0, y: 0, w: st.width, h: st.height };
      if (!R) return { box: { x: 0, y: 0, w: 0, h: 0, fill: m.fill }, px: new Uint16Array(0), baked: false };
      return { box: { x: R.x, y: R.y, w: R.w, h: R.h, fill: m.fill }, px: await gatherMask(d, m.tiles, m.fill, R, signal), baked: false };
    };

    /** Stuurt de bron van een slim object; geeft de plaats in het document terug. */
    const sendSmart = async (l: PixelLayer): Promise<J | null> => {
      const s = l.smart!;
      let m = smartMatrix(s);
      let tiles = s.tiles, b = s.bounds, size: { width: number; height: number } = UNBOUNDED;
      if (!m || s.filters.some((f) => f.enabled)) {
        // slimme filters en verbuigingen bestaan daar anders: het resultaat wordt de inhoud
        const R = tileRegion(d, Object.keys(l.tiles));
        if (!R) return null;
        soft.add(`${m ? 'slimme filters' : 'verbuiging'} van "${l.name}" (verwerkt in het slim object)`);
        m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
        tiles = l.tiles;
        b = R;
        size = st;
      }
      const R = regionAround(size, Object.keys(tiles), 0);
      if (!R || b.w < 1 || b.h < 1) return null;
      const src = await gatherColor(d, tiles, R, signal);
      const x0 = Math.floor(b.x), y0 = Math.floor(b.y), w = Math.round(b.w), h = Math.round(b.h);
      const px = new Uint16Array(w * h * 4);
      for (let y = Math.max(0, R.y - y0); y < Math.min(h, R.y + R.h - y0); y++) {
        const sx = Math.max(x0, R.x), n = Math.min(x0 + w, R.x + R.w) - sx;
        if (n > 0) px.set(src.subarray(((y + y0 - R.y) * R.w + sx - R.x) * 4, ((y + y0 - R.y) * R.w + sx - R.x + n) * 4), (y * w + sx - x0) * 4);
      }
      await api().engineCall('psd_smart_source', { w, h, space: st.space }, px.buffer);
      const full = mulH(m, [1, 0, b.x, 0, 1, b.y, 0, 0, 1]);
      const p = isAffine(full);
      const persp = full.map((v) => v / full[8]);
      const file = l.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Slim object';
      return { type: 'smart', v: { file: `${file}.png`, transform: p ? toAffine(full) : [1, 0, 0, 1, b.x, b.y], perspective: p ? null : [persp.slice(0, 3), persp.slice(3, 6), persp.slice(6)] } };
    };

    /** De bewerkbare inhoud van een pixellaag; null = gewone pixels. */
    const contentOf = async (l: PixelLayer): Promise<J | null> => {
      const s = l.smart;
      if (!s) {
        if (l.raw) soft.add(`RAW-instellingen van "${l.name}" (als gewone pixels)`);
        return null;
      }
      const m = smartMatrix(s), filtered = s.filters.some((f) => f.enabled);
      if (l.text && m && isAffine(m) && !filtered) {
        await loadTextFonts(l.text);
        const lines = layoutLines(l.text, canvasMeasure);
        const last = lines[lines.length - 1];
        const v = lines.length ? map.textOut(l.text, { base: lines[0].base, height: last.top + last.lh, matrix: toAffine(m) }, ctx) : null;
        if (v) return { type: 'text', v };
      }
      if (l.shape && m && !filtered && !(l.shape.kind === 'line' && l.shape.dash)) {
        const { subs, rule } = await shapeContours(l);
        if (subs.length) return { type: 'shape', v: map.shapeOutMeta(l.shape, subs, rule, !s.transform, ctx) };
      }
      if (l.text) soft.add(`tekst "${l.name}" (als slim object)`);
      else if (l.shape) soft.add(`vorm "${l.name}" (als slim object)`);
      return sendSmart(l);
    };

    const send = async (ls: Layer[]) => {
      // de PSD wil de onderste laag eerst
      for (const l of [...ls].reverse()) {
        abortCheck(signal);
        const m = await maskOf(l);
        const meta: J = {
          fillOpacity: l.fillOpacity ?? 1,
          blendIf: map.blendIfOut(l.blendIf),
          locks: map.locksOut(l.locks),
          vectorMask: m.baked ? null : map.vectorMaskOut(l.vectorMask),
        };
        if (canStyle(l) && hasEffects(l.style)) meta.effects = map.styleOut(l.style!, ctx, pattern);
        const common = { name: l.name, blend: l.blend, opacity: l.opacity, visible: l.visible, clipped: l.clipped, maskEnabled: l.mask?.enabled ?? true, mask: m.box, meta };
        if (l.kind === 'group') {
          if (l.artboard) {
            const a = l.artboard;
            const background = a.color === null ? 'Transparent' : a.color === '#ffffff' ? 'White' : a.color === '#000000' ? 'Black' : { Custom: { mode: 'Rgb', c: [...convertColor(hexToRgb(a.color), 'srgb', st.space), 0], alpha: 1 } };
            const [x0, y0] = [Math.round(a.x), Math.round(a.y)];
            meta.content = { type: 'artboard', v: { rect: { x0, y0, x1: x0 + Math.round(a.w), y1: y0 + Math.round(a.h) }, background, preset: '' } };
          }
          await api().engineCall('psd_group_begin', { ...common, expanded: l.expanded }, m.px.buffer as ArrayBuffer);
          step();
          await send(l.children);
          await api().engineCall('psd_group_end', {}, NONE);
          continue;
        }
        let R: Region | null = null;
        let px = new Uint16Array(0);
        if (l.kind === 'adjust' && l.adjust.type === 'fillArt') {
          // Photoshop kent deze verlopen niet: het beeld zelf gaat mee, het masker blijft apart
          soft.add(`kleurverloop "${l.name}" (als gewone pixels)`);
          R = wholeDoc(d.state);
          px = (await fillPixels(d, l, signal)) as Uint16Array<ArrayBuffer>;
        } else if (l.kind === 'adjust') {
          const v = isFill(l.adjust) ? map.fillOut(l.adjust, ctx, pattern) : map.adjustOut(l.adjust, ctx);
          if (!v) {
            lost.add(`aanpassing "${l.name}"`);
            step();
            continue;
          }
          meta.content = { type: isFill(l.adjust) ? 'fill' : 'adjust', v };
        } else {
          meta.content = await contentOf(l);
          R = tileRegion(d, Object.keys(l.tiles));
          if (R) px = (await gatherColor(d, l.tiles, R, signal)) as Uint16Array<ArrayBuffer>;
        }
        const buf = new Uint8Array(px.byteLength + m.px.byteLength);
        buf.set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), 0);
        buf.set(new Uint8Array(m.px.buffer, m.px.byteOffset, m.px.byteLength), px.byteLength);
        await api().engineCall('psd_layer', { ...common, blend: l.blend === 'passThrough' ? 'normal' : l.blend, x: R?.x ?? 0, y: R?.y ?? 0, w: R?.w ?? 0, h: R?.h ?? 0 }, buf.buffer);
        step();
      }
    };
    await send(st.layers);
    await sendPatterns();
    const comp = await d.compositePixels(undefined, signal);
    abortCheck(signal);
    const doc = { ppi: ctx.ppi, light: ctx.light, guides: st.guides, paths: (st.paths ?? []).filter((p) => p.subpaths.length).map((p) => ({ name: p.name, path: map.pathOut(p.subpaths) })) };
    const r = await api().engineCall('psd_finish', { path, doc }, comp);
    progress(1);
    if (st.channels?.length) soft.add('bewaarde selecties');
    if (st.comps?.length) soft.add('laagcomposities');
    for (const n of ctx.notes) soft.add(n);
    return { bytes: r.head.bytes, layers: r.head.layers, notes: lost.list, soft: soft.list };
  } catch (e) {
    await api().engineCall('psd_cancel', {}, NONE).catch(() => undefined);
    throw e;
  }
}
