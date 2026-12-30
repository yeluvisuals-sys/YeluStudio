// Alle acties van menu's, knoppen en sneltoetsen op één plek.
import { addSparkles, removeLook } from '../doc/chromeLooks';
import { saveSelectionAsChannel } from '../doc/channelOps';
import { autoAlignLayers } from './merge';
import { checkLinks, linkKey, linkState, linkedLayers, placeLinked, readSource, updateLinked } from '../doc/linkOps';
import { artboardFromLayers, boardsOf, releaseArtboard } from '../doc/artboards';
import { copy, cut, paste, pasteNew } from './clipboard';
import { openPsd, savePsd } from './psd';
import { BRUSH_KEY, activeDoc, confirmDialog, isBrushTool, panels, runTask, setUi, toast, ui, useUi } from './store';
import { ADJUST_INFO, defaultAdjustment, isFill, lutFromCube, type AdjustType } from '../../core/adjust';
import { autoLayer } from '../doc/autoColor';
import { definePattern } from './library';
import { defineBrush } from './brushes';
import type { AutoKind } from '../../core/adjustColor';
import { toHalf } from '../../core/half';
import { DocSession } from '../doc/session';
import { fadeSource } from '../doc/fillOps';
import { convertColor, hexToRgb } from '../../core/color';
import { nextZoom, zoomAt } from '../../core/viewport';
import { canStyle, effectCount } from '../doc/layerStyles';
import { find, mapLayer, newId, updateLayer, type Layer, type Rgba } from '../../core/document';
import { copyRawSettings, pasteRawSettings, pasteRawSettingsAll, virtualCopy } from './rawSync';
import { isRawPath, type EncodeOptions, type ExportPreset, type SpaceId } from '../../shared/api';
import { batchRawSize, encodeOptionsFor, FORMAT_EXT, prepareExport } from './exportPresets';
import { autoCrop } from './crop';
import { cropDocument, turnDocument } from '../doc/cropOps';
import { revealAll } from '../doc/outside';
import type { Turn } from '../../core/crop';
import { ensureRawClean } from './rawAi';
import { freePath, playAction, recordRun, recordStep, safeName, setBatchRunning, type BatchOptions, type BatchResult } from './automation';
import { applyPreset } from '../../core/presets';
import { RAW_DEFAULTS, type RawSettings } from '../../shared/api';
import { chooseTool, groupKey } from './tools';
import { fillPath, pathToSelection, strokePath } from '../doc/paths';
import { growSelection, toggleQuickMask, deselect, invertSelection, reselect, selectAll, selectionToLayer, type ModifyKind } from '../doc/selectionOps';
import { ALIGN_NL, DISTRIBUTE_NL, alignLayers, distributeLayers } from '../doc/layerOps';
import type { AlignKind, DistributeKind } from '../../core/snap';
import { contentAwareFill, selectionBounds } from '../doc/retouchOps';
import { isPenToolId } from '../components/penTool';
import { addArt, rasterizeFill } from '../doc/artOps';
import { activePixelLayer, applyFilter, convertToSmart, finishFilterMask, rasterize } from '../doc/filterOps';
import { SMART_MSG } from '../../core/document';
import { FILTER_BY_ID } from './filters';
import { applySpec } from './displace';
import { openSmartContent, replaceContent, saveSmartContent } from '../doc/smartContent';
import { applyMask, copyLayersTo, deleteHidden, layerToSelection, selectAllLayers, styleToLayers, toEdge, toggleLink } from '../doc/layerTools';
import { commitTextEdit } from '../components/textTool';
import { setMode } from './inks';
import { toggleSecond } from './secondView';
import { currentWorkspace } from './workspaces';
import { askPages } from './pages';
import { inkCurves } from '../../core/adjust';
import { combineShapes, layerToPath, pathToShape, textToShape, toPathShape } from '../doc/shapeOps';
import { SHAPE_PATH } from '../doc/shapePoints';
import { startPerspective } from '../components/perspectiveTool';
import { activeTransform, quickTransform, startTransform, transformAgain } from '../components/transformTool';
import type { LayerStyle } from '../../core/document';
import type { BlendIf } from '../../core/blendIf';
import { variantGroup } from './genfill';
import { addShadowToSelection, aiDenoise, removeBackground, removeObject, dayToDusk, removePeople, windowPull, selectSubject, upscaleImage } from './ai';

const api = () => window.yelu;

/** af en toe opruimen: ook documenten die in een ander tabblad openstaan */
let trimTimer: ReturnType<typeof setInterval> | null = null;

export function addDoc(d: DocSession) {
  d.historyBudgetMB = ui().prefs.historyMemoryMB;
  d.autosaveSeconds = ui().prefs.autosaveSeconds;
  d.onError = (m) => toast(m, 'error');
  d.inView = () => ui().activeId === d.id;
  trimTimer ??= setInterval(() => ui().docs.forEach((x) => x.trimMemory()), 30000);
  d.subscribe(() => setUi({ rev: ui().rev + 1 }));
  setUi({ docs: [...ui().docs, d], activeId: d.id, rev: ui().rev + 1 });
  void checkLinks().catch((e) => console.warn('koppelingen', e));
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
    if (/\.ps[db]$/i.test(p)) {
      const r = await runTask(`${p.split(/[\\/]/).pop()} openen`, (progress, signal) => openPsd(p, progress, signal));
      if (r) {
        addDoc(r.doc);
        if (r.info.converted) toast(`Het kleurprofiel "${r.info.profile ?? 'sRGB'}" is omgezet naar ${spaceName(r.info.space)}.`, 'info', 7000);
        if (r.notes.length)
          toast(`Niet of anders overgenomen: ${r.notes.join(', ')}. Het samengevoegde beeld uit de PSD staat verborgen bovenaan, om te vergelijken.`, 'warning', 12000);
        if (r.soft.length) toast(`Ziet er hetzelfde uit, maar is niet volledig bewerkbaar: ${r.soft.join(', ')}.`, 'info', 10000);
      }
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
    if (await askPages(p)) continue;
    const hide = showWhileOpening(p);
    const d = await runTask(`${p.split(/[\\/]/).pop()} openen`, async () => {
      const img = await api().decodeImage(p, 'auto');
      const s = await DocSession.fromImage(gpu, api(), img);
      if (img.info.converted)
        toast(`Het kleurprofiel "${img.info.embeddedProfile ?? 'CMYK (geen profiel in het bestand)'}" is omgezet naar ${spaceName(img.info.space)}.`, 'info', 7000);
      else if (!img.info.embeddedProfile) toast('Geen kleurprofiel in het bestand: sRGB aangenomen.', 'info');
      return s;
    }, false);
    if (d) addDoc(d);
    hide();
  }
}

/** Toont de foto al in het venster terwijl ze op volle grootte geladen wordt. Geeft de functie om te stoppen. */
function showWhileOpening(path: string): () => void {
  let done = false, url = '';
  void api().photoBytes(path).then(async (b) => {
    if (!b || done) return;
    const img = new Image();
    url = img.src = URL.createObjectURL(new Blob([b as BlobPart]));
    await img.decode().catch(() => undefined);
    if (!done && img.naturalWidth) setUi({ opening: { url, w: img.naturalWidth, h: img.naturalHeight } });
  }).catch(() => undefined);
  return () => {
    done = true;
    // het document staat klaar; pas na zijn eerste beeld weghalen, anders flitst het venster
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (ui().opening?.url === url) setUi({ opening: null });
      if (url) URL.revokeObjectURL(url);
    }));
  };
}

export function spaceName(s: SpaceId) {
  return { srgb: 'sRGB', adobergb: 'Adobe RGB (1998)', displayp3: 'Display P3', prophoto: 'ProPhoto RGB' }[s];
}

export async function openFiles(paths?: string[]) {
  const list = paths ?? (await api().openImageDialog());
  if (list?.length) await openPaths(list);
}

async function placeLinkedFile() {
  const d = activeDoc();
  const path = d && (await api().openImageDialog(true))?.[0];
  if (path) await runTask('Gekoppelde afbeelding plaatsen', (p, s) => placeLinked(d, path, p, s));
}

/** Andere open documenten waarin dit bestand gekoppeld is, meteen bijwerken. */
async function refreshLinksTo(path: string) {
  await checkLinks();
  for (const d of ui().docs) {
    const ids = linkedLayers(d).filter((l) => l.smart.linked.path === path && linkState(d, l.smart.linked) === 'changed').map((l) => l.id);
    if (ids.length && (await runTask('Gekoppelde inhoud bijwerken', (p, s) => updateLinked(d, ids, undefined, p, s).then(() => true)))) toast(`Bijgewerkt in "${d.title}".`);
  }
}

async function placeImage() {
  if (!activeDoc()) return;
  const paths = await api().openImageDialog();
  if (paths?.length) await placePaths(paths);
}

/** Zet foto's als laag in het open document (menu, of een foto die je op het canvas sleept). */
export async function placePaths(paths: string[]) {
  const d = activeDoc();
  if (!d) return;
  for (const p of paths) {
    const img = await runTask('Afbeelding plaatsen', async (pr, signal) => {
      const im = await api().decodeImage(p, d.state.space);
      await d.placeImage(im, pr, signal);
      return im;
    });
    if (!img) continue;
    if (img.info.converted) toast(`Omgezet naar de werkruimte van het document (${spaceName(d.state.space)}).`);
    if (img.info.width > d.state.width || img.info.height > d.state.height) toast('Passend gemaakt in het document. Ctrl+T om de grootte te wijzigen; alle pixels blijven bewaard.', 'info');
  }
}

export async function saveDoc(asNew = false): Promise<boolean> {
  const d = activeDoc();
  if (!d) return false;
  if (d.contentOf && !asNew) {
    const parent = ui().docs.find((x) => x.id === d.contentOf!.docId);
    if (parent) {
      const done = await runTask('Slim object bijwerken', async (p, signal) => {
        await saveSmartContent(d, parent, p, signal);
        return true;
      });
      if (done) toast(`Slim object bijgewerkt in "${parent.title}".`);
      return !!done;
    }
    toast('Het document met het slim object is gesloten. Je kunt dit als apart project bewaren.', 'warning');
  }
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
  if (r) {
    toast(`Opgeslagen: ${target.split(/[\\/]/).pop()}`);
    await refreshLinksTo(target);
  }
  return !!r;
}

export async function saveAsPsd(): Promise<boolean> {
  const d = activeDoc();
  if (!d) return false;
  const base = d.title.replace(/\.[^.]+$/, '');
  let path = await api().saveDialog({ title: 'Opslaan als PSD', defaultPath: base + '.psd', filters: [{ name: 'Photoshop (PSD)', extensions: ['psd'] }, { name: 'Groot document (PSB)', extensions: ['psb'] }] });
  if (!path) return false;
  if (!/\.ps[db]$/i.test(path)) path += '.psd';
  const target = path;
  const r = await runTask('Opslaan als PSD', (progress, signal) => savePsd(d, target, progress, signal));
  if (!r) return false;
  const mb = (r.bytes / 1048576).toFixed(r.bytes > 1048576 * 10 ? 0 : 1);
  toast(`Opgeslagen als PSD: ${target.split(/[\\/]/).pop()} (${r.layers} lagen, ${mb} MB)`);
  if (r.soft.length) toast(`Minder bewerkbaar in de PSD: ${r.soft.join(', ')}. Het .yelu-project houdt alles bewerkbaar.`, 'info', 10000);
  if (r.notes.length) toast(`Alleen in het samengevoegde beeld van de PSD, niet als aparte laag: ${r.notes.join(', ')}. Bewaar ook het .yelu-project om alles bewerkbaar te houden.`, 'warning', 12000);
  return true;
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

export async function closeOthers(id: string) {
  for (const d of [...ui().docs]) if (d.id !== id && !(await closeDoc(d.id))) return;
  setUi({ activeId: id });
}

export async function quitApp() {
  for (const d of [...ui().docs]) if (!(await closeDoc(d.id))) return;
  api().confirmClose();
}

function newAdjust(d: DocSession, type: AdjustType) {
  if (type === 'fillArt') {
    addArt(d, ui().art);
    panels.show('gradients');
    return;
  }
  const a = defaultAdjustment(type);
  if (a.type === 'modelCurves' && d.state.mode === 'lab') Object.assign(a, inkCurves('lab'));
  else if (a.type === 'modelCurves' && d.state.inkProfile) a.profile = d.state.inkProfile;
  if (a.type === 'fillColor') a.color = ui().fg;
  if (a.type === 'fillGradient') a.stops = a.stops.map((s) => ({ ...s, hex: ui().fg }));
  d.addAdjustment(a);
  panels.show('properties');
}

function auto(kind: AutoKind) {
  return requireDoc((d) => runTask({ tone: 'Automatisch toon', contrast: 'Automatisch contrast', color: 'Automatisch kleur' }[kind], async () => {
    await autoLayer(d, kind);
    panels.show('properties');
  }));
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

const growFrom = (d: DocSession, everywhere: boolean) =>
  d.state.selection ? runTask('Gelijke kleuren zoeken', (pr, signal) => growSelection(d, everywhere, ui().wand.tolerance, pr, signal)) : toast('Maak eerst een selectie.', 'warning');

function requireDoc(fn: (d: DocSession) => unknown) {
  return () => {
    const d = activeDoc();
    if (d) return fn(d) as void | Promise<unknown>;
  };
}

export function viewSize(): [number, number] {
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

/** gekopieerde laagstijl, om op andere lagen te plakken */
let styleClip: { style?: LayerStyle; fillOpacity?: number; blendIf?: BlendIf; fxGroup?: boolean } | null = null;

export const ACTIONS_IMPL: Record<string, () => void | Promise<unknown>> = {
  'file.new': () => setUi({ dialog: 'new' }),
  'file.open': () => openFiles(),
  'file.openProject': async () => {
    const p = await api().openProjectDialog();
    if (p) await openPaths([p]);
  },
  'file.place': requireDoc(() => placeImage()),
  'file.placeLinked': requireDoc(() => placeLinkedFile()),
  'file.exportBoards': requireDoc((d) => (boardsOf(d.state.layers).length ? setUi({ dialog: 'exportMany', exportMany: 'boards' }) : toast('Dit document heeft geen tekengebieden. Maak er een via Laag > Tekengebied.', 'info'))),
  'file.series': requireDoc(() => setUi({ dialog: 'series' })),
  'file.sheet': () => setUi({ dialog: 'sheet' }),
  'file.exportComps': requireDoc((d) => (d.state.comps?.length ? setUi({ dialog: 'exportMany', exportMany: 'comps' }) : (panels.show('comps'), toast('Dit document heeft nog geen composities. Bewaar er een met + in het paneel.', 'info')))),
  'view.brushes': () => panels.show('brushes'),
  'view.cloneSource': () => panels.show('cloneSource'),
  'view.comps': () => panels.show('comps'),
  'image.applyImage': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l) return toast('Kies eerst een laag.', 'warning');
    if (!(d.state.editMask && l.mask)) {
      if (l.kind !== 'pixel') return toast('Kies een pixellaag, of klik op een laagmasker.', 'info');
      const why = d.canPaint();
      if (why) return toast(why, 'info');
    }
    setUi({ dialog: 'applyImage' });
  }),
  'image.calculations': requireDoc(() => setUi({ dialog: 'calculations' })),
  'layer.newArtboard': requireDoc(() => setUi({ dialog: 'artboard' })),
  'layer.artboardFromLayers': requireDoc((d) => runTask('Tekengebied van lagen', () => artboardFromLayers(d))),
  'layer.releaseArtboard': requireDoc((d) => (d.activeLayer?.kind === 'group' && d.activeLayer.artboard ? releaseArtboard(d, d.activeLayer.id) : toast('Kies eerst een tekengebied in het lagenpaneel.', 'info'))),
  'layer.updateLinks': requireDoc(async (d) => {
    const all = linkedLayers(d);
    if (!all.length) return toast('Dit document heeft geen gekoppelde objecten.', 'info');
    await checkLinks();
    const ids = all.filter((l) => linkState(d, l.smart.linked) === 'changed').map((l) => l.id);
    if (!ids.length) return toast(all.some((l) => linkState(d, l.smart.linked) === 'missing') ? 'Er ontbreken bestanden. Koppel die lagen opnieuw bij Eigenschappen.' : 'Alle gekoppelde inhoud is al bij.', 'info');
    await runTask('Gekoppelde inhoud bijwerken', (p, s) => updateLinked(d, ids, undefined, p, s));
  }),
  'file.save': () => saveDoc(),
  'file.saveAs': () => saveDoc(true),
  'file.savePsd': () => saveAsPsd(),
  'file.export': requireDoc(() => setUi({ dialog: 'export' })),
  'file.batch': () => setUi({ dialog: 'batch' }),
  'file.mergeHdr': () => setUi({ dialog: 'merge', mergeStart: 'hdr' }),
  'file.stack': () => setUi({ dialog: 'merge', mergeStart: 'stack' }),
  'file.focusStack': () => setUi({ dialog: 'merge', mergeStart: 'focus' }),
  'file.panorama': () => setUi({ dialog: 'panorama' }),
  'file.close': () => closeDoc(),
  'file.closeAll': async () => { for (const d of [...ui().docs]) if (!(await closeDoc(d.id))) return; },
  'file.closeOthers': requireDoc((d) => closeOthers(d.id)),
  'file.revert': requireDoc((d) => { if (!d.revert()) toast('Er is niets veranderd om naar terug te keren.', 'info'); }),
  'file.info': requireDoc(() => setUi({ dialog: 'fileInfo' })),
  'image.duplicate': requireDoc((d) => runTask('Document dupliceren', async () => {
    const m = /^(.*?)(\.[^.]+)?$/.exec(d.title)!;
    addDoc(await d.duplicate(`${m[1]} kopie`));
  }, false)),
  'edit.undo': requireDoc((d) => d.undo()),
  'edit.redo': requireDoc((d) => d.redo()),
  'edit.cut': () => cut(),
  'edit.copy': () => copy(),
  'edit.copyMerged': () => copy(true),
  'edit.paste': () => paste('center'),
  'edit.pastePlace': () => paste('place'),
  'edit.pasteInto': () => paste('into'),
  'edit.pasteNew': () => pasteNew(),
  'edit.fillFg': requireDoc((d) => {
    if (paintCheck(d)) return runTask('Vullen', () => d.fill(fgWorking(), 'Vullen met voorgrondkleur'), false);
  }),
  'edit.fillBg': requireDoc((d) => {
    if (paintCheck(d)) return runTask('Vullen', () => d.fill(bgWorking(), 'Vullen met achtergrondkleur'), false);
  }),
  'edit.fill': requireDoc((d) => { if (paintCheck(d)) setUi({ dialog: 'fill' }); }),
  'edit.strokeSelection': requireDoc(() => setUi({ dialog: 'strokeSel' })),
  'edit.fade': requireDoc((d) => {
    const s = fadeSource(d);
    if (typeof s === 'string') return toast(s, 'warning');
    setUi({ dialog: 'fade' });
  }),
  'edit.freeTransform': requireDoc((d) => startTransform(d)),
  'edit.warp': requireDoc((d) => startTransform(d, true)),
  'edit.perspectiveWarp': requireDoc((d) => startPerspective(d)),
  'edit.flipH': requireDoc((d) => quickTransform(d, 'flipH')),
  'edit.flipV': requireDoc((d) => quickTransform(d, 'flipV')),
  'edit.rot90': requireDoc((d) => quickTransform(d, 'rot90')),
  'edit.rot-90': requireDoc((d) => quickTransform(d, 'rot-90')),
  'edit.rot180': requireDoc((d) => quickTransform(d, 'rot180')),
  'edit.contentFill': requireDoc((d) => {
    if (!d.state.selection) return toast('Maak eerst een selectie rond wat weg moet.', 'warning');
    if (paintCheck(d)) return runTask('Inhoudbewust vullen', (pr, signal) => contentAwareFill(d, pr, signal));
  }),
  'edit.removeWithShadow': requireDoc((d) => {
    if (paintCheck(d)) return removeObject(d, true);
  }),
  'edit.distractions': requireDoc(() => setUi({ dialog: 'distractions' })),
  'edit.genVariants': requireDoc((d) => {
    if (!variantGroup(d)) return toast('Kies een groep met varianten. Die krijg je als je bij Generatief vullen meer dan één variant vraagt.', 'warning');
    setUi({ dialog: 'variants' });
  }),
  'layer.match': requireDoc(() => setUi({ dialog: 'match' })),
  'filter.lamps': requireDoc((d) => {
    if (paintCheck(d)) setUi({ dialog: 'lamps' });
  }),
  'select.addShadow': requireDoc((d) => addShadowToSelection(d)),
  'edit.replaceSky': requireDoc(() => setUi({ dialog: 'sky' })),
  'edit.genFill': requireDoc((d) => {
    if (!d.state.selection) return toast('Selecteer eerst waar iets nieuws moet komen (bv. met de lasso of Objectselectie).', 'warning');
    setUi({ dialog: 'genFill' });
  }),
  'filter.aiDenoise': requireDoc((d) => aiDenoise(d)),
  'image.genExpand': requireDoc(() => setUi({ dialog: 'genExpand' })),
  'image.windowPull': requireDoc((d) => windowPull(d)),
  'image.dusk': requireDoc((d) => dayToDusk(d)),
  'image.upscale2': requireDoc((d) => upscaleImage(d, 2)),
  'image.upscale4': requireDoc((d) => upscaleImage(d, 4)),
  'edit.removeObject': requireDoc((d) => {
    if (paintCheck(d)) return removeObject(d);
  }),
  'select.subject': requireDoc((d) => selectSubject(d)),
  'select.text': requireDoc(() => setUi({ dialog: 'textSelect' })),
  'edit.removePeople': requireDoc((d) => {
    if (paintCheck(d)) return removePeople(d);
  }),
  'layer.removeBg': requireDoc((d) => removeBackground(d)),
  'edit.clear': requireDoc((d) => runTask('Wissen', () => d.clearLayer(), false)),
  'edit.shortcuts': () => setUi({ dialog: 'shortcuts' }),
  'edit.prefs': () => setUi({ dialog: 'prefs' }),
  'layer.new': requireDoc((d) => d.addLayer()),
  'layer.duplicate': requireDoc((d) => d.duplicateSelected()),
  'layer.delete': requireDoc((d) => d.deleteSelected()),
  'layer.group': requireDoc((d) => d.groupSelected()),
  'layer.mergeDown': requireDoc((d) => runTask('Lagen samenvoegen', (p, s) => d.mergeDown(p, s))),
  'layer.mergeVisible': requireDoc((d) => runTask('Zichtbare lagen samenvoegen', (p, s) => d.mergeVisible(false, p, s))),
  'layer.stampVisible': requireDoc((d) => runTask('Zichtbare lagen stempelen', (p, s) => d.mergeVisible(true, p, s))),
  'layer.flatten': requireDoc((d) => runTask('Plat maken', (p, s) => d.flatten(p, s))),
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
  'layer.autoAlign': requireDoc((d) => runTask('Lagen automatisch uitlijnen', (p, signal) => autoAlignLayers(d, 'auto', p, signal))),
  'layer.toFront': requireDoc((d) => toEdge(d, true)),
  'layer.toBack': requireDoc((d) => toEdge(d, false)),
  'layer.selectAll': requireDoc((d) => selectAllLayers(d)),
  'layer.link': requireDoc((d) => guard(() => toggleLink(d))),
  'layer.deleteHidden': requireDoc((d) => {
    if (!deleteHidden(d)) toast('Er zijn geen verborgen lagen.', 'info');
  }),
  'layer.applyMask': requireDoc((d) => runTask('Masker toepassen', (_p, signal) => applyMask(d, signal))),
  'layer.linkMask': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l?.mask) return toast('Deze laag heeft geen masker.', 'info');
    d.setLayerProps(l.id, { maskLoose: l.maskLoose ? undefined : true }, l.maskLoose ? 'Masker koppelen' : 'Masker loskoppelen');
  }),
  'layer.toSelection': requireDoc((d) => runTask('Selectie laden', async (_p, signal) => {
    if (!d.activeLayer) throw new Error('Kies eerst een laag.');
    await layerToSelection(d, d.activeLayer.id, 'layer', 'replace', signal);
  })),
  'layer.copyToDoc': requireDoc((d) => {
    const others = ui().docs.filter((x) => x.id !== d.id);
    if (!d.activeLayer) return toast('Kies eerst een laag.', 'warning');
    if (!others.length) return toast('Open eerst nog een foto of document om naar te kopiëren.', 'info');
    if (others.length === 1) return copyTo(d, others[0]);
    setUi({ menu: { x: innerWidth / 2 - 140, y: innerHeight / 3, items: others.map((o) => ({ label: `Naar ${o.title}`, act: () => void copyTo(d, o) })) } });
  }),
  'layer.exportEach': requireDoc((d) => (d.state.layers.length ? setUi({ dialog: 'exportMany', exportMany: 'layers' }) : undefined)),
  'layer.replaceContents': requireDoc(async (d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.smart || l.text || l.shape) return toast('Kies eerst een slim object. Een geplaatste foto is er een.', 'info');
    const path = (await api().openImageDialog(true))?.[0];
    if (path) await runTask('Inhoud vervangen', async (p, signal) => {
      const src = await readSource(d, path, d.state.space);
      await replaceContent(d, l.id, new Uint16Array(src.pixels), src.w, src.h, 'Inhoud vervangen', { linked: undefined }, p, signal, true);
    });
  }),
  'layer.styleToLayers': requireDoc((d) => runTask('Laagstijl naar lagen', (p, signal) => styleToLayers(d, p, signal))),
  'layer.raise': requireDoc((d) => d.raiseLower(-1)),
  'layer.lower': requireDoc((d) => d.raiseLower(1)),
  'layer.selectUp': requireDoc((d) => d.selectNeighbour(-1)),
  'layer.selectDown': requireDoc((d) => d.selectNeighbour(1)),
  'image.convert': requireDoc(() => setUi({ dialog: 'convert' })),
  'edit.prompt': requireDoc(() => setUi({ dialog: 'prompt' })),
  'image.size': requireDoc(() => setUi({ dialog: 'imageSize' })),
  'image.canvas': requireDoc(() => setUi({ dialog: 'canvasSize' })),
  'image.crop': requireDoc(() => setUi({ dialog: 'crop' })),
  'image.straighten': requireDoc((d) => {
    recordStep({ type: 'crop', nl: 'Automatisch rechtzetten', auto: 'level', angle: 0, x: 0, y: 0, w: 1, h: 1, ratio: null });
    return runTask('Rechtzetten', async (p, signal) => {
      if (!(await autoCrop(d, 'level', null, p, signal))) toast('De foto staat al recht, of er zijn geen duidelijke rechte lijnen.', 'info');
    });
  }),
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
  'view.proof': () => {
    const p = ui().proof;
    setUi({ proof: { ...p, on: !p.on } });
    if (!p.on) toast(`Drukproef aan: ${p.name}. Ctrl+Y zet ze uit.`);
  },
  'view.gamut': () => {
    const p = ui().proof;
    const g = !(p.on && p.gamut);
    setUi({ proof: { ...p, on: g || p.on, gamut: g } });
    if (g) toast('Gamutwaarschuwing aan: grijs is niet drukbaar met dit profiel.');
  },
  'image.modeRgb': requireDoc((d) => setMode(d, 'rgb')),
  'image.modeGray': requireDoc((d) => setMode(d, 'gray')),
  'image.modeCmyk': requireDoc((d) => setMode(d, 'cmyk')),
  'image.modeLab': requireDoc((d) => setMode(d, 'lab')),
  'image.inkProfile': requireDoc(() => setUi({ dialog: 'inkProfile' })),
  'view.proofSetup': () => setUi({ dialog: 'proof' }),
  'view.chan0': () => setUi({ viewChannel: 0 }),
  'view.chan1': () => setUi({ viewChannel: 1 }),
  'view.chan2': () => setUi({ viewChannel: 2 }),
  'view.chan3': () => setUi({ viewChannel: 3 }),
  'file.print': requireDoc(() => setUi({ dialog: 'print' })),
  'select.transform': requireDoc((d) => startTransform(d, false, 'Selectie transformeren', true)),
  'select.quickMask': requireDoc((d) => {
    if (activeTransform()) return;
    if (d.state.quickMask?.filter) return runTask('Filtermasker', (p, s) => finishFilterMask(d, p, s));
    toggleQuickMask(d);
    // zoals verwacht: met zwart wegnemen, met wit toevoegen
    if (d.state.quickMask) {
      setUi({ fg: '#000000', bg: '#ffffff' });
      if (!['brush', 'pencil', 'eraser', 'gradient', 'bucket'].includes(ui().tool)) chooseTool('brush');
    }
  }),
  ...Object.fromEntries((Object.keys(ALIGN_NL) as AlignKind[]).map((k) => [`align.${k}`, requireDoc((d) => runTask(ALIGN_NL[k], (p, s) => alignLayers(d, k, ui().alignToDoc, p, s)))])),
  ...Object.fromEntries((Object.keys(DISTRIBUTE_NL) as DistributeKind[]).map((k) => [`distribute.${k}`, requireDoc((d) => runTask(DISTRIBUTE_NL[k], (p, s) => distributeLayers(d, k, p, s)))])),
  'layer.lock': requireDoc((d) => d.toggleLock('all')),
  'view.snap': () => setUi({ snap: !ui().snap }),
  'view.grid': () => setUi({ showGrid: !ui().showGrid }),
  'view.notes': () => setUi({ showNotes: !ui().showNotes }),
  'window.second': () => toggleSecond(),
  'window.saveWorkspace': () => setUi({ dialog: 'workspace' }),
  'window.resetWorkspace': () => panels.workspace(currentWorkspace()),
  'view.gridSize': () => setUi({ dialog: 'grid' }),
  'tool.history': () => groupKey('histbrush'),
  'select.save': requireDoc((d) => {
    if (saveSelectionAsChannel(d)) {
      panels.show('channels');
      toast('Selectie bewaard in het kanalenpaneel. Ctrl-klik op het kanaal laadt ze weer.');
    } else toast('Er is geen selectie om te bewaren.', 'warning');
  }),
  'view.clipping': () => {
    setUi({ clipWarn: !ui().clipWarn });
    if (ui().clipWarn) toast('Clippingwaarschuwing aan: rood is uitgebeten wit, blauw is dichtgelopen zwart. Druk J om uit te zetten.');
  },
  'image.trim': requireDoc(() => setUi({ dialog: 'trim' })),
  'image.revealAll': requireDoc((d) => runTask('Alles tonen', async (pr, signal) => {
    if (!(await revealAll(d, pr, signal))) toast('Er valt niets buiten het beeld. Vink bij Bijsnijden "Weggesneden delen bewaren" aan om later terug te kunnen.');
  })),
  'image.cropSelection': requireDoc((d) => {
    const sel = d.state.selection;
    if (!sel) return toast('Maak eerst een selectie.', 'warning');
    return runTask('Bijsnijden', async (pr, signal) => {
      const r = await selectionBounds(d, sel, signal);
      if (r) await cropDocument(d, { angle: 0, ...r }, 'Bijsnijden tot de selectie', pr, signal, { keep: ui().cropKeep });
    });
  }),
  'view.split': requireDoc(() => setUi({ split: ui().split === null ? 0.5 : null })),
  ...Object.fromEntries((Object.entries({ 'image.rot90': 'cw', 'image.rot-90': 'ccw', 'image.rot180': 'half', 'image.flipH': 'flipH', 'image.flipV': 'flipV' }) as [string, Turn][]).map(([id, turn]) => [id, requireDoc(async (d) => {
    await runTask('Foto draaien', (pr, signal) => turnDocument(d, turn, pr, signal));
  })])),
  'view.before': requireDoc((d) => {
    d.beforeView = !d.beforeView;
    d.emit();
    setUi({ rev: ui().rev + 1 });
  }),
  'view.guides': () => setUi({ showGuides: !ui().showGuides }),
  'view.lockGuides': () => setUi({ lockGuides: !ui().lockGuides }),
  'view.newGuide': requireDoc(() => setUi({ dialog: 'guide' })),
  'view.guideLayout': requireDoc(() => setUi({ dialog: 'guideLayout' })),
  'edit.toolbar': () => setUi({ dialog: 'toolbar' }),
  'view.sideBySide': requireDoc((d) => {
    if (ui().compare) return setUi({ compare: null });
    const other = ui().docs.filter((x) => x !== d).at(-1);
    if (!other) return toast('Open eerst een tweede foto, dan kunnen ze naast elkaar.');
    setUi({ compare: other.id });
  }),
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
  'view.library': () => setUi({ view: ui().view === 'library' ? 'edit' : 'library' }),
  'raw.copySettings': requireDoc(() => copyRawSettings()),
  'raw.pasteSettings': requireDoc(() => pasteRawSettings()),
  'raw.pasteAll': requireDoc(() => pasteRawSettingsAll()),
  'raw.virtualCopy': requireDoc(() => virtualCopy()),
  'history.snapshot': requireDoc((d) => toast(`${d.snapshot()} gemaakt (zie Geschiedenis).`, 'info')),
  'layer.rawEdit': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.raw) return toast('Kies eerst een RAW-laag (de achtergrond van een geopend RAW-bestand).', 'warning');
    setUi({ dialog: 'raw', rawJob: { mode: 'edit', docId: d.id, layerId: l.id } });
  }),
  // elke soort aanpassingslaag; de LUT vraagt eerst een bestand (hieronder)
  ...Object.fromEntries((Object.keys(ADJUST_INFO) as AdjustType[]).map((t) => ['adjust.' + t, requireDoc((d) => void newAdjust(d, t))])),
  'image.autoTone': auto('tone'),
  'image.autoContrast': auto('contrast'),
  'image.autoColor': auto('color'),
  'edit.defineBrush': requireDoc((d) => runTask('Penseel maken', () => defineBrush(d))),
  'edit.definePattern': requireDoc((d) => runTask('Patroon maken', () => definePattern(d))),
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
    recordStep({ type: 'filter', spec: f.id, values: structuredClone(f.values), nl: f.nl });
    return runTask(f.nl, (pr, signal) => applySpec(d, f.id, f.values, pr, signal));
  }),
  'layer.toSmart': requireDoc((d) => runTask('Omzetten naar slim object', (_p, signal) => convertToSmart(d, signal))),
  'layer.editContents': requireDoc(async (d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !l.smart) return toast('Kies eerst een slim object.', 'info');
    if (l.text || l.shape) return toast('Tekst en vormen pas je aan met hun eigen gereedschap (T of U).', 'info');
    if (l.smart.linked) {
      if (linkState(d, l.smart.linked) === 'missing') return toast('Het gekoppelde bestand is niet gevonden. Koppel het opnieuw bij Eigenschappen.', 'warning');
      return openFiles([ui().links[linkKey(d, l.smart.linked.path)]?.path ?? l.smart.linked.path]);
    }
    const open = ui().docs.find((x) => x.contentOf?.docId === d.id && x.contentOf.layerId === l.id);
    if (open) return setUi({ activeId: open.id });
    const c = await runTask('Inhoud openen', (_p, signal) => openSmartContent(d, l, signal));
    if (!c) return;
    addDoc(c);
    toast('Pas de inhoud aan en bewaar met Ctrl+S: het slim object wordt dan bijgewerkt.', 'info', 7000);
  }),
  'layer.style': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l) return toast('Kies eerst een laag.', 'warning');
    setUi({ dialog: 'layerStyle', styleDialog: { layerId: l.id } });
  }),
  'layer.styles': () => panels.show('styles'),
  'layer.design': () => panels.show('design'),
  'file.templates': () => panels.show('templates'),
  'layer.dragLight': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || !canStyle(l) || !effectCount(l.style)) return toast('Kies eerst een laag met een laagstijl. Daarna sleep je het licht en de schaduw op de foto.', 'warning');
    setUi({ dialog: 'layerStyle', styleDialog: { layerId: l.id, mini: true } });
  }),
  'layer.scaleStyle': requireDoc((d) => {
    if (!d.selectedLayerIds().some((id) => find(d.state.layers, id)?.layer.style)) return toast('Kies eerst een laag met een laagstijl.', 'warning');
    setUi({ dialog: 'scaleStyle' });
  }),
  'layer.blendOptions': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l) return toast('Kies eerst een laag.', 'warning');
    setUi({ dialog: 'layerStyle', styleDialog: { layerId: l.id, focus: 'blend' } });
  }),
  'layer.copyStyle': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || (!l.blendIf && (l.fillOpacity ?? 1) === 1 && !l.style)) return toast('De actieve laag heeft geen laagstijl.', 'info');
    styleClip = { style: l.style, fillOpacity: l.fillOpacity, blendIf: l.blendIf, fxGroup: l.fxGroup };
    toast('Laagstijl gekopieerd. Kies andere lagen en plak ze daar.', 'info');
  }),
  'layer.pasteStyle': requireDoc((d) => {
    if (!styleClip) return toast('Kopieer eerst de laagstijl van een andere laag.', 'info');
    const { style, ...rest } = styleClip;
    let st = d.history.current;
    const ids = d.selectedLayerIds();
    for (const id of ids) st = { ...st, layers: mapLayer(st.layers, id, (l) => ({ ...l, ...rest, ...(canStyle(l) ? { style } : {}) }) as Layer) };
    if (ids.length) d.commit(st, 'Laagstijl plakken');
  }),
  'layer.addVectorMask': requireDoc((d) => {
    if (!d.activeLayer) return toast('Kies eerst een laag.', 'warning');
    if (d.activeLayer.kind === 'group' && d.activeLayer.artboard) return toast('Een tekengebied heeft al een eigen kader. Zet het vectormasker op een laag erin.', 'info');
    if (d.activeLayer.vectorMask) return toast('Deze laag heeft al een vectormasker.', 'info');
    d.addVectorMask();
    if (!d.activePath?.subpaths.length) toast('Teken met de pen (P) een gesloten vorm rond wat zichtbaar moet blijven.', 'info', 6000);
  }),
  'layer.deleteVectorMask': requireDoc((d) => d.deleteVectorMask()),
  'layer.rasterizeVectorMask': requireDoc((d) => (d.activeLayer?.vectorMask ? runTask('Vectormasker rasteren', () => d.rasterizeVectorMask()) : toast('De actieve laag heeft geen vectormasker.', 'info'))),
  'layer.sparkles': requireDoc((d) => runTask('Glinsteringen plaatsen', async () => {
    if (!(await addSparkles(d))) toast('Kies eerst een laag met tekst, een vorm of een logo.', 'warning');
  })),
  'layer.clearStyle': requireDoc((d) => {
    if (removeLook(d)) return;
    const ids = d.selectedLayerIds().filter((id) => find(d.state.layers, id)?.layer.style);
    if (!ids.length) return toast('De actieve laag heeft geen laagstijl.', 'info');
    let st = d.history.current;
    for (const id of ids) st = updateLayer(st, id, { style: undefined });
    d.commit(st, 'Laagstijl wissen');
  }),
  'layer.rasterize': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.kind === 'adjust' && isFill(l.adjust)) return void runTask('Vullaag rasteren', (_p, signal) => rasterizeFill(d, l, signal));
    if (!l || l.kind !== 'pixel' || !l.smart) return toast('De actieve laag is geen slim object of vullaag.', 'info');
    rasterize(d);
  }),
  'edit.puppet': requireDoc((d) => {
    const l = d.activeLayer;
    if (!l || l.kind !== 'pixel' || !Object.keys(l.tiles).length) return toast('Marionet verdraaien werkt op een pixellaag met inhoud. Kies eerst zo\'n laag.', 'warning');
    if (d.state.editMask) return toast('Marionet verdraaien werkt op de pixels, niet op een masker. Klik op de laagminiatuur.', 'warning');
    setUi({ dialog: 'puppet' });
  }),
  'shape.unite': requireDoc((d) => runTask('Vormen samenvoegen', () => combineShapes(d, [d.state.activeLayerId!, ...(d.state.selectedIds ?? [])], 'unite', 'Vormen samenvoegen'))),
  'shape.subtract': requireDoc((d) => runTask('Vorm aftrekken', () => combineShapes(d, [d.state.activeLayerId!, ...(d.state.selectedIds ?? [])], 'subtract', 'Vorm aftrekken'))),
  'shape.intersect': requireDoc((d) => runTask('Overlap van vormen', () => combineShapes(d, [d.state.activeLayerId!, ...(d.state.selectedIds ?? [])], 'intersect', 'Overlap van vormen'))),
  'shape.exclude': requireDoc((d) => runTask('Vormen zonder overlap', () => combineShapes(d, [d.state.activeLayerId!, ...(d.state.selectedIds ?? [])], 'exclude', 'Vormen zonder overlap'))),
  'shape.points': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.kind !== 'pixel' || !l.shape) return toast('Kies eerst een vormlaag.', 'info');
    if (l.smart?.filters.length) return toast('Deze vorm heeft slimme filters. Zet de laag eerst om naar pixels of haal de filters weg om de punten te bewerken.', 'warning', 7000);
    return runTask('Punten van de vorm', async () => {
      if (l.shape!.kind !== 'path' || (l.smart?.transform && !('quad' in l.smart.transform))) await toPathShape(d, l);
      d.setUiState({ activePathId: SHAPE_PATH + l.id });
      chooseTool('direct');
    });
  }),
  'layer.toPath': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.kind !== 'pixel' || (!l.shape && !l.text)) return toast('Kies eerst een tekstlaag of een vormlaag.', 'info');
    return runTask('Pad maken', () => layerToPath(d, l));
  }),
  'path.toShape': requireDoc((d) => {
    const { fillFromFg, ...style } = ui().shapeStyle;
    return runTask('Vorm maken van pad', () => pathToShape(d, { ...style, fill: fillFromFg ? ui().fg : style.fill }));
  }),
  'text.toShape': requireDoc((d) => {
    const l = d.activeLayer;
    if (l?.kind !== 'pixel' || !l.text) return toast('Kies eerst een tekstlaag.', 'info');
    return runTask('Tekst naar vorm', () => textToShape(d, l));
  }),
  'text.find': requireDoc(() => setUi({ dialog: 'findText' })),
  'text.spell': requireDoc(async () => {
    await commitTextEdit();
    setUi({ dialog: 'spell' });
  }),
  'layer.decontaminate': requireDoc((d) => {
    if (paintCheck(d)) setUi({ dialog: 'fringe' });
  }),
  'edit.glare': requireDoc((d) => {
    if (!d.state.selection) return toast('Selecteer eerst de schittering of weerspiegeling (bv. met de lasso, met een zachte rand).', 'warning');
    if (paintCheck(d)) setUi({ dialog: 'glare' });
  }),
  'edit.caScale': requireDoc(() => setUi({ dialog: 'caScale' })),
  'file.tether': () => (ui().tether ? void import('./tether').then((m) => m.tetherStop()) : setUi({ dialog: 'tether' })),
  'file.script': () => void import('./scripts').then((m) => m.runScriptFile()),
  'image.social': requireDoc(() => setUi({ dialog: 'social' })),
  'filter.reflection': requireDoc(() => setUi({ dialog: 'reflection' })),
  'filter.lensBlur': requireDoc((d) => {
    if (paintCheck(d)) setUi({ dialog: 'lensBlur' });
  }),
  'image.portrait': requireDoc((d) => {
    if (paintCheck(d)) setUi({ dialog: 'portrait' });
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
  'select.focus': requireDoc(() => setUi({ dialog: 'focusArea' })),
  'select.grow': requireDoc((d) => growFrom(d, false)),
  'select.similar': requireDoc((d) => growFrom(d, true)),
  'edit.transformAgain': requireDoc((d) => transformAgain(d, false)),
  'edit.transformCopy': requireDoc((d) => transformAgain(d, true)),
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
  'brush.softer': () => hardenBrush(-0.25),
  'brush.harder': () => hardenBrush(0.25),
  'view.panels': () => setUi({ hidePanels: !ui().hidePanels }),
  'view.fullscreen': () => toggleFullscreen(),
  'view.nextDoc': () => nextDoc(1),
  'view.prevDoc': () => nextDoc(-1),
  'view.edges': () => setUi({ showEdges: !ui().showEdges }),
  'help.about': () => setUi({ dialog: 'about' }),
  'file.quit': () => quitApp(),
};

/** Een fout van een snelle handeling als melding tonen. */
function guard(fn: () => void) {
  try {
    fn();
  } catch (e) {
    toast((e as Error).message, 'warning');
  }
}

export async function copyTo(d: DocSession, to: DocSession) {
  if (await runTask('Lagen kopiëren', (p) => copyLayersTo(d, to, p).then(() => true), false)) toast(`Gekopieerd naar "${to.title}".`);
}

function modify(d: DocSession, kind: ModifyKind) {
  if (!d.state.selection) return toast('Maak eerst een selectie.', 'warning');
  setUi({ dialog: 'selModify', modifyKind: kind });
}

/** Het penseel van het gekozen gereedschap, of null. */
const brushKey = () => (isBrushTool(ui().tool) ? BRUSH_KEY[ui().tool as keyof typeof BRUSH_KEY] : null);

function hardenBrush(by: number) {
  const key = brushKey();
  if (key) setUi({ [key]: { ...ui()[key], hardness: Math.max(0, Math.min(1, Math.round((ui()[key].hardness + by) * 4) / 4)) } } as any);
}

function toggleFullscreen() {
  const on = !ui().fullscreen;
  setUi({ fullscreen: on });
  if (on) void document.documentElement.requestFullscreen().catch(() => undefined);
  else if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}

function nextDoc(dir: 1 | -1) {
  const { docs, activeId } = ui();
  if (docs.length < 2) return;
  const i = docs.findIndex((d) => d.id === activeId);
  setUi({ activeId: docs[(i + dir + docs.length) % docs.length].id, rev: ui().rev + 1 });
}

let digits = { text: '', at: 0, what: '' };
/** Cijfertoetsen: dekking van het penseel (Shift = stroom), anders van de laag. 5 = 50 %, vlug 2 en 5 = 25 %. */
export function digitKey(n: string, shift: boolean) {
  const t = ui().tool, key = brushKey();
  const now = performance.now(), what = `${t}${shift}`;
  const second = digits.text.length === 1 && digits.what === what && now - digits.at < 700;
  digits = { text: second ? digits.text + n : n, at: now, what };
  const v = second ? Math.max(0.01, Number(digits.text) / 100) : n === '0' ? 1 : Number(n) / 10;
  if (key) return setUi({ [key]: { ...ui()[key], [shift ? 'flow' : 'opacity']: v } } as any);
  if (t === 'gradient') return setUi({ gradient: { ...ui().gradient, opacity: v } });
  if (t === 'bucket') return setUi({ bucket: { ...ui().bucket, opacity: v } });
  const d = activeDoc();
  if (!d?.activeLayer) return;
  let next = d.state;
  for (const id of d.selectedLayerIds()) next = updateLayer(next, id, shift ? { fillOpacity: v } : { opacity: v });
  d.commit(next, shift ? 'Vulling' : 'Dekking', 'digits' + shift);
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
    activePixelLayer(d, id);
  } catch (e: any) {
    return toast(String(e?.message ?? e), 'warning');
  }
  if (!FILTER_BY_ID[id].params.length) {
    rememberFilter(id, {});
    recordStep({ type: 'filter', spec: id, values: {}, nl: FILTER_BY_ID[id].nl });
    void runTask(FILTER_BY_ID[id].nl, (pr, signal) => applyFilter(d, FILTER_BY_ID[id].build({}), FILTER_BY_ID[id].nl, pr, signal, { spec: id, values: {} }));
    return;
  }
  setUi({ dialog: 'filter', filterDialog: { id } });
}

/** Voert een menuopdracht uit en wacht tot ze klaar is (voor acties en batch). */
export async function runAsync(id: string) {
  const fn = ACTIONS_IMPL[id];
  if (!fn) throw new Error(`onbekende opdracht "${id}"`);
  await fn();
}

export function run(id: string) {
  if (id.startsWith('filter.open:')) return openFilter(id.slice('filter.open:'.length));
  if (id.startsWith('panel:')) return panels.toggle(id.slice(6));
  if (id.startsWith('workspace:')) return panels.workspace(id.slice(10));
  const fn = ACTIONS_IMPL[id];
  if (!fn) return;
  try {
    const r = fn();
    recordRun(id, r);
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
  // socialmediaformaat: veilige zone meteen als hulplijnen
  const { SOCIAL_FORMATS, safeGuides } = await import('./social');
  const f = SOCIAL_FORMATS.find((x) => x.w === opts.width && x.h === opts.height && x.safe);
  if (f) {
    const g = safeGuides(f);
    d.setGuides(g.h, g.v, 'Veilige zone');
  }
  addDoc(d);
}

const sizeText = (b: number) => (b < 1e6 ? `${Math.round(b / 1024)} kB` : `${(b / 1e6).toFixed(1)} MB`);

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
    const res = await api().encodeImage({ ...encodeOptionsFor(preset, path, out.width, out.height, st.space, d.sourcePath, st), ppi: st.ppi ?? 300 }, out.pixels);
    p(1);
    return { ...res, w: out.width, h: out.height };
  });
  if (!r) return null;
  toast(`Geëxporteerd: ${r.path.split(/[\\/]/).pop()} (${r.w} × ${r.h} px, ${sizeText(r.bytes)}${r.quality ? `, kwaliteit ${r.quality}` : ''})`);
  if (r.inkMax) toast(`Inktdekking: hoogstens ${Math.round(r.inkMax)} %, gemiddeld ${Math.round(r.inkMean ?? 0)} %. ${r.inkMax > 330 ? 'Veel drukkers willen hoogstens 300 tot 330 %: vraag het na.' : ''}`, r.inkMax > 330 ? 'warning' : 'info', 9000);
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
    const res = await api().encodeImage({ ppi: d.history.current.ppi ?? 300, ...opts }, px);
    p(1);
    return res;
  });
  if (!r) return null;
  toast(`Geëxporteerd: ${r.path.split(/[\\/]/).pop()} (${(r.bytes / 1e6).toFixed(1)} MB, ${r.bitDepth}-bit)`);
  for (const w of r.warnings) toast(w, 'warning', 9000);
  return r;
}

// ---------- acties en batch ----------

/** Speelt een opgenomen actie af op het actieve document. */
export async function playActionOnActive(actionId: string) {
  const d = activeDoc();
  const a = (ui().prefs.actions ?? []).find((x) => x.id === actionId);
  if (!d || !a) return;
  const ctl = new AbortController();
  try {
    setUi({ task: { label: `Actie "${a.name}"`, progress: 0, cancel: () => ctl.abort() } });
    await playAction(d, a, runAsync, ctl.signal, (i) => setUi({ task: { label: `Actie "${a.name}": ${a.steps[i].nl}`, progress: i / a.steps.length, cancel: () => ctl.abort() } }));
    toast(`Actie "${a.name}" afgespeeld (${a.steps.length} ${a.steps.length === 1 ? 'stap' : 'stappen'}).`);
  } catch (e: any) {
    if (e?.name === 'AbortError') toast(`Actie "${a.name}" gestopt.`);
    else toast(`Actie "${a.name}" is niet gelukt bij ${e?.message ?? e}`, 'error', 9000);
  } finally {
    setUi({ task: null });
  }
}

/** Opent een bestand voor de batch zonder venster: RAW met de gekozen instellingen. */
export async function openForBatch(p: string, raw: BatchOptions['raw'], rawPresetSettings: Record<string, unknown> | null, signal: AbortSignal, maxLong: number | null = null) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  if (isRawPath(p)) {
    let s: RawSettings = RAW_DEFAULTS;
    if (raw.mode === 'sidecar') {
      const sc = await api().rawSidecar(p);
      if (sc) s = applyPreset(RAW_DEFAULTS, sc.preset.settings);
    } else if (raw.mode === 'preset' && rawPresetSettings) s = applyPreset(RAW_DEFAULTS, rawPresetSettings);
    const space = ui().prefs.defaultSpace;
    await api().rawOpen(p, maxLong && !(s.aiDenoise > 0) ? 'small' : 'full');
    await ensureRawClean(p, s, undefined, signal);
    const r = await api().rawRender(p, s, space, maxLong, true);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    return DocSession.fromRaw(gpu, api(), p, r, space, s);
  }
  if (/\.ps[db]$/i.test(p)) return (await openPsd(p, () => undefined, signal)).doc;
  const img = await api().decodeImage(p, 'auto');
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return DocSession.fromImage(gpu, api(), img);
}

/** Sluit een document zonder te vragen (batch: alles is al weggeschreven). */
export async function discardDoc(d: DocSession) {
  const docs = ui().docs.filter((x) => x !== d);
  setUi({ docs, activeId: ui().activeId === d.id ? (docs[docs.length - 1]?.id ?? null) : ui().activeId });
  await d.close();
}

const dirSep = (dir: string) => (dir.includes('\\') && !dir.includes('/') ? '\\' : '/');
const baseName = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '');

/**
 * Batch: elk bestand openen (RAW met de gekozen instellingen), de actie afspelen en exporteren met
 * elke gekozen voorinstelling. Bestaande bestanden worden nooit overschreven (er komt " (2)" achter).
 */
export async function runBatch(o: BatchOptions): Promise<BatchResult> {
  const res: BatchResult = { done: 0, failed: [], written: [], cancelled: false };
  const action = o.actionId ? ((ui().prefs.actions ?? []).find((a) => a.id === o.actionId) ?? null) : null;
  let rawPreset: Record<string, unknown> | null = null;
  if (o.raw.mode === 'preset' && o.raw.presetId) rawPreset = (await api().presetList()).find((x) => x.id === o.raw.presetId)?.settings ?? null;
  const ctl = new AbortController();
  const redevelops = !!action?.steps.some((s) => s.type === 'raw' || s.type === 'geometry');
  // enkel kleine exports zonder actie: op een kleinere maat ontwikkelen (nog altijd ruim groter dan de export)
  const small = !action && !o.saveProject ? batchRawSize(o.presets) : null;
  const taken = new Set<string>();
  const n = o.files.length;
  const status = (i: number, what: string, f = 0) =>
    setUi({ task: { label: `Batch ${i + 1} van ${n}: ${o.files[i].split(/[\\/]/).pop()} (${what})`, progress: (i + f) / n, cancel: () => ctl.abort() } });
  try {
    for (let i = 0; i < n; i++) {
      if (ctl.signal.aborted) {
        res.cancelled = true;
        break;
      }
      const file = o.files[i];
      let d: DocSession | null = null;
      try {
        status(i, 'openen');
        d = await openForBatch(file, o.raw, rawPreset, ctl.signal, small);
        addDoc(d);
        // de volgende RAW alvast ontwikkelen terwijl deze geëxporteerd wordt (niet als de actie zelf opnieuw ontwikkelt)
        const next = o.files[i + 1];
        if (next && isRawPath(next) && !redevelops) void api().engineOp('raw_prefetch', { path: next, quick: !!small }, new ArrayBuffer(0)).catch(() => undefined);
        if (action) {
          status(i, `actie "${action.name}"`, 0.3);
          setBatchRunning(true);
          try {
            await playAction(d, action, runAsync, ctl.signal);
          } finally {
            setBatchRunning(false);
          }
        }
        const st = d.history.current;
        if (o.presets.length) {
          status(i, 'samenvoegen', 0.5);
          const px = await d.compositePixels(undefined, ctl.signal);
          for (const [k, pr] of o.presets.entries()) {
            if (ctl.signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
            status(i, `exporteren: ${pr.name}`, 0.5 + (0.45 * k) / o.presets.length);
            let dir = o.outDir;
            if (o.subfolders) {
              dir = `${o.outDir}${o.outDir.endsWith(dirSep(o.outDir)) ? '' : dirSep(o.outDir)}${safeName(pr.name)}`;
              await api().makeDir(dir);
            }
            const path = await freePath(dir, safeName(baseName(file) + (pr.suffix ?? '')), FORMAT_EXT[pr.format], taken);
            const out = await prepareExport(api(), px, st.width, st.height, st.space, pr);
            await api().encodeImage({ ...encodeOptionsFor(pr, path, out.width, out.height, st.space, file, st), ppi: st.ppi ?? 300 }, out.pixels);
            res.written.push(path);
          }
        }
        if (o.saveProject) {
          status(i, 'project opslaan', 0.95);
          const path = await freePath(o.outDir, safeName(baseName(file)), 'yelu', taken);
          await d.saveProject(path);
          res.written.push(path);
        }
        res.done++;
      } catch (e: any) {
        if (e?.name === 'AbortError' || ctl.signal.aborted) {
          res.cancelled = true;
          break;
        }
        res.failed.push({ file, error: String(e?.message ?? e) });
      } finally {
        if (d) await discardDoc(d).catch(() => undefined);
      }
    }
  } finally {
    setUi({ task: null });
  }
  return res;
}
