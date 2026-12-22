// Opnamen samenvoegen (HDR, belichtingsfusie, stapelen, lagen met maskers): de beeldmotor doet het
// rekenwerk, hier zitten laden met voortgang, de voorvertoning en het nieuwe document.
import { RAW_DEFAULTS, isRawPath, type SpaceId } from '../../shared/api';
import { DocSession } from '../doc/session';
import { gatherColor, scatterColor, wholeDoc } from '../doc/region';
import { updateLayer, type DocState, type Layer } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { addDoc } from './actions';
import { toast, ui } from './store';

const api = () => window.yelu;

export type MergeMode = 'fusion' | 'hdr' | 'stack' | 'focus' | 'focusLayers' | 'layers' | 'stackLayers';
export type AlignMode = 'none' | 'shift' | 'auto' | 'perspective';
export type StackStat = 'mean' | 'median' | 'max' | 'min';

export interface FusionParams {
  contrast: number;
  saturation: number;
  exposedness: number;
  sigma: number;
}
export interface FocusParams {
  radius: number;
  sharpness: number;
}
export const FOCUS_DEFAULTS: FocusParams = { radius: 1.5, sharpness: 4 };

export const FUSION_DEFAULTS: FusionParams = { contrast: 1, saturation: 1, exposedness: 1, sigma: 0.2 };

export interface HdrParams {
  tone: 'local' | 'highlight' | 'exposure' | 'equalize';
  ghosts: boolean;
  ghostBase: number | null;
  radius: number;
  strength: number;
  gamma: number;
  exposure: number;
  detail: number;
  vibrance: number;
  saturation: number;
}
export const HDR_DEFAULTS: HdrParams = { tone: 'local', ghosts: false, ghostBase: null, radius: 7.68, strength: 0.53, gamma: 1, exposure: 0, detail: 30, vibrance: 0, saturation: 20 };

export interface MergeFrame {
  name: string;
  /** relatieve belichting in stops t.o.v. de donkerste opname */
  ev: number;
  dx: number;
  dy: number;
  method: string;
}

export interface MergeSet {
  w: number;
  h: number;
  pw: number;
  ph: number;
  space: SpaceId;
  frames: MergeFrame[];
  exposures: number[];
  exposureSource: 'exif' | 'geschat' | 'opgegeven';
  reference: number;
  /** opnamen die niet uitgelijnd konden worden */
  failed: number[];
}

export interface MergeRun {
  mode: Exclude<MergeMode, 'layers' | 'stackLayers' | 'focusLayers'>;
  params: FusionParams | HdrParams | FocusParams | { stat: StackStat };
  use: number[];
}

const abort = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

/** Laadt de bestanden één voor één in de beeldmotor en lijnt ze uit. */
export async function loadSet(
  files: string[],
  align: AlignMode,
  progress: (f: number, label: string) => void,
  signal: AbortSignal,
  opts: { exposures?: number[] } = {},
): Promise<MergeSet> {
  const space = ui().prefs.defaultSpace;
  await api().engineCall('merge_begin', { space }, new ArrayBuffer(0));
  for (const [i, f] of files.entries()) {
    abort(signal);
    progress(i / (files.length + 1), `${f.split(/[\\/]/).pop()} laden (${i + 1} van ${files.length})`);
    // RAW neutraal ontwikkelen: per-foto-instellingen uit Lightroom zouden het belichtingsverschil verstoren.
    await api().engineCall('merge_add', { path: f, raw: isRawPath(f) ? RAW_DEFAULTS : null }, new ArrayBuffer(0));
  }
  abort(signal);
  progress(files.length / (files.length + 1), align === 'none' ? 'Voorbereiden' : 'Uitlijnen');
  const { head } = await api().engineCall('merge_align', { mode: align, previewLong: 1200, exposures: opts.exposures ?? null }, new ArrayBuffer(0));
  abort(signal);
  const ex: number[] = head.exposures;
  const lo = Math.min(...ex);
  const frames: MergeFrame[] = (head.names as string[]).map((name, i) => {
    const r = (head.frames as any[]).find((x) => x.i === i) ?? {};
    return { name, ev: Math.log2(ex[i] / lo), dx: r.dx ?? 0, dy: r.dy ?? 0, method: r.method ?? '' };
  });
  return { w: head.w, h: head.h, pw: head.pw, ph: head.ph, space, frames, exposures: ex, exposureSource: head.exposureSource, reference: head.reference, failed: head.failed ?? [] };
}

export async function runMerge(r: MergeRun, preview: boolean) {
  const { head, payload } = await api().engineCall('merge_run', { mode: r.mode, params: r.params, use: r.use, preview }, new ArrayBuffer(0));
  return { w: head.w as number, h: head.h as number, pixels: payload };
}

export function endSet() {
  return api().engineCall('merge_end', {}, new ArrayBuffer(0)).catch(() => undefined);
}

const MODE_TITLE: Record<MergeMode, string> = { fusion: 'Belichtingsfusie', hdr: 'HDR', stack: 'Stapel', focus: 'Focus stack', focusLayers: 'Focus stack (lagen)', layers: 'Belichtingen', stackLayers: 'Lagen' };
const STAT_NAME: Record<StackStat, string> = { mean: 'gemiddelde', median: 'mediaan', max: 'maximum', min: 'minimum' };

/** Rekent het resultaat op volle grootte uit en opent het als nieuw document. */
export async function finishMerge(set: MergeSet, r: MergeRun, signal: AbortSignal) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const out = await runMerge(r, false);
  abort(signal);
  const first = set.frames[r.use[0]]?.name.replace(/\.[^.]+$/, '') ?? 'samengevoegd';
  const what = r.mode === 'stack' ? `${MODE_TITLE.stack} (${STAT_NAME[(r.params as { stat: StackStat }).stat]})` : MODE_TITLE[r.mode];
  const title = `${first} ${what}`;
  const d = await DocSession.fromLayers(gpu, api(), { title, width: out.w, height: out.h, space: set.space }, [{ name: what, pixels: out.pixels }], what);
  addDoc(d);
  return d;
}

/**
 * Uitgelijnde opnamen als lagen met helderheidsmaskers, om zelf te mengen: de referentie onderaan,
 * donkere opnamen tonen zich in de hoge lichten (ramen, lucht), lichte opnamen in de schaduwen.
 */
export async function mergeAsLayers(set: MergeSet, use: number[], reference: number, softness: number, signal: AbortSignal) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const layers: { name: string; pixels: ArrayBuffer; mask?: ArrayBuffer }[] = [];
  const evRef = set.frames[reference].ev;
  const ordered = [reference, ...use.filter((i) => i !== reference).sort((a, b) => Math.abs(set.frames[a].ev - evRef) - Math.abs(set.frames[b].ev - evRef))];
  const masks = new Map<boolean, ArrayBuffer>();
  for (const i of ordered) {
    abort(signal);
    const { payload } = await api().engineCall('merge_frame', { i }, new ArrayBuffer(0));
    const f = set.frames[i];
    const ev = f.ev - evRef;
    const label = Math.abs(ev) < 0.05 ? '0 EV' : `${ev > 0 ? '+' : '−'}${Math.abs(ev).toFixed(1).replace('.', ',')} EV`;
    if (i === reference) {
      layers.push({ name: `${f.name.replace(/\.[^.]+$/, '')} (${label}, basis)`, pixels: payload });
      continue;
    }
    const darker = ev < 0;
    if (!masks.has(darker)) {
      const m = await api().engineCall('merge_mask', { reference, darker, softness }, new ArrayBuffer(0));
      masks.set(darker, m.payload);
    }
    layers.push({ name: `${f.name.replace(/\.[^.]+$/, '')} (${label}, ${darker ? 'hoge lichten' : 'schaduwen'})`, pixels: payload, mask: masks.get(darker)!.slice(0) });
  }
  abort(signal);
  const title = `${set.frames[reference].name.replace(/\.[^.]+$/, '')} belichtingen`;
  const d = await DocSession.fromLayers(gpu, api(), { title, width: set.w, height: set.h, space: set.space }, layers, 'Belichtingen als lagen');
  addDoc(d);
  return d;
}

/**
 * Focus stacking als lagen: elke opname met een masker op de plekken waar ze het scherpst is.
 * Zo kun je halo's of fouten zelf bijwerken met een penseel op de maskers.
 */
export async function focusAsLayers(set: MergeSet, use: number[], params: FocusParams, signal: AbortSignal) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  await api().engineCall('merge_focus_index', { use, params }, new ArrayBuffer(0));
  const layers: { name: string; pixels: ArrayBuffer; mask?: ArrayBuffer }[] = [];
  for (let k = 0; k < use.length; k++) {
    abort(signal);
    const { payload } = await api().engineCall('merge_frame', { i: use[k] }, new ArrayBuffer(0));
    const name = set.frames[use[k]].name.replace(/\.[^.]+$/, '');
    if (k === 0) {
      layers.push({ name: `${name} (basis)`, pixels: payload });
      continue;
    }
    const m = await api().engineCall('merge_focus_mask', { k }, new ArrayBuffer(0));
    layers.push({ name, pixels: payload, mask: m.payload });
  }
  abort(signal);
  const title = `${set.frames[use[0]].name.replace(/\.[^.]+$/, '')} focus stack`;
  const d = await DocSession.fromLayers(gpu, api(), { title, width: set.w, height: set.h, space: set.space }, layers, 'Focus stack als lagen');
  addDoc(d);
  return d;
}

/**
 * Bestanden als lagen (uitgelijnd), zonder maskers: voor lightpainting of zelf combineren. De eerste
 * opname komt onderaan met overvloeimodus Normaal, de rest krijgt `blend` (bv. Lichter).
 */
export async function loadAsLayers(set: MergeSet, use: number[], blend: BlendMode, signal: AbortSignal) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const layers: { name: string; pixels: ArrayBuffer }[] = [];
  for (const i of use) {
    abort(signal);
    const { payload } = await api().engineCall('merge_frame', { i }, new ArrayBuffer(0));
    layers.push({ name: set.frames[i].name.replace(/\.[^.]+$/, ''), pixels: payload });
  }
  abort(signal);
  const title = `${set.frames[use[0]].name.replace(/\.[^.]+$/, '')} stapel`;
  const d = await DocSession.fromLayers(gpu, api(), { title, width: set.w, height: set.h, space: set.space }, layers, 'Bestanden als lagen');
  if (blend !== 'normal') {
    const st = d.history.current;
    const ls = st.layers.map((l, k) => (k === st.layers.length - 1 ? l : { ...l, blend }));
    d.history.reset({ ...st, layers: ls as Layer[] }, 'Bestanden als lagen');
  }
  addDoc(d);
  return d;
}

/**
 * Lagen automatisch uitlijnen: alle zichtbare pixellagen (bovenste niveau) op de actieve laag.
 * Het documentformaat blijft; wat buiten een laag valt wordt doorzichtig. Eén stap in de geschiedenis.
 */
export async function autoAlignLayers(d: DocSession, mode: AlignMode, progress: (f: number) => void, signal: AbortSignal) {
  const st: DocState = d.history.current;
  const list = st.layers.filter((l): l is Extract<Layer, { kind: 'pixel' }> => l.kind === 'pixel' && l.visible && !l.smart);
  if (list.length < 2) {
    toast('Lagen automatisch uitlijnen werkt op minstens twee zichtbare pixellagen (geen slimme objecten).', 'info', 7000);
    return false;
  }
  const refIdx = Math.max(0, list.findIndex((l) => l.id === st.activeLayerId));
  const R = wholeDoc(st);
  await api().engineCall('merge_begin', { space: st.space }, new ArrayBuffer(0));
  try {
    for (const [k, l] of list.entries()) {
      abort(signal);
      progress((k / list.length) * 0.5);
      const data = await gatherColor(d, l.tiles, R, signal);
      await api().engineCall('merge_add_pixels', { w: R.w, h: R.h, name: l.name }, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    }
    abort(signal);
    progress(0.55);
    const { head } = await api().engineCall('merge_align', { mode, crop: false, previewLong: 256, reference: refIdx }, new ArrayBuffer(0));
    let next = d.history.current;
    for (const [k, l] of list.entries()) {
      abort(signal);
      if (k === refIdx) continue;
      progress(0.6 + (k / list.length) * 0.4);
      const { payload } = await api().engineCall('merge_frame', { i: k }, new ArrayBuffer(0));
      const tiles = scatterColor(d, new Uint16Array(payload), R);
      const clean: Record<string, any> = {};
      for (const [key, v] of Object.entries(tiles)) if (v !== undefined) clean[key] = v;
      // een RAW-laag wordt een gewone pixellaag: opnieuw ontwikkelen zou de uitlijning ongedaan maken
      next = updateLayer(next, l.id, { tiles: clean, raw: undefined } as Partial<Layer>);
    }
    abort(signal);
    d.commit(next, 'Lagen automatisch uitlijnen');
    const failed = (head.failed as number[]).map((i) => list[i].name);
    if (failed.length) toast(`Niet uitgelijnd (te weinig gemeenschappelijke details): ${failed.join(', ')}.`, 'warning', 9000);
    else toast(`${list.length - 1} ${list.length === 2 ? 'laag' : 'lagen'} uitgelijnd op "${list[refIdx].name}".`);
    return true;
  } finally {
    endSet();
  }
}

// ---------- panorama ----------

export type PanoLayout = 'auto' | 'perspective' | 'cylindrical' | 'spherical' | 'collage' | 'reposition';
export interface PanoParams {
  tones: boolean;
  blend: boolean;
  crop: boolean;
  maxMp: number;
}
export const PANO_DEFAULTS: PanoParams = { tones: true, blend: true, crop: true, maxMp: 60 };

export interface PanoInfo {
  layout: PanoLayout;
  placed: number;
  failed: number[];
  names: string[];
  fullW: number;
  fullH: number;
  focal35: number | null;
}

/** Laadt de opnamen (zonder uitlijnen) en plaatst ze als panorama. */
export async function loadPanorama(files: string[], layout: PanoLayout, progress: (f: number) => void, signal: AbortSignal): Promise<PanoInfo> {
  const space = ui().prefs.defaultSpace;
  await api().engineCall('merge_begin', { space }, new ArrayBuffer(0));
  for (const [i, f] of files.entries()) {
    abort(signal);
    progress(i / (files.length + 1));
    await api().engineCall('merge_add', { path: f, raw: isRawPath(f) ? RAW_DEFAULTS : null }, new ArrayBuffer(0));
  }
  abort(signal);
  progress(files.length / (files.length + 1));
  return preparePanorama(layout);
}

export async function preparePanorama(layout: PanoLayout): Promise<PanoInfo> {
  const { head } = await api().engineCall('pano_prepare', { layout }, new ArrayBuffer(0));
  return head as PanoInfo;
}

export async function renderPanorama(p: PanoParams, previewLong: number | null) {
  const { head, payload } = await api().engineCall('pano_render', { params: p, previewLong }, new ArrayBuffer(0));
  return { w: head.w as number, h: head.h as number, crop: head.crop as number[] | null, scale: head.scale as number, pixels: payload };
}

export async function finishPanorama(info: PanoInfo, p: PanoParams, signal: AbortSignal) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const out = await renderPanorama(p, null);
  abort(signal);
  const title = `${info.names[0]?.replace(/\.[^.]+$/, '') ?? 'panorama'} panorama`;
  const d = await DocSession.fromLayers(gpu, api(), { title, width: out.w, height: out.h, space: ui().prefs.defaultSpace }, [{ name: 'Panorama', pixels: out.pixels }], 'Panorama');
  addDoc(d);
  if (out.scale < 0.999) toast(`Panorama verkleind tot ${Math.round(out.scale * 100)}% om binnen ${p.maxMp} megapixel te blijven.`, 'info', 8000);
  return d;
}
