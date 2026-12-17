// Alle acties van menu's, knoppen en sneltoetsen op één plek.
import { BRUSH_KEY, activeDoc, confirmDialog, isBrushTool, panels, runTask, setUi, toast, ui, useUi } from './store';
import { defaultAdjustment, lutFromCube, type AdjustType } from '../../core/adjust';
import { toHalf } from '../../core/half';
import { DocSession } from '../doc/session';
import { convertColor, hexToRgb } from '../../core/color';
import { nextZoom, zoomAt } from '../../core/viewport';
import { newId, updateLayer, type PixelLayer, type Rgba } from '../../core/document';
import { isRawPath, type EncodeOptions, type ExportPreset, type SpaceId } from '../../shared/api';
import { encodeOptionsFor, prepareExport } from './exportPresets';
import { chooseTool, groupKey } from './tools';
import { fillPath, pathToSelection, strokePath } from '../doc/paths';
import { deselect, invertSelection, reselect, selectAll, selectionToLayer, type ModifyKind } from '../doc/selectionOps';
import { contentAwareFill } from '../doc/retouchOps';
import { isPenToolId } from '../components/penTool';
import { activePixelLayer, applyFilter, convertToSmart, rasterize } from '../doc/filterOps';
import { SMART_MSG } from '../../core/document';
import { FILTER_BY_ID } from './filters';
import { quickTransform, startTransform } from '../components/transformTool';

const api = () => window.yelu;

export function addDoc(d: DocSession) {
  d.historyBudgetMB = ui().prefs.historyMemoryMB;
  d.autosaveSeconds = ui().prefs.autosaveSeconds;
  d.onError = (m) => toast(m, 'error');
  d.subscribe(() => setUi({ rev: ui().rev + 1 }));
  setUi({ docs: [...ui().docs, d], activeId: d.id, rev: ui().rev + 1 });
}

export function fgWorking(): [number, number, number] {
  const d = activeDoc();
  return convertColor(hexToRgb(ui().fg), 'srgb', d?.state.space ?? 'srgb');
}
export function bgWorking(): [number, number, number] {
  const d = activeDoc();
  return convertColor(hexToRgb(ui().bg), 'srgb', d?.state.space ?? 'srgb');
}

async function openPaths(paths: string[]) {
  const gpu = ui().gpu;
  if (!gpu) return;
  for (const p of paths) {
    if (p.toLowerCase().endsWith('.yelu')) {
      const d = await runTask(`Project openen`, () => DocSession.fromProject(gpu, api(), p), false);
      if (d) addDoc(d);
      continue;
    }
    if (isRawPath(p)) {
      // RAW: eerst ontwikkelen in het RAW-venster (één bestand tegelijk)
      setUi({ dialog: 'raw', rawJob: { mode: 'open', path: p } });
      await new Promise<void>((res) => {
        const unsub = useUi.subscribe((s) => {
          if (s.dialog !== 'raw' && !s.task) {
            unsub();
            res();
          }
        });
      });
      continue;
    }
    const d = await runTask(`${p.split(/[\\/]/).pop()} openen`, async () => {
      const img = await api().decodeImage(p, 'auto');
      const s = await DocSession.fromImage(gpu, api(), img);
      if (img.info.converted)
        toast(`Het kleurprofiel "${img.info.embeddedProfile}" is omgezet naar ${spaceName(img.info.space)}.`, 'info', 7000);
      else if (!img.info.embeddedProfile) toast('Geen kleurprofiel in het bestand: sRGB aangenomen.', 'info');
      return s;
    }, false);
    if (d) addDoc(d);
  }
}

export function spaceName(s: SpaceId) {
  return { srgb: 'sRGB', adobergb: 'Adobe RGB (1998)', displayp3: 'Display P3', prophoto: 'ProPhoto RGB' }[s];
}

export async function openFiles(paths?: string[]) {
  const list = paths ?? (await api().openImageDialog());
  if (list?.length) await openPaths(list);
}

async function placeImage() {
  const d = activeDoc();
  if (!d) return;
  const paths = await api().openImageDialog();
  if (!paths?.length) return;
  for (const p of paths) {
    const img = await runTask('Afbeelding plaatsen', () => api().decodeImage(p, d.state.space), false);
    if (!img) continue;
    if (img.info.converted) toast(`Omgezet naar de werkruimte van het document (${spaceName(d.state.space)}).`);
    d.placeImage(img);
  }
}

export async function saveDoc(asNew = false): Promise<boolean> {
  const d = activeDoc();
  if (!d) return false;
  let path = d.filePath;
  if (!path || asNew) {
    const base = d.title.replace(/\.[^.]+$/, '');
    path = await api().saveDialog({ title: 'Project opslaan', defaultPath: base + '.yelu', filters: [{ name: 'YeluStudio-project', extensions: ['yelu'] }] });
    if (!path) return false;
    if (!path.toLowerCase().endsWith('.yelu')) path += '.yelu';
  }
  const target = path;
  const r = await runTask('Project opslaan', async (p) => {
    await d.saveProject(target, p);
    return true;
  }, false);
  if (r) toast(`Opgeslagen: ${target.split(/[\\/]/).pop()}`);
  return !!r;
}

export async function closeDoc(id?: string): Promise<boolean> {
  const d = ui().docs.find((x) => x.id === (id ?? ui().activeId));
  if (!d) return true;
  if (d.dirty) {
    setUi({ activeId: d.id });
    const r = await confirmDialog({
      title: 'Wijzigingen opslaan?',
      text: `"${d.title}" heeft wijzigingen die nog niet als project zijn opgeslagen.`,
      buttons: [
        { label: 'Annuleren', value: 'cancel' },
        { label: 'Niet opslaan', value: 'discard', danger: true },
        { label: 'Opslaan', value: 'save', primary: true },
      ],
    });
    if (r === 'cancel') return false;
    if (r === 'save' && !(await saveDoc())) return false;
  }
  const docs = ui().docs.filter((x) => x !== d);
  setUi({ docs, activeId: ui().activeId === d.id ? (docs[docs.length - 1]?.id ?? null) : ui().activeId });
  await d.close();
  return true;
}

export async function quitApp() {
  for (const d of [...ui().docs]) if (!(await closeDoc(d.id))) return;
  api().confirmClose();
}

function newAdjust(d: DocSession, type: AdjustType) {
  d.addAdjustment(defaultAdjustment(type));
  panels.show('properties');
}

/** Laat een .cube-bestand kiezen en maakt er een LUT-aanpassing van (null bij annuleren of fout). */
export async function loadCube() {
  try {
    const f = await api().openCubeDialog();
    if (!f) return null;
    return lutFromCube(f.name, f.text, toHalf);
  } catch (e: any) {
    toast('Dit LUT-bestand kan YeluStudio niet lezen: ' + (e?.message ?? e), 'error');
    return null;
  }
}

function requireDoc(fn: (d: DocSession) => unknown) {
  return () => {
    const d = activeDoc();
    if (d) return fn(d) as void | Promise<unknown>;
  };
}

function viewSize(): [number, number] {
  const el = document.querySelector('.canvas-host') as HTMLElement | null;
  return el ? [el.clientWidth, el.clientHeight] : [1000, 700];
}

function zoomStep(dir: 1 | -1) {
  const d = activeDoc();
  if (!d) return;
  const [w, h] = viewSize();
  d.setView(zoomAt(d.view, w, h, w / 2, h / 2, nextZoom(d.view.zoom, dir)));
}

function paintCheck(d: DocSession): boolean {
  const why = d.canPaint();
  if (why) toast(why, 'warning');
  return !why;
}

export const ACTIONS_IMPL: Record<string, () => void | Promise<unknown>> = {
  'file.new': () => setUi({ dialog: 'new' }),
  'file.open': () => openFiles(),
  'file.openProject': async () => {
    const p = await api().openProjectDialog();
    if (p) await openPaths([p]);
  },
  'file.place': requireDoc(() => placeImage()),
  'file.save': () => saveDoc(),
  'file.saveAs': () => saveDoc(true),
  'file.export': requireDoc(() => setUi({ dialog: 'export' })),
  'file.close': () => closeDoc(),
  'edit.undo': requireDoc((d) => d.undo()),
  'edit.redo': requireDoc((d) => d.redo()),
  'edit.fillFg': requireDoc((d) => {
    if (paintCheck(d)) return runTask('Vullen', () => d.fill(fgWorking(), 'Vullen met voorgrondkleur'), false);
  }),
  'edit.fillBg': requireDoc((d) => {
    if (paintCheck(d)) return runTask('Vullen', () => d.fill(bgWorking(), 'Vullen met achtergrondkleur'), false);
  }),
  'edit.freeTransform': requireDoc((d) => startTransform(d)),
  'edit.warp': requireDoc((d) => startTransform(d, true)),
  'edit.flipH': requireDoc((d) => quickTransform(d, 'flipH')),
  'edit.flipV': requireDoc((d) => quickTransform(d, 'flipV')),
  'edit.rot90': requireDoc((d) => quickTransform(d, 'rot90')),
  'edit.rot-90': requireDoc((d) => quickTransform(d, 'rot-90')),
  'edit.rot180': requireDoc((d) => quickTransform(d, 'rot180')),
  'edit.contentFill': requireDoc((d) => {
    if (!d.state.selection) return toast('Maak eerst een selectie rond wat weg moet.', 'warning');
    if (paintCheck(d)) return runTask('Inhoudbewust vullen', (pr, signal) => contentAwareFill(d, pr, signal));
  }),
  'edit.clear': requireDoc((d) => runTask('Wissen', () => d.clearLayer(), false)),
  'edit.shortcuts': () => setUi({ dialog: 'shortcuts' }),
  'edit.prefs': () => setUi({ dialog: 'prefs' }),
  'layer.new': requireDoc((d) => d.addLayer()),
  'layer.duplicate': requireDoc((d) => d.duplicateLayer()),
  'layer.delete': requireDoc((d) => d.deleteLayer()),
  'layer.group': requireDoc((d) => d.groupActive()),
  'layer.ungroup': requireDoc((d) => d.ungroup()),
  'layer.clip': requireDoc((d) => d.toggleClip()),
  'layer.addMask': requireDoc((d) => d.addMask(false)),
  'layer.addMaskHide': requireDoc((d) => d.addMask(true)),
  'layer.deleteMask': requireDoc((d) => d.deleteMask()),
  'layer.toggleMask': requireDoc((d) => d.toggleMaskEnabled()),
  'layer.invertMask': requireDoc((d) => runTask('Masker omkeren', () => d.invertMask(), false)),
  'layer.toggleMaskTarget': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.mask) d.setUiState({ editMask: !d.state.editMask });
  }),
  'layer.raise': requireDoc((d) => d.raiseLower(-1)),
  'layer.lower': requireDoc((d) => d.raiseLower(1)),
  'layer.selectUp': requireDoc((d) => d.selectNeighbour(-1)),
  'layer.selectDown': requireDoc((d) => d.selectNeighbour(1)),
  'image.convert': requireDoc(() => setUi({ dialog: 'convert' })),
  'image.geometry': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.kind === 'pixel' && l.raw) return setUi({ dialog: 'raw', rawJob: { mode: 'edit', docId: d.id, layerId: l.id } });
    if (!l || l.kind !== 'pixel' || !Object.keys(l.tiles).length) return toast('Lens en perspectief werkt op een pixellaag met inhoud. Kies eerst zo\'n laag.', 'warning');
    setUi({ dialog: 'geometry' });
  }),
  'view.zoomIn': () => zoomStep(1),
  'view.zoomOut': () => zoomStep(-1),
  'view.fit': requireDoc((d) => {
    const [w, h] = viewSize();
    d.fit(w, h);
  }),
  'view.actual': requireDoc((d) => {
    const [w, h] = viewSize();
    d.setView(zoomAt(d.view, w, h, w / 2, h / 2, 1));
  }),
  'view.resetRotation': requireDoc((d) => {
    if (d.view.rotation !== 0) d.setView({ ...d.view, rotation: 0 });
  }),
  'view.rulers': () => setUi({ showRulers: !ui().showRulers }),
  'view.clipping': () => {
    setUi({ clipWarn: !ui().clipWarn });
    if (ui().clipWarn) toast('Clippingwaarschuwing aan: rood is uitgebeten wit, blauw is dichtgelopen zwart. Druk J om uit te zetten.');
  },
  'view.before': requireDoc((d) => {
    d.beforeView = !d.beforeView;
    d.emit();
    setUi({ rev: ui().rev + 1 });
  }),
  'view.guides': () => setUi({ showGuides: !ui().showGuides }),
  'view.lockGuides': () => setUi({ lockGuides: !ui().lockGuides }),
  'view.clearGuides': requireDoc((d) => {
    if (d.state.guides.h.length || d.state.guides.v.length) d.setGuides([], [], 'Hulplijnen wissen');
  }),
  'tool.marquee': () => groupKey('marquee'),
  'tool.lasso': () => groupKey('lasso'),
  'tool.wand': () => groupKey('wand'),
  'tool.brush': () => groupKey('brush'),
  'tool.stamp': () => groupKey('stamp'),
  'tool.retouch': () => groupKey('retouch'),
  'tool.blur': () => groupKey('blur'),
  'tool.tone': () => groupKey('tone'),
  'tool.gradient': () => groupKey('gradient'),
  'tool.eraser': () => groupKey('eraser'),
  'tool.eyedropper': () => groupKey('eyedropper'),
  'tool.hand': () => groupKey('hand'),
  'tool.zoom': () => groupKey('zoom'),
  'tool.rotate': () => chooseTool('rotate'),
  'select.all': requireDoc((d) => selectAll(d)),
  'select.deselect': requireDoc((d) => deselect(d)),
  'select.reselect': requireDoc((d) => reselect(d)),
  'select.invert': requireDoc((d) => runTask('Selectie omkeren', () => invertSelection(d), false)),
  'tool.pen': () => groupKey('pen'),
  'tool.move': () => groupKey('move'),
  'tool.pathsel': () => groupKey('pathsel'),
  'tool.text': () => groupKey('text'),
  'tool.shape': () => groupKey('shape'),
  'path.toSelection': requireDoc((d) => {
    const p = d.activePath;
    if (!p) return toast('Er is geen pad. Teken er een met de pen (P) of kies er een in het paneel Paden.', 'warning');
    return runTask('Pad naar selectie', () => pathToSelection(d, p, 'replace', ui().select.antiAlias), false);
  }),
  'path.fromSelection': requireDoc((d) => {
    if (!d.state.selection) return toast('Maak eerst een selectie.', 'warning');
    setUi({ dialog: 'makePath' });
  }),
  'path.fill': requireDoc((d) => {
    const p = d.activePath;
    if (!p) return toast('Er is geen pad om te vullen.', 'warning');
    const why = d.canPaint();
    if (why) return toast(why, 'warning');
    return runTask('Pad vullen', () => fillPath(d, p, fgWorking()), false);
  }),
  'path.stroke': requireDoc((d) => {
    const p = d.activePath;
    if (!p) return toast('Er is geen pad om te omlijnen.', 'warning');
    const why = d.canPaint();
    if (why) return toast(why, 'warning');
    return runTask('Pad omlijnen', () => strokePath(d, p, { ...ui().brush, smoothing: 0 }, fgWorking()), false);
  }),
  'path.new': requireDoc((d) => {
    const names = new Set(d.paths.map((p) => p.name));
    let n = 1;
    while (names.has(`Pad ${n}`)) n++;
    const p = { id: newId('p'), name: `Pad ${n}`, subpaths: [] };
    d.setPaths([...d.paths, p], p.id, 'Nieuw pad');
    if (!isPenToolId(ui().tool)) chooseTool('pen');
  }),
  'path.delete': requireDoc((d) => {
    const p = d.activePath;
    if (!p) return;
    const rest = d.paths.filter((x) => x.id !== p.id);
    d.setPaths(rest, null, 'Pad verwijderen');
  }),
  'path.hide': requireDoc((d) => d.setUiState({ activePathId: null })),
  'layer.rawEdit': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.raw) return toast('Kies eerst een RAW-laag (de achtergrond van een geopend RAW-bestand).', 'warning');
    setUi({ dialog: 'raw', rawJob: { mode: 'edit', docId: d.id, layerId: l.id } });
  }),
  'adjust.curves': requireDoc((d) => newAdjust(d, 'curves')),
  'adjust.levels': requireDoc((d) => newAdjust(d, 'levels')),
  'adjust.exposure': requireDoc((d) => newAdjust(d, 'exposure')),
  'adjust.hsl': requireDoc((d) => newAdjust(d, 'hsl')),
  'adjust.colorBalance': requireDoc((d) => newAdjust(d, 'colorBalance')),
  'adjust.blackWhite': requireDoc((d) => newAdjust(d, 'blackWhite')),
  'adjust.lut': requireDoc(async (d) => {
    const lut = await loadCube();
    if (!lut) return;
    d.addAdjustment(lut, lut.type === 'lut' ? lut.name : undefined);
    panels.show('properties');
  }),
  'filter.last': requireDoc((d) => {
    const f = lastFilter;
    if (!f) return toast('Je hebt nog geen filter gebruikt.', 'info');
    activePixelLayer(d);
    return runTask(f.nl, (pr, signal) => applyFilter(d, FILTER_BY_ID[f.id].build(f.values), f.nl, pr, signal, { spec: f.id, values: f.values }));
  }),
  'layer.toSmart': requireDoc((d) => runTask('Omzetten naar slim object', (_p, signal) => convertToSmart(d, signal))),
  'layer.style': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel') return toast('Laagstijlen werken op een pixel-, tekst- of vormlaag. Kies eerst zo\'n laag.', 'warning');
    setUi({ dialog: 'layerStyle', styleDialog: { layerId: l.id } });
  }),
  'layer.clearStyle': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.style) return toast('De actieve laag heeft geen laagstijl.', 'info');
    d.commit(updateLayer(d.history.current, l.id, { style: undefined } as Partial<PixelLayer>), 'Laagstijl wissen');
  }),
  'layer.rasterize': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.smart) return toast('De actieve laag is geen slim object.', 'info');
    rasterize(d);
  }),
  'filter.liquify': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !Object.keys(l.tiles).length) return toast('Uitvloeien werkt op een pixellaag met inhoud. Kies eerst zo\'n laag.', 'warning');
    if (d.state.editMask) return toast('Uitvloeien werkt op de pixels, niet op een masker. Klik op de laagminiatuur.', 'warning');
    if (l.smart) return toast(SMART_MSG, 'warning');
    setUi({ dialog: 'liquify' });
  }),
  'layer.freqSep': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !Object.keys(l.tiles).length) return toast('Frequentiescheiding werkt op een pixellaag met inhoud. Kies eerst zo\'n laag.', 'warning');
    setUi({ dialog: 'freqSep' });
  }),
  'select.colorRange': requireDoc(() => setUi({ dialog: 'colorRange' })),
  'select.refine': requireDoc((d) => (d.state.selection ? setUi({ dialog: 'refineEdge' }) : toast('Maak eerst een selectie.', 'warning'))),
  'select.feather': requireDoc((d) => modify(d, 'feather')),
  'select.expand': requireDoc((d) => modify(d, 'expand')),
  'select.contract': requireDoc((d) => modify(d, 'contract')),
  'select.border': requireDoc((d) => modify(d, 'border')),
  'select.smooth': requireDoc((d) => modify(d, 'smooth')),
  'layer.cutToLayer': requireDoc(async (d) => {
    if (!d.state.selection) return toast('Maak eerst een selectie.', 'warning');
    if (!(await selectionToLayer(d, true))) toast('Kies een pixellaag om uit te knippen.', 'warning');
  }),
  'color.swap': () => setUi({ fg: ui().bg, bg: ui().fg }),
  'color.reset': () => setUi({ fg: '#000000', bg: '#ffffff' }),
  'brush.smaller': () => resizeBrush(-1),
  'brush.larger': () => resizeBrush(1),
  'help.about': () => setUi({ dialog: 'about' }),
  'file.quit': () => quitApp(),
};

function modify(d: DocSession, kind: ModifyKind) {
  if (!d.state.selection) return toast('Maak eerst een selectie.', 'warning');
  setUi({ dialog: 'selModify', modifyKind: kind });
}

function resizeBrush(dir: 1 | -1) {
  const t = ui().tool;
  const key = isBrushTool(t) ? BRUSH_KEY[t] : t === 'quicksel' ? 'quickSel' : 'brush';
  const b = ui()[key];
  const step = b.size < 10 ? 1 : b.size < 50 ? 5 : b.size < 200 ? 10 : 50;
  setUi({ [key]: { ...b, size: Math.max(1, Math.min(2500, b.size + dir * step)) } } as any);
}

/** het laatst gebruikte filter, voor Filter > Laatste filter herhalen */
let lastFilter: { id: string; nl: string; values: Record<string, number | boolean | string> } | null = null;
export function rememberFilter(id: string, values: Record<string, number | boolean | string>) {
  lastFilter = { id, nl: FILTER_BY_ID[id].nl, values };
}

function openFilter(id: string) {
  const d = activeDoc();
  if (!d) return;
  if (!FILTER_BY_ID[id]) return;
  try {
    activePixelLayer(d);
  } catch (e: any) {
    return toast(String(e?.message ?? e), 'warning');
  }
  if (!FILTER_BY_ID[id].params.length) {
    rememberFilter(id, {});
    void runTask(FILTER_BY_ID[id].nl, (pr, signal) => applyFilter(d, FILTER_BY_ID[id].build({}), FILTER_BY_ID[id].nl, pr, signal, { spec: id, values: {} }));
    return;
  }
  setUi({ dialog: 'filter', filterDialog: { id } });
}

export function run(id: string) {
  if (id.startsWith('filter.open:')) return openFilter(id.slice('filter.open:'.length));
  const fn = ACTIONS_IMPL[id];
  if (!fn) return;
  try {
    const r = fn();
    if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch((e) => toast(String(e?.message ?? e), 'error'));
  } catch (e: any) {
    toast(String(e?.message ?? e), 'error');
  }
}

export async function newDocument(opts: { title: string; width: number; height: number; space: SpaceId; background: 'white' | 'black' | 'transparent' | 'bg' }) {
  const gpu = ui().gpu;
  if (!gpu) return;
  let bg: Rgba | null = null;
  if (opts.background === 'white') bg = [1, 1, 1, 1];
  else if (opts.background === 'black') bg = [0, 0, 0, 1];
  else if (opts.background === 'bg') {
    const c = convertColor(hexToRgb(ui().bg), 'srgb', opts.space);
    bg = [c[0], c[1], c[2], 1];
  }
  const d = await DocSession.blank(gpu, api(), { title: opts.title, width: opts.width, height: opts.height, space: opts.space, background: bg });
  addDoc(d);
}

/** Exporteert met een exportvoorinstelling (grootte, verscherpen, watermerk). */
export async function exportWithPreset(d: DocSession, preset: ExportPreset, path: string) {
  if (await api().isSourceFile(d.id, path)) {
    toast('Dit is het originele bestand. YeluStudio overschrijft het origineel nooit: kies een andere naam.', 'warning', 8000);
    return null;
  }
  const st = d.history.current;
  const r = await runTask('Exporteren', async (p, signal) => {
    const px = await d.compositePixels((f) => p(f * 0.6), signal);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const out = await prepareExport(api(), px, st.width, st.height, st.space, preset);
    p(0.85);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const res = await api().encodeImage(encodeOptionsFor(preset, path, out.width, out.height, st.space), out.pixels);
    p(1);
    return { ...res, w: out.width, h: out.height };
  });
  if (!r) return null;
  toast(`Geëxporteerd: ${r.path.split(/[\\/]/).pop()} (${r.w} × ${r.h} px, ${(r.bytes / 1e6).toFixed(1)} MB)`);
  for (const w of r.warnings) toast(w, 'warning', 9000);
  return r;
}

/** Exporteert de samengevoegde afbeelding; het origineel wordt nooit overschreven. */
export async function exportDoc(d: DocSession, opts: EncodeOptions) {
  if (await api().isSourceFile(d.id, opts.path)) {
    toast('Dit is het originele bestand. YeluStudio overschrijft het origineel nooit: kies een andere naam.', 'warning', 8000);
    return null;
  }
  const r = await runTask('Exporteren', async (p, signal) => {
    const px = await d.compositePixels((f) => p(f * 0.8), signal);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const res = await api().encodeImage(opts, px);
    p(1);
    return res;
  });
  if (!r) return null;
  toast(`Geëxporteerd: ${r.path.split(/[\\/]/).pop()} (${(r.bytes / 1e6).toFixed(1)} MB, ${r.bitDepth}-bit)`);
  for (const w of r.warnings) toast(w, 'warning', 9000);
  return r;
}
