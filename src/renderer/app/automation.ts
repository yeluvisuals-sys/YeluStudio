// Acties (opnemen en afspelen) en batchverwerking.
// Een actie is een lijst stappen: menuopdrachten zonder venster, filters met hun instellingen,
// aanpassingslagen (met hun uiteindelijke instellingen), lens en perspectief, en RAW-instellingen.
import { ensureRawClean } from './rawAi';
import { autoCrop } from './crop';
import { cropDocument } from '../doc/cropOps';
import { canvasTarget, runCanvas, runResize } from './resize';
import { shrinkToFit } from '../../core/crop';
import type { PixelLayer } from '../../core/document';
import type { ActionStep, ExportPreset, GeometrySettings, RawSettings, RecordedAction } from '../../shared/api';
import { RAW_DEFAULTS } from '../../shared/api';
import { ACTION_BY_ID } from '../../core/keymap';
import { find, flatList, updateLayer, type AdjustLayer } from '../../core/document';
import type { Adjustment } from '../../core/adjust';
import { DocSession } from '../doc/session';
import { gatherColor, scatterColor, wholeDoc } from '../doc/region';
import { applySpec } from './displace';
import { FILTER_BY_ID } from './filters';
import { activeDoc, confirmDialog, setUi, ui } from './store';
import { magicWand, selectShape, selectionHooks, type WandSettings } from '../doc/selectionOps';
import { convertColor, hexToRgb, rgbToHex } from '../../core/color';
import { compile } from '../gpu/compositor';
import type { BrushSettings } from '../gpu/brush';
import type { SelectMode } from '../../core/selection';
import type { StepWhen } from '../../shared/api';

const api = () => window.yelu;

/** Menuopdrachten die in een actie opgenomen worden (ze openen geen venster). */
export const RECORDABLE_RUN = new Set([
  'edit.flipH', 'edit.flipV', 'edit.rot90', 'edit.rot-90', 'edit.rot180', 'edit.fillFg', 'edit.fillBg', 'edit.contentFill', 'edit.clear',
  'layer.new', 'layer.duplicate', 'layer.cutToLayer', 'layer.delete', 'layer.group', 'layer.ungroup', 'layer.clip',
  'layer.addMask', 'layer.addMaskHide', 'layer.invertMask', 'layer.deleteMask', 'layer.toggleMask',
  'layer.toSmart', 'layer.rasterize', 'layer.clearStyle', 'layer.raise', 'layer.lower', 'layer.selectUp', 'layer.selectDown',
  'image.rot90', 'image.rot-90', 'image.rot180', 'image.flipH', 'image.flipV',
  'image.autoTone', 'image.autoContrast', 'image.autoColor',
  'select.all', 'select.deselect', 'select.reselect', 'select.invert',
]);

const EXTRA_NL: Record<string, string> = {
  'edit.rot90': '90° rechtsom draaien', 'edit.rot-90': '90° linksom draaien', 'edit.rot180': '180° draaien',
  'layer.addMaskHide': 'Laagmasker toevoegen (alles verbergen)', 'layer.deleteMask': 'Laagmasker verwijderen', 'layer.toggleMask': 'Laagmasker aan/uit',
};
export const runName = (id: string) => ACTION_BY_ID[id]?.nl ?? EXTRA_NL[id] ?? id;

// ---------- opnemen ----------

type Pending = ActionStep | { type: 'adjustRef'; layerId: string };
interface Recording {
  name: string;
  /** bij opnieuw opnemen: de actie die aangevuld wordt */
  appendTo: string | null;
  docId: string | null;
  steps: Pending[];
}
let rec: Recording | null = null;
let playing = 0;
/** in een batch worden pauzes overgeslagen */
export let batchRunning = false;
export const setBatchRunning = (v: boolean) => { batchRunning = v; };

export const isRecording = () => !!rec && playing === 0;

function bump() {
  setUi({ recording: rec ? { name: rec.name, steps: rec.steps.length } : null });
}

export function startRecording(name: string, appendTo: string | null = null) {
  rec = { name, appendTo, docId: activeDoc()?.id ?? null, steps: [] };
  bump();
}

export function recordStep(step: ActionStep) {
  if (!isRecording()) return;
  rec!.steps.push(step);
  bump();
}

/** Na een menuopdracht: opnemen als dat kan. `result` is wat de opdracht teruggaf (eventueel een belofte). */
export function recordRun(id: string, result: unknown) {
  if (!isRecording()) return;
  if (id.startsWith('adjust.')) {
    // de aanpassingslaag wordt pas bij Stoppen met haar uiteindelijke instellingen opgenomen
    const r = rec!;
    void Promise.resolve(result).then(() => {
      const l = activeDoc()?.activeLayer;
      if (rec === r && l?.kind === 'adjust') {
        r.steps.push({ type: 'adjustRef', layerId: l.id });
        bump();
      }
    });
    return;
  }
  if (RECORDABLE_RUN.has(id)) recordStep({ type: 'run', id, nl: runName(id) });
}

// selecties met de muis (rechthoek, ellips, lasso, veelhoek, magnetische lasso) als vorm opnemen
selectionHooks.onShape = (d, polys, mode, label, antiAlias) => {
  if (!isRecording()) return;
  const W = d.state.width, H = d.state.height;
  const rel = polys.map((p) => p.map(([x, y]) => [+(x / W).toFixed(5), +(y / H).toFixed(5)] as [number, number]));
  recordStep({ type: 'shape', nl: `${label}${mode !== 'replace' ? ` (${MODE_NL[mode] ?? mode})` : ''}`, polys: rel, mode, antiAlias });
};
// penseelstreken (elk penseelgereedschap) en de toverstaf
DocSession.onStroke = (d, s) => {
  if (!isRecording()) return;
  const W = d.state.width, H = d.state.height;
  const lines = s.lines.filter((l) => l.length).map((l) => l.map(([x, y]) => [+(x / W).toFixed(5), +(y / H).toFixed(5)] as [number, number]));
  if (!lines.length) return;
  const extra = structuredClone(s.extra) as Record<string, any>;
  scaleClone(extra, 1 / W, 1 / H);
  const settings = structuredClone(s.settings);
  if (settings.sym) settings.sym = { ...settings.sym, cx: settings.sym.cx / W, cy: settings.sym.cy / H };
  recordStep({ type: 'stroke', nl: s.label, settings: settings as any, mode: s.mode, color: rgbToHex(convertColor(s.color, d.state.space, 'srgb')), extra, lines, diag: Math.hypot(W, H) });
};

/** De gebruiker klikt met de toverstaf. */
export function recordWand(d: DocSession, x: number, y: number, settings: WandSettings, mode: SelectMode) {
  recordStep({ type: 'wand', nl: `Toverstaf${mode !== 'replace' ? ` (${MODE_NL[mode] ?? mode})` : ''}`, x: +(x / d.state.width).toFixed(5), y: +(y / d.state.height).toFixed(5), settings: { ...settings }, mode });
}

/** Punten in de instellingen van een streek omrekenen (verhouding tot de foto <-> pixels). */
function scaleClone(extra: Record<string, any>, kx: number, ky: number) {
  const at = (p: [number, number]): [number, number] => [p[0] * kx, p[1] * ky];
  if (extra.clone) extra.clone = { ...extra.clone, src: at(extra.clone.src), dst: at(extra.clone.dst), quad: extra.clone.quad?.map(at) ?? null };
  if (extra.pattern) extra.pattern = { ...extra.pattern, origin: at(extra.pattern.origin) };
}

async function playStroke(d: DocSession, s: Extract<ActionStep, { type: 'stroke' }>) {
  const why = d.canPaint();
  if (why) throw new Error(why);
  const W = d.state.width, H = d.state.height;
  const extra = structuredClone(s.extra) as any;
  if (extra.clone?.offset) {
    // acties van voor versie 0.13: alleen een verschuiving
    const { offset, allLayers, heal } = extra.clone;
    extra.clone = { src: offset, dst: [0, 0], scale: 1, angle: 0, flipX: false, flipY: false, sample: allLayers ? 'all' : 'layer', heal };
  }
  if (extra.spot === true) extra.spot = { sample: 'layer' };
  scaleClone(extra, W, H);
  if (extra.remove) {
    const { prepareRemove } = await import('./removeBrush');
    if (!(await prepareRemove())) throw new Error('het AI-model voor het verwijderpenseel ontbreekt');
  }
  const first = s.lines[0][0];
  for (const k of ['replace', 'bgErase']) {
    if (!extra[k]) continue;
    // deze gereedschappen werken op de kleur onder het beginpunt: die is in elke foto anders
    const c = await d.compositor.samplePixel(compile(d.state, { solo: d.state.activeLayerId }), first[0] * W, first[1] * H);
    extra[k].sample = [c[0], c[1], c[2]];
  }
  const settings = { ...s.settings, size: Math.max(1, (s.settings.size * Math.hypot(W, H)) / s.diag) } as BrushSettings;
  if (settings.sym) settings.sym = { ...settings.sym, cx: settings.sym.cx * W, cy: settings.sym.cy * H };
  d.beginStroke(settings, s.mode, convertColor(hexToRgb(s.color), 'srgb', d.state.space), extra);
  if (!d.painting) throw new Error('op deze laag kun je niet schilderen');
  for (const [i, line] of s.lines.entries()) {
    if (i) await d.liftStroke();
    for (const p of line) await d.strokeTo(p[0] * W, p[1] * H);
  }
  if (extra.remove) await (await import('./removeBrush')).applyRemove(d, extra.remove.sample);
  else await d.endStroke();
}
const MODE_NL: Record<string, string> = { add: 'toevoegen', subtract: 'aftrekken', intersect: 'doorsnede' };

/** Een pauze in de actie: bij afspelen doe je zelf iets (bv. penseelstreken) en klik je op Doorgaan. */
export function recordPause(message: string) {
  recordStep({ type: 'pause', nl: `Pauze: ${message}`, message });
}

export const WHEN_NL: Record<StepWhen, string> = { portrait: 'alleen staande foto\'s', landscape: 'alleen liggende foto\'s', raw: 'alleen RAW-foto\'s', notRaw: 'alleen gewone foto\'s (geen RAW)' };

function whenOk(d: DocSession, w?: StepWhen) {
  if (!w) return true;
  const st = d.state;
  const raw = !!rawLayer(d);
  switch (w) {
    case 'portrait':
      return st.height > st.width;
    case 'landscape':
      return st.width >= st.height;
    case 'raw':
      return raw;
    case 'notRaw':
      return !raw;
  }
}

/** De gebruiker kiest een laag in het lagenpaneel. */
export function recordSelectLayer(d: DocSession, layerId: string, mask: boolean) {
  if (!isRecording()) return;
  const list = flatList(d.state.layers);
  const i = list.findIndex((l) => l.id === layerId);
  if (i < 0) return;
  const l = list[i];
  // twee keer na elkaar dezelfde laag kiezen = één stap
  const last = rec!.steps[rec!.steps.length - 1];
  const step: ActionStep = { type: 'selectLayer', nl: `Laag kiezen: ${l.name}${mask ? ' (masker)' : ''}`, name: l.name, fromBottom: list.length - 1 - i, mask };
  if (last?.type === 'selectLayer') rec!.steps[rec!.steps.length - 1] = step;
  else rec!.steps.push(step);
  bump();
}

function resolve(steps: Pending[]): ActionStep[] {
  const out: ActionStep[] = [];
  const docs = ui().docs;
  for (const s of steps) {
    if (s.type !== 'adjustRef') {
      out.push(s);
      continue;
    }
    for (const d of docs) {
      const f = find(d.state.layers, s.layerId);
      if (f && f.layer.kind === 'adjust') {
        const l = f.layer as AdjustLayer;
        out.push({ type: 'adjust', nl: `Aanpassingslaag: ${l.name}`, name: l.name, adjust: structuredClone(l.adjust), opacity: l.opacity, blend: l.blend });
        break;
      }
    }
  }
  return out;
}

/** Stopt het opnemen en bewaart de actie. Geeft de bewaarde actie terug (of null als er niets was). */
export async function stopRecording(): Promise<RecordedAction | null> {
  if (!rec) return null;
  const r = rec;
  rec = null;
  bump();
  const steps = resolve(r.steps);
  const list = [...(ui().prefs.actions ?? [])];
  let saved: RecordedAction;
  const i = r.appendTo ? list.findIndex((a) => a.id === r.appendTo) : -1;
  if (i >= 0) {
    saved = { ...list[i], steps: [...list[i].steps, ...steps] };
    list[i] = saved;
  } else {
    if (!steps.length) return null;
    saved = { id: 'a-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: r.name, steps };
    list.push(saved);
  }
  await saveActions(list);
  return saved;
}

export async function saveActions(list: RecordedAction[]) {
  const p = await api().setPrefs({ actions: list });
  setUi({ prefs: p });
}

// ---------- afspelen ----------

export function rawLayer(d: DocSession): PixelLayer | null {
  const a = d.activeLayer;
  if (a?.kind === 'pixel' && a.raw) return a;
  return flatList(d.state.layers).find((l): l is PixelLayer => l.kind === 'pixel' && !!l.raw) ?? null;
}

export async function applyRawStep(d: DocSession, settings: RawSettings, signal?: AbortSignal) {
  const l = rawLayer(d);
  if (!l || l.kind !== 'pixel') throw new Error('geen RAW-laag in dit document');
  const src = await api().sessionSourcePath(d.id);
  if (!src) throw new Error('het originele RAW-bestand is niet bij dit document bewaard');
  await api().rawOpen(src);
  await ensureRawClean(src, settings, undefined, signal);
  const r = await api().rawRender(src, settings, d.state.space, null);
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  await d.applyRaw(l.id, r, settings, signal);
}

/** Lens en perspectief op de actieve pixellaag (bij een RAW-laag: opnieuw ontwikkelen). */
export async function applyGeometry(d: DocSession, geo: GeometrySettings, signal?: AbortSignal) {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') throw new Error('lens en perspectief werkt op een pixellaag');
  if (l.raw) {
    const s = l.raw.settings as RawSettings;
    return applyRawStep(d, { ...RAW_DEFAULTS, ...s, geometry: { ...RAW_DEFAULTS.geometry, ...geo } }, signal);
  }
  const R = wholeDoc(d.state);
  const data = await gatherColor(d, l.tiles, R, signal);
  await api().geomLoad(R.w, R.h, d.sourcePath, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  try {
    const r = await api().geomRender(geo, null);
    if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const tiles = scatterColor(d, new Uint16Array(r.pixels), R);
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(tiles)) if (v !== undefined) clean[k] = v;
    d.commit(updateLayer(d.history.current, l.id, { tiles: clean }), 'Lens en perspectief');
  } finally {
    api().geomUnload().catch(() => undefined);
  }
}

/** Voert één stap uit op het actieve document `d`. `runAsync` voert een menuopdracht uit en wacht erop. */
export async function playStep(d: DocSession, s: ActionStep, runAsync: (id: string) => Promise<void>, signal?: AbortSignal) {
  if (!whenOk(d, s.when)) return;
  switch (s.type) {
    case 'shape': {
      const W = d.state.width, H = d.state.height;
      return selectShape(d, s.polys.map((p) => p.map(([x, y]) => [x * W, y * H] as [number, number])), s.mode as SelectMode, s.nl, s.antiAlias);
    }
    case 'stroke':
      return playStroke(d, s);
    case 'wand':
      return magicWand(d, s.x * d.state.width, s.y * d.state.height, s.settings as WandSettings, s.mode as SelectMode, undefined, signal);
    case 'pause': {
      if (batchRunning) return;
      const v = await confirmDialog({ title: 'Actie gepauzeerd', text: `${s.message}\n\nDoe wat nodig is en klik dan op Doorgaan.`, buttons: [{ label: 'Actie stoppen', value: 'stop' }, { label: 'Doorgaan', value: 'go', primary: true }] });
      if (v !== 'go') throw new DOMException('Gestopt', 'AbortError');
      return;
    }
    case 'run':
      return runAsync(s.id);
    case 'filter': {
      const spec = FILTER_BY_ID[s.spec];
      if (!spec) throw new Error(`onbekend filter "${s.spec}"`);
      return applySpec(d, s.spec, s.values as any, undefined, signal);
    }
    case 'adjust': {
      const l = d.addAdjustment(structuredClone(s.adjust) as Adjustment, s.name);
      if (s.opacity !== 1 || s.blend !== 'normal') d.commit(updateLayer(d.history.current, l.id, { opacity: s.opacity, blend: s.blend as any }), 'Aanpassingslaag instellen');
      return;
    }
    case 'geometry':
      return applyGeometry(d, s.geometry, signal);
    case 'raw':
      return applyRawStep(d, s.settings, signal);
    case 'crop': {
      if (s.auto) return void (await autoCrop(d, s.auto, s.ratio, undefined, signal));
      const W = d.state.width, H = d.state.height;
      let r = { x: s.x * W, y: s.y * H, w: s.w * W, h: s.h * H };
      const opts = { free: s.free, keep: s.keep, size: s.size, fill: s.fill ? convertColor(hexToRgb(s.fill), 'srgb', d.state.space) : null };
      if (s.free && !s.ratio) return void (await cropDocument(d, { angle: s.angle, ...r }, s.nl, undefined, signal, opts));
      if (s.ratio) {
        // vaste verhouding: ook op een foto met andere maten precies die verhouding
        const w = Math.min(r.w, r.h * s.ratio), h = w / s.ratio;
        r = { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
      }
      return void (await cropDocument(d, { angle: s.angle, ...(s.free ? r : shrinkToFit(W, H, s.angle, r)) }, s.nl, undefined, signal, opts));
    }
    case 'resize':
      return void (await runResize(d, s, undefined, signal));
    case 'canvas':
      return void (await runCanvas(d, canvasTarget(s, d.state.width, d.state.height), s.color, undefined, signal));
    case 'selectLayer': {
      const list = flatList(d.state.layers);
      const named = list.filter((l) => l.name === s.name);
      const l = named.length === 1 ? named[0] : list[list.length - 1 - s.fromBottom];
      if (!l) throw new Error(`laag "${s.name}" niet gevonden`);
      d.setUiState({ activeLayerId: l.id, editMask: s.mask && !!l.mask });
      return;
    }
  }
}

/** Speelt een actie af op document `d`; gooit een fout met de naam van de mislukte stap. */
export async function playAction(d: DocSession, a: RecordedAction, runAsync: (id: string) => Promise<void>, signal?: AbortSignal, onStep?: (i: number) => void) {
  playing++;
  try {
    for (let i = 0; i < a.steps.length; i++) {
      if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      onStep?.(i);
      try {
        await playStep(d, a.steps[i], runAsync, signal);
      } catch (e: any) {
        if (e?.name === 'AbortError') throw e;
        throw new Error(`stap ${i + 1} (${a.steps[i].nl}): ${e?.message ?? e}`);
      }
    }
  } finally {
    playing--;
  }
}

export const isPlaying = () => playing > 0;

// ---------- batch ----------

export interface BatchOptions {
  files: string[];
  /** RAW: 'default' = standaardinstellingen, 'sidecar' = Lightroom-.xmp naast het bestand (anders standaard), of een RAW-voorinstelling */
  raw: { mode: 'default' | 'sidecar' | 'preset'; presetId?: string };
  actionId: string | null;
  presets: ExportPreset[];
  outDir: string;
  /** per exportvoorinstelling een submap met haar naam */
  subfolders: boolean;
  saveProject: boolean;
}

export interface BatchResult {
  done: number;
  failed: { file: string; error: string }[];
  written: string[];
  cancelled: boolean;
}

export function safeName(s: string) {
  return s.replace(/[\\/:*?"<>|]/g, '_').trim() || 'export';
}

/** Vrij bestandspad: bestaat het al, dan komt er " (2)", " (3)", … achter. */
export async function freePath(dir: string, base: string, ext: string, taken: Set<string>) {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  for (let i = 1; ; i++) {
    const p = `${dir}${dir.endsWith(sep) ? '' : sep}${base}${i > 1 ? ` (${i})` : ''}.${ext}`;
    if (!taken.has(p.toLowerCase()) && !(await api().pathExists(p))) {
      taken.add(p.toLowerCase());
      return p;
    }
  }
}
