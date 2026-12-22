// PSD openen (lagen, groepen, maskers, overvloeimodi) en het document als PSD opslaan.
import { DocSession } from '../doc/session';
import { gatherColor, gatherMask, regionAround, type Region } from '../doc/region';
import { TILE, newGroup, newPixelLayer, type Layer, type Mask } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import type { SpaceId } from '../../shared/api';
import { ui } from './store';
import { compile } from '../gpu/compositor';
import { isFill } from '../../core/adjust';
import { hasEffects } from '../doc/layerStyles';
import { halfTable } from '../doc/transformOps';
import { toHalf } from '../../core/half';

const api = () => window.yelu;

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
  adjustments: number;
  effects: number;
  smart: number;
  text: number;
}

export interface PsdOpenResult {
  doc: DocSession;
  info: PsdInfo;
  /** wat niet overgenomen kon worden, in gewone taal (leeg = alles) */
  notes: string[];
}

const abortCheck = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

function countNodes(ns: PsdNode[]): number {
  return ns.reduce((n, x) => n + 1 + (x.children ? countNodes(x.children) : 0), 0);
}

/** Opent een PSD of PSB als document met lagen. */
export async function openPsd(path: string, progress: (f: number) => void, signal?: AbortSignal): Promise<PsdOpenResult> {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const { head } = await api().engineCall('psd_open', { path, space: 'auto', fallback: ui().prefs.defaultSpace }, new ArrayBuffer(0));
  const info = head as unknown as PsdInfo;
  const title = path.split(/[\\/]/).pop() ?? 'PSD';
  const notes: string[] = [];
  try {
    const total = Math.max(1, countNodes(info.layers));
    let done = 0;
    let skipped = 0;
    const doc = await DocSession.fromTree(gpu, api(), { title, width: info.w, height: info.h, space: info.space }, async (h) => {
      const mask = async (n: PsdNode): Promise<Mask | null> => {
        if (!n.hasMask) return null;
        const r = await api().engineCall('psd_layer_mask', { index: n.index, tile: TILE }, new ArrayBuffer(0));
        if (!r.head.mask) return null;
        const R: Region = { x: r.head.x, y: r.head.y, w: r.head.w, h: r.head.h };
        const tiles = R.w > 0 && R.h > 0 ? h.mask(new Uint16Array(r.payload), R) : {};
        return { tiles, fill: r.head.fill, enabled: n.maskEnabled !== false };
      };
      const build = async (nodes: PsdNode[]): Promise<Layer[]> => {
        const out: Layer[] = [];
        for (const n of nodes) {
          abortCheck(signal);
          let layer: Layer | null = null;
          if (n.kind === 'group') {
            const children = await build(n.children ?? []);
            const g = newGroup(n.name, children);
            g.expanded = n.expanded !== false;
            layer = g;
          } else if (n.kind === 'pixel') {
            const r = await api().engineCall('psd_layer_pixels', { index: n.index }, new ArrayBuffer(0));
            const { x, y, w, h: hh } = r.head;
            layer = w > 0 && hh > 0 ? h.pixels(n.name, new Uint8Array(r.payload), w, hh, x, y) : newPixelLayer(n.name, {});
          } else {
            skipped++;
          }
          if (layer) {
            layer.blend = n.blend;
            if (layer.kind === 'pixel' && layer.blend === 'passThrough') layer.blend = 'normal';
            layer.opacity = n.opacity;
            layer.visible = n.visible;
            layer.clipped = n.clipped;
            layer.mask = await mask(n);
            out.push(layer);
          }
          progress(++done / total);
        }
        return out;
      };
      const layers = await build(info.layers);
      // Wat niet over te nemen is, zit wel in het samengevoegde beeld: dat bovenaan (verborgen) erbij.
      const lossy = skipped > 0 || info.effects > 0;
      if (!layers.length || lossy) {
        const r = await api().engineCall('psd_composite', {}, new ArrayBuffer(0));
        const flat = h.pixels(layers.length ? 'Samengevoegd beeld uit PSD' : title.replace(/\.[^.]+$/, ''), new Uint8Array(r.payload), info.w, info.h, 0, 0);
        flat.visible = !layers.length;
        layers.unshift(flat);
      }
      return layers;
    }, 'PSD openen');
    if (info.adjustments) notes.push(`${info.adjustments} aanpassingslaag${info.adjustments > 1 ? 'en' : ''}`);
    if (info.effects) notes.push(`laagstijlen op ${info.effects} laag${info.effects > 1 ? 'en' : ''}`);
    if (info.smart) notes.push(`${info.smart} slim object${info.smart > 1 ? 'en' : ''} (als gewone pixels)`);
    if (info.text) notes.push(`${info.text} tekstla${info.text > 1 ? 'gen' : 'ag'} (als gewone pixels)`);
    doc.sourcePath = path;
    return { doc, info, notes };
  } finally {
    await api().engineCall('psd_close', {}, new ArrayBuffer(0)).catch(() => undefined);
  }
}

export interface PsdSaveReport {
  bytes: number;
  layers: number;
  /** wat niet als aparte laag in de PSD kon (wel in het samengevoegde beeld) */
  notes: string[];
}

function tileRegion(d: DocSession, keys: string[]): Region | null {
  return regionAround(d.state, keys, 0);
}

/** Slaat het document op als PSD (16 bit, met het profiel van de werkruimte). */
export async function savePsd(d: DocSession, path: string, progress: (f: number) => void, signal?: AbortSignal): Promise<PsdSaveReport> {
  const st = d.state;
  let adjust = 0, fills = 0, styles = 0, groupMasks = 0, boards = 0, vectors = 0, ranges = 0;
  const all: Layer[] = [];
  const walk = (ls: Layer[]) => ls.forEach((l) => (all.push(l), l.kind === 'group' && walk(l.children)));
  walk(st.layers);
  const total = all.length + 2;
  let done = 0;
  const step = () => progress(Math.min(0.99, ++done / total));
  await api().engineCall('psd_begin', { w: st.width, h: st.height, space: st.space }, new ArrayBuffer(0));
  try {
    const maskOf = async (l: Layer): Promise<[Record<string, number> | undefined, Uint16Array]> => {
      const m: Mask | null = l.mask;
      if (l.vectorMask?.enabled || (m?.enabled && (m.feather || (m.density ?? 1) < 1))) {
        // vectormasker, dichtheid en zachte rand gaan samen als één gewoon masker mee
        const R = { x: 0, y: 0, w: st.width, h: st.height };
        const cov = await d.fx.masks.coverage(l, R, halfTable());
        abortCheck(signal);
        if (l.vectorMask?.enabled) vectors++;
        if (cov) return [{ ...R, fill: 0 }, Uint16Array.from(cov, toHalf)];
      }
      if (!m) return [undefined, new Uint16Array(0)];
      const R = tileRegion(d, Object.keys(m.tiles));
      if (!R) return [{ x: 0, y: 0, w: 0, h: 0, fill: m.fill }, new Uint16Array(0)];
      return [{ x: R.x, y: R.y, w: R.w, h: R.h, fill: m.fill }, await gatherMask(d, m.tiles, m.fill, R, signal)];
    };
    const sendLayer = async (common: Record<string, unknown>, blend: string, R: Region | null, px: Uint8Array, mask: Record<string, number> | undefined, maskData: Uint16Array) => {
      const buf = new Uint8Array(px.byteLength + maskData.byteLength);
      buf.set(px, 0);
      buf.set(new Uint8Array(maskData.buffer, maskData.byteOffset, maskData.byteLength), px.byteLength);
      await api().engineCall('psd_layer', { ...common, blend: blend === 'passThrough' ? 'normal' : blend, x: R?.x ?? 0, y: R?.y ?? 0, w: R?.w ?? 0, h: R?.h ?? 0, mask }, buf.buffer);
    };
    const send = async (ls: Layer[]) => {
      // de PSD wil de onderste laag eerst
      for (const l of [...ls].reverse()) {
        abortCheck(signal);
        const common = { name: l.name, blend: l.blend, opacity: l.opacity * (l.fillOpacity ?? 1), visible: l.visible, clipped: l.clipped, maskEnabled: l.vectorMask?.enabled || (l.mask?.enabled ?? true) };
        if (l.blendIf) ranges++;
        if (l.kind === 'group') {
          if (l.mask || l.vectorMask) groupMasks++;
          if (l.artboard) boards++;
          await api().engineCall('psd_group_begin', { ...common, expanded: l.expanded }, new ArrayBuffer(0));
          step();
          await send(l.children);
          await api().engineCall('psd_group_end', {}, new ArrayBuffer(0));
          continue;
        }
        if (l.kind === 'adjust' && isFill(l.adjust)) {
          // vullaag: als pixels, met haar masker als masker
          const solo = { ...st, selection: null };
          const px = new Uint8Array(await d.compositor.readComposite(solo, compile(solo, { solo: l.id }), undefined, signal));
          const [mask, maskPx] = await maskOf(l);
          await sendLayer(common, l.blend, { x: 0, y: 0, w: st.width, h: st.height }, px, mask, maskPx);
          fills++;
          step();
          continue;
        }
        if (l.kind === 'adjust') {
          adjust++;
          step();
          continue;
        }
        if (hasEffects(l.style)) styles++;
        const R = tileRegion(d, Object.keys(l.tiles));
        const px = R ? await gatherColor(d, l.tiles, R, signal) : new Uint16Array(0);
        const [mask, maskPx] = await maskOf(l);
        await sendLayer(common, l.blend, R, new Uint8Array(px.buffer, px.byteOffset, px.byteLength), mask, maskPx);
        step();
      }
    };
    await send(st.layers);
    const comp = await d.compositePixels(undefined, signal);
    abortCheck(signal);
    const r = await api().engineCall('psd_finish', { path }, comp);
    progress(1);
    const notes: string[] = [];
    if (fills) notes.push(`${fills} vulla${fills > 1 ? 'gen' : 'ag'} (als gewone pixels)`);
    if (adjust) notes.push(`${adjust} aanpassingslaag${adjust > 1 ? 'en' : ''}`);
    if (styles) notes.push(`laagstijlen op ${styles} laag${styles > 1 ? 'en' : ''}`);
    if (vectors) notes.push(`${vectors} vectormasker${vectors > 1 ? 's' : ''} (als gewoon masker)`);
    if (ranges) notes.push(`overvloeien op helderheid op ${ranges} laag${ranges > 1 ? 'en' : ''}`);
    if (boards) notes.push(`kader en achtergrond van ${boards} tekengebied${boards > 1 ? 'en' : ''}`);
    if (groupMasks) notes.push(`maskers op ${groupMasks} groep${groupMasks > 1 ? 'en' : ''}`);
    return { bytes: r.head.bytes, layers: r.head.layers, notes };
  } catch (e) {
    await api().engineCall('psd_cancel', {}, new ArrayBuffer(0)).catch(() => undefined);
    throw e;
  }
}
