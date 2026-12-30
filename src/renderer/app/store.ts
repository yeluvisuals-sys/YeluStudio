// Toestand van de interface (niet van een document): gereedschap, kleuren, open documenten.
import type { RawJob } from '../components/RawDialog';
import { create } from 'zustand';
import type { Gpu } from '../gpu/gpu';
import type { DocSession } from '../doc/session';
import { DEFAULT_PREFS, type Prefs, type RecoverableSession } from '../../shared/api';
import { effectiveKeymap, type Keymap } from '../../core/keymap';
import type { BrushSettings } from '../gpu/brush';
import type { SelectMode } from '../../core/selection';
import type { ModifyKind, WandSettings } from '../doc/selectionOps';
import type { MagneticSettings } from '../doc/smartSelect';
import type { ShapeStyle, TextInfo, TextStyle } from '../../core/document';
import type { MoveMode, PatchMode } from '../doc/retouchOps';
import type { CloneSample } from '../../core/cloneMap';
import type { MixerSettings } from '../gpu/smudge';
import { builtinPattern } from '../../core/pattern';
import type { TransformInfo } from '../components/transformTool';
import type { GradientType } from '../gpu/maskops';
import type { GradientStop } from '../../core/gradient';
import { newDesign } from '../../core/design';
import { defaultArt } from '../../core/art';
import type { AdjustPreset } from './library';
import { loadChoices, saveChoices, type UiChoices } from './uiChoices';
import type { PatternRef } from '../../core/adjust';
import type { BlendMode } from '../../core/blend';

export type { GradientStop };

export interface GradientSettings {
  type: GradientType;
  colors: 'fgbg' | 'fgtrans' | 'bw' | 'custom';
  /** eigen verloop: kleurpunten in sRGB (hex) met dekking 0..1, positie 0..1 */
  stops?: GradientStop[];
  reverse: boolean;
  opacity: number; // 0..1
  dither: boolean;
  blend: BlendMode;
}

/** gereedschappen die met een penseelpunt werken, en waar hun penseelinstellingen staan */
export const BRUSH_KEY = {
  brush: 'brush',
  pencil: 'pencil',
  colorreplace: 'replaceBrush',
  eraser: 'eraser',
  bgeraser: 'bgEraser',
  clone: 'stamp',
  heal: 'stamp',
  spot: 'stamp',
  dodge: 'toneBrush',
  burn: 'toneBrush',
  sponge: 'toneBrush',
  blur: 'fxBrush',
  sharpen: 'fxBrush',
  smudge: 'fxBrush',
  mixer: 'mixBrush',
  patternstamp: 'stamp',
  remove: 'removeBrush',
  histbrush: 'histBrush',
} as const;
export type BrushTool = keyof typeof BRUSH_KEY;
export const isBrushTool = (t: string): t is BrushTool => t in BRUSH_KEY;

export interface CloneSettings {
  /** uitgelijnd: de afstand tussen bron en penseel blijft gelijk over streken heen */
  aligned: boolean;
  sample: CloneSample;
  /** aanpassingslagen niet meenemen bij het bemonsteren */
  skipAdjust: boolean;
  /** klonen binnen het getekende vlak */
  perspective: boolean;
  /** de bron in het penseel tonen vóór je schildert */
  overlay: boolean;
}

/** Eén van de vijf bronnen van de kloonstempel en het retoucheerpenseel. */
export interface CloneSlot {
  docId: string | null;
  point: [number, number];
  /** plek waar het bronpunt terechtkwam (uitgelijnd klonen) */
  anchor: [number, number] | null;
  scale: number;
  angle: number;
  flipX: boolean;
  flipY: boolean;
}
export const EMPTY_SLOT: CloneSlot = { docId: null, point: [0, 0], anchor: null, scale: 1, angle: 0, flipX: false, flipY: false };

export interface ToneSettings {
  range: 0 | 1 | 2; // schaduwen, middentonen, hooglichten
  exposure: number; // 0..1
}

export interface BucketSettings extends WandSettings {
  fill: 'fg' | 'pattern';
  pattern: PatternRef;
  blend: BlendMode;
  opacity: number; // 0..1
}

export interface SpongeSettings {
  mode: 'desaturate' | 'saturate';
  strength: number; // 0..1
}

export interface ReplaceSettings {
  /** 0..255, zoals bij de toverstaf */
  tolerance: number;
  /** wat er van de voorgrondkleur overgenomen wordt */
  mode: 0 | 1 | 2 | 3; // kleur, kleurtoon, verzadiging, lichtsterkte
}

export interface BgEraseSettings {
  tolerance: number; // 0..255
  /** voorgrondkleur nooit wegvegen */
  protectFg: boolean;
}

export type ToolId =
  | 'mixer'
  | 'patternstamp'
  | 'remove'
  | 'blur'
  | 'sharpen'
  | 'smudge'
  | 'circle'
  | 'pencil'
  | 'colorreplace'
  | 'bgeraser'
  | 'magiceraser'
  | 'sponge'
  | 'maglasso'
  | 'move'
  | 'freepen'
  | 'curvpen'
  | 'addanchor'
  | 'delanchor'
  | 'convert'
  | 'pathsel'
  | 'patch'
  | 'camove'
  | 'redeye'
  | 'quicksel'
  | 'objsel'
  | 'text'
  | 'rectShape'
  | 'ellipseShape'
  | 'lineShape'
  | 'polyShape'
  | 'customShape'
  | 'vtext'
  | 'measure'
  | 'note'
  | 'marquee' | 'ellipse' | 'lasso' | 'polylasso' | 'wand' | 'gradient' | 'bucket' | 'clone' | 'heal' | 'spot' | 'histbrush' | 'dodge' | 'burn' | 'brush' | 'eraser' | 'pen' | 'direct' | 'eyedropper' | 'hand' | 'zoom' | 'rotate';

export interface SelectSettings {
  mode: SelectMode;
  antiAlias: boolean;
}

export interface Toast {
  id: number;
  kind: 'info' | 'warning' | 'error';
  text: string;
  /** knop in de melding, bijvoorbeeld om iets terug te zetten */
  action?: { label: string; run: () => void };
}

export interface Task {
  label: string;
  progress: number | null; // 0..1, null = onbepaald
  cancel: (() => void) | null;
}

export interface ProofSettings {
  on: boolean;
  gamut: boolean;
  /** pad naar een ICC-profiel; null = ingebouwd CMYK (FOGRA39-benadering) */
  profile: string | null;
  name: string;
  intent: 'relative' | 'perceptual';
  bpc: boolean;
}

export type DialogId = null | 'guide' | 'guideLayout' | 'findText' | 'toolbar' | 'fileInfo' | 'fill' | 'strokeSel' | 'fade' | 'focusArea' | 'trim' | 'imageSize' | 'artboard' | 'exportMany' | 'applyImage' | 'calculations' | 'canvasSize' | 'grid' | 'social' | 'gallery' | 'tether' | 'portrait' | 'lensBlur' | 'sky' | 'reflection' | 'new' | 'export' | 'shortcuts' | 'recovery' | 'convert' | 'about' | 'prefs' | 'selModify' | 'refineEdge' | 'colorRange' | 'freqSep' | 'makePath' | 'raw' | 'crop' | 'geometry' | 'liquify' | 'filter' | 'layerStyle' | 'scaleStyle' | 'batch' | 'recordAction' | 'merge' | 'panorama' | 'genFill' | 'genExpand' | 'puppet' | 'caScale' | 'proof' | 'print' | 'glare' | 'fringe' | 'spell' | 'textSelect' | 'prompt' | 'inkProfile' | 'pages' | 'workspace' | 'series' | 'sheet' | 'match' | 'lamps' | 'distractions' | 'variants';

export interface ConfirmRequest {
  title: string;
  text: string;
  buttons: { label: string; value: string; primary?: boolean; danger?: boolean }[];
  resolve: (v: string) => void;
}

/** Wat een venster doet als er na het aanklikken van de foto doorgesleept wordt (schermpixels). */
export interface PickDrag { move(dx: number, dy: number): void; up(): void }

interface UiState extends UiChoices {
  /** document dat naast het actieve staat, en of het zoom en plek volgt */
  compare: string | null;
  compareLink: boolean;
  gpu: Gpu | null;
  gpuError: string | null;
  docs: DocSession[];
  activeId: string | null;
  /** verhoogt bij elke wijziging in een document, zodat panelen opnieuw tekenen */
  rev: number;
  tool: ToolId;
  brush: BrushSettings;
  eraser: BrushSettings;
  stamp: BrushSettings;
  toneBrush: BrushSettings;
  pencil: BrushSettings;
  replaceBrush: BrushSettings;
  bgEraser: BrushSettings;
  sponge: SpongeSettings;
  fxBrush: BrushSettings;
  histBrush: BrushSettings;
  mixBrush: BrushSettings;
  removeBrush: BrushSettings;
  mixer: MixerSettings;
  /** natte vinger: begint met de voorgrondkleur; waaruit bemonsterd wordt */
  smudgeOpts: { finger: boolean; sample: CloneSample };
  /** snel retoucheerpenseel en verwijderpenseel */
  healSample: CloneSample;
  patternStamp: { pattern: PatternRef; scale: number; aligned: boolean };
  /** sterkte van vervagen/verscherpen/natte vinger, 0..1 */
  fxStrength: number;
  replace: ReplaceSettings;
  bgErase: BgEraseSettings;
  magicEraser: WandSettings;
  patch: { mode: PatchMode };
  caMove: { mode: MoveMode; adapt: boolean };
  redEye: { pupil: number; darken: number };
  /** opmaak voor nieuwe tekst */
  textStyle: TextStyle;
  /** opmaak voor nieuwe vormen; vulling volgt de voorgrondkleur tot je zelf een kleur kiest */
  shapeStyle: ShapeStyle & { fillFromFg: boolean };
  /** merktekens van het open filter op de foto */
  filterMarks: { docId: string; kind: import('./filtersMore').MarkKind; items: import('./filtersMore').Mark[]; sel: number; change: (items: import('./filtersMore').Mark[], sel: number, done: boolean) => void } | null;
  /** tekst die nu in het tekstvak op het canvas bewerkt wordt */
  textEdit: { docId: string; layerId: string | null; info: TextInfo; sel: [number, number] } | null;
  clone: CloneSettings;
  /** bronnen van kloonstempel/retoucheerpenseel (Alt+klik) */
  cloneSlots: CloneSlot[];
  cloneSlot: number;
  /** vlak voor klonen in perspectief; tijdens het tekenen minder dan vier hoeken */
  clonePlane: { docId: string; quad: [number, number][] } | null;
  tone: ToneSettings;
  select: SelectSettings;
  wand: WandSettings;
  magnetic: MagneticSettings;
  quickSel: { size: number };
  /** actieve vrije transformatie (getallen voor de optiebalk) */
  xform: TransformInfo | null;
  gradient: GradientSettings;
  bucket: BucketSettings;
  /** welke wijziging het venster Selectie wijzigen toont */
  modifyKind: ModifyKind;
  /** als een venster pixels uit de foto wil kiezen: klik in het beeld gaat hierheen */
  pickHandler: ((x: number, y: number, e: { shiftKey: boolean; altKey: boolean }) => PickDrag | void) | null;
  /** voor/na naast elkaar: plaats van de lijn (0…1), null = uit */
  split: number | null;
  /** bijsnijden: weggesneden pixels bij de lagen bewaren */
  cropKeep: boolean;
  /** pipet: gemiddelde van zoveel bij zoveel pixels */
  sampleSize: number;
  /** per gereedschapsgroep het laatst gekozen gereedschap */
  toolInGroup: Record<string, ToolId>;
  fg: string; // sRGB hex
  bg: string;
  showRulers: boolean;
  /** magnetisch uitlijnen */
  snap: boolean;
  showGrid: boolean;
  /** notities ook tonen als een ander gereedschap gekozen is */
  showNotes: boolean;
  /** de notitie waarvan de tekst openstaat */
  noteOpen: string | null;
  noteColor: string;
  /** de lijn van de meetlat */
  measure: { docId: string; a: [number, number]; b: [number, number] } | null;
  swatches: import('../../core/swatches').Swatch[];
  /** afstand tussen de rasterlijnen in documentpixels */
  gridSize: number;
  /** uitlijnen op de gekozen lagen of op het document */
  alignToDoc: boolean;
  /** zoeken en filteren in het lagenpaneel */
  layerFilter: { text: string; kind: string };
  /** bron van het historiepenseel (null = de eerste stap) */
  historySource: { docId: string; time: number; label: string } | null;
  /** clippingwaarschuwing op het canvas */
  clipWarn: boolean;
  /** drukproef op het canvas (soft proof) */
  proof: ProofSettings;
  /** kanaal bekijken: 0 = alles, 1 rood, 2 groen, 3 blauw */
  viewChannel: number;
  /** telt op als de drukprooftabel klaar is (opnieuw tekenen) */
  proofRev: number;
  showGuides: boolean;
  lockGuides: boolean;
  prefs: Prefs;
  keymap: Keymap;
  toasts: Toast[];
  task: Task | null;
  /** foto die al getoond wordt terwijl ze nog op volle grootte geladen wordt */
  opening: { url: string; w: number; h: number } | null;
  dialog: DialogId;
  /** bestand met bladzijden dat op een keuze wacht */
  pagesJob: import('./pages').PagesJob | null;
  /** eigen verzamelingen, zie library.ts */
  adjustPresets: AdjustPreset[];
  patterns: PatternRef[];
  /** eigen penselen */
  brushes: import('../../core/brushPresets').BrushPreset[];
  /** bewaarde gereedschapsinstellingen (Tool Presets) */
  toolPresets: import('./toolPresets').ToolPreset[];
  /** laatste instellingen van Vullen en Omlijnen */
  fillOpts: { with: 'fg' | 'bg' | 'color' | 'white' | 'black' | 'gray' | 'pattern'; color: string; pattern: PatternRef; scale: number; mode: BlendMode; opacity: number; keepAlpha: boolean };
  strokeOpts: { width: number; color: string | null; where: 'inside' | 'center' | 'outside'; mode: BlendMode; opacity: number; newLayer: boolean };
  /** gespiegeld schilderen; midden null = midden van het document */
  symmetry: { type: import('../../core/brushDabs').SymmetryType | null; n: number; center: { docId: string; x: number; y: number } | null };
  /** eigen bewaarde laagstijlen */
  styles: import('../doc/stylePresets').StylePreset[];
  /** kant-en-klare stijlen schalen mee met de grootte van de laag */
  styleFit: boolean;
  /** eigen contouren en verlopen */
  contours: import('./library').OwnContour[];
  gradients: import('./library').OwnGradient[];
  /** eigen ontwerpen; het document zelf staat als projectbestand in de bibliotheek */
  templates: import('./templates').OwnTemplate[];
  /** laatst gekozen kleurverloop (paneel Verlopen) */
  art: import('../../core/art').ArtFill;
  /** laatst gekozen designstijl (paneel Design), en of een foto in haar geheel gebruikt wordt */
  design: import('../../core/design').DesignParams;
  designWhole: boolean;
  /** toestand van gekoppelde bestanden, per document en pad; null = niet gevonden */
  links: Record<string, (import('../../shared/api').FileStat & { path: string }) | null>;
  /** wat apart geëxporteerd wordt: laagcomposities of tekengebieden */
  exportMany: 'comps' | 'boards' | 'layers';
  /** werkruimte: bewerken of bibliotheek */
  view: 'edit' | 'library';
  /** bestanden die het batchvenster meekrijgt (uit de bibliotheek) */
  batchFiles?: string[];
  /** tethered fotograferen: bewaakte map en teller */
  tether?: { dir: string; count: number; last: string | null; raw: { mode: 'default' | 'sidecar' | 'preset'; presetId?: string }; closePrev: boolean } | null;
  /** het filter in het venster Filter; met filterId: een bestaand slim filter aanpassen */
  /** venster Laagstijl: welke laag en welk effect eerst */
  styleDialog: { layerId?: string; focus?: import('../doc/layerStyles').FxKey | 'blend' | 'styles'; /** hoeveelste effect van die soort */ i?: number; /** klein venster: slepen op de foto */ mini?: boolean } | null;
  /** de laagstijl die nu bewerkt wordt, voor de handgrepen op de foto */
  styleLive: import('../doc/styleLive').StyleLive | null;
  /** actie die nu opgenomen wordt (naam en aantal stappen) */
  recording: { name: string; steps: number } | null;
  /** bij Opnemen: aanvullen van deze actie (anders een nieuwe) */
  recordAppendTo: string | null;
  /** venster Samenvoegen: geopend als HDR of als stapelen */
  mergeStart: 'hdr' | 'stack' | 'focus' | null;
  filterDialog: { id: string; layerId?: string; filterId?: string; values?: Record<string, number | boolean | string> } | null;
  /** wat het RAW-venster moet doen */
  rawJob: RawJob | null;
  confirm: ConfirmRequest | null;
  /** rechtsklikmenu: plaats op het scherm, regels, en eventueel schuifregelaars van een penseel bovenaan */
  menu: { x: number; y: number; items: import('../components/MenuBar').Item[]; brush?: BrushTool } | null;
  /** Tab: gereedschappen, opties en panelen weg */
  hidePanels: boolean;
  /** F: alleen de foto, over het hele scherm */
  fullscreen: boolean;
  /** de lopende stippellijn van de selectie tonen */
  showEdges: boolean;
  /** Verplaatsen: klikken kiest de laag onder de muis (anders alleen met Ctrl) */
  autoSelect: boolean;
  /** selectiekader: vrij, vaste verhouding of vaste grootte */
  marquee: { mode: 'free' | 'ratio' | 'size'; w: number; h: number };
  cursorDoc: [number, number] | null;
  recoverable: RecoverableSession[];
}

export const useUi = create<UiState>(() => ({
  ...loadChoices(),
  compare: null,
  compareLink: true,
  gpu: null,
  gpuError: null,
  docs: [],
  activeId: null,
  rev: 0,
  tool: 'brush',
  brush: { size: 60, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.1 },
  eraser: { size: 80, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.1 },
  stamp: { size: 60, hardness: 0.7, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  toneBrush: { size: 150, hardness: 0, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  pencil: { size: 1, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0, aliased: true },
  replaceBrush: { size: 60, hardness: 0.7, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  bgEraser: { size: 80, hardness: 0.7, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  sponge: { mode: 'desaturate', strength: 0.5 },
  histBrush: { size: 120, hardness: 0.4, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  fxBrush: { size: 80, hardness: 0.4, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  fxStrength: 0.5,
  replace: { tolerance: 40, mode: 0 },
  bgErase: { tolerance: 40, protectFg: false },
  magicEraser: { tolerance: 32, contiguous: true, antiAlias: true, allLayers: false },
  patch: { mode: 'source' },
  caMove: { mode: 'move', adapt: true },
  redEye: { pupil: 50, darken: 50 },
  textStyle: { font: 'Arial', size: 120, bold: false, italic: false, color: '#ffffff', align: 'left', leading: 1.2, tracking: 0 },
  textEdit: null,
  filterMarks: null,
  shapeStyle: { fill: '#ffffff', stroke: null, strokeWidth: 6, radius: 0, sides: 5, star: false, starDepth: 0.5, custom: 'heart', arrow: false, fillFromFg: true },
  mixBrush: { size: 80, hardness: 0.5, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.1 },
  removeBrush: { size: 60, hardness: 0.9, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 },
  mixer: { wet: 0.5, load: 0.5, mix: 0.5, sample: 'layer' },
  smudgeOpts: { finger: false, sample: 'layer' },
  healSample: 'layer',
  patternStamp: { pattern: builtinPattern('canvas'), scale: 1, aligned: true },
  clone: { aligned: true, sample: 'layer', skipAdjust: false, perspective: false, overlay: true },
  cloneSlots: [EMPTY_SLOT, EMPTY_SLOT, EMPTY_SLOT, EMPTY_SLOT, EMPTY_SLOT],
  cloneSlot: 0,
  clonePlane: null,
  tone: { range: 1, exposure: 0.3 },
  select: { mode: 'replace', antiAlias: true },
  wand: { tolerance: 32, contiguous: true, antiAlias: true, allLayers: false },
  magnetic: { width: 10, contrast: 10, frequency: 57 },
  quickSel: { size: 30 },
  xform: null,
  gradient: { type: 'linear', colors: 'fgbg', reverse: false, opacity: 1, dither: true, blend: 'normal' },
  bucket: { tolerance: 32, contiguous: true, antiAlias: true, allLayers: false, opacity: 1, fill: 'fg', pattern: builtinPattern('canvas'), blend: 'normal' },
  modifyKind: 'feather',
  pickHandler: null,
  split: null,
  cropKeep: false,
  sampleSize: 1,
  toolInGroup: {},
  fg: '#000000',
  bg: '#ffffff',
  showRulers: true,
  snap: true,
  showGrid: false,
  showNotes: true,
  noteOpen: null,
  noteColor: '#ffd54a',
  measure: null,
  swatches: [],
  gridSize: 100,
  alignToDoc: false,
  layerFilter: { text: '', kind: '' },
  historySource: null,
  clipWarn: false,
  pagesJob: null,
  proof: { on: false, gamut: false, profile: null, name: 'Gestreken papier (FOGRA39)', intent: 'relative', bpc: true },
  viewChannel: 0,
  proofRev: 0,
  showGuides: true,
  lockGuides: false,
  prefs: DEFAULT_PREFS,
  keymap: effectiveKeymap({}),
  toasts: [],
  task: null,
  opening: null,
  dialog: null,
  adjustPresets: [],
  patterns: [],
  brushes: [],
  toolPresets: [],
  fillOpts: { with: 'fg', color: '#ffffff', pattern: builtinPattern('canvas'), scale: 1, mode: 'normal', opacity: 1, keepAlpha: false },
  strokeOpts: { width: 3, color: null, where: 'inside', mode: 'normal', opacity: 1, newLayer: false },
  symmetry: { type: null, n: 6, center: null },
  styles: [],
  styleFit: true,
  contours: [],
  gradients: [],
  templates: [],
  art: defaultArt(),
  design: newDesign('paper', 'sticker'),
  designWhole: false,
  links: {},
  exportMany: 'boards',
  filterDialog: null,
  styleDialog: null,
  styleLive: null,
  recording: null,
  recordAppendTo: null,
  mergeStart: null,
  rawJob: null,
  view: 'edit',
  confirm: null,
  menu: null,
  hidePanels: false,
  fullscreen: false,
  showEdges: true,
  autoSelect: false,
  marquee: { mode: 'free', w: 3, h: 2 },
  cursorDoc: null,
  recoverable: [],
}));

export const ui = () => useUi.getState();

/** Brug naar de panelen rechts (wordt ingevuld zodra de panelen klaar zijn). */
export const panels = {
  show: (_id: string) => {},
  /** open of dicht (menu Venster) */
  toggle: (_id: string) => {},
  isOpen: (_id: string): boolean => false,
  workspace: (_id: string) => {},
  snapshot: (): { layout: unknown; width: number } | null => null,
};
export const setUi = (p: Partial<UiState>) => useUi.setState(p);

/** Keuze van de interface die op deze computer bewaard blijft. */
export function choose(p: Partial<UiChoices>) {
  setUi(p);
  const { rulerUnit, textUnit, hiddenTools, toolOrder } = ui();
  saveChoices({ rulerUnit, textUnit, hiddenTools, toolOrder });
}

export function activeDoc(): DocSession | null {
  const s = ui();
  return s.docs.find((d) => d.id === s.activeId) ?? null;
}

export function useActiveDoc(): DocSession | null {
  useUi((s) => s.rev);
  const id = useUi((s) => s.activeId);
  const docs = useUi((s) => s.docs);
  return docs.find((d) => d.id === id) ?? null;
}

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 5000, action?: Toast['action']) {
  const t: Toast = { id: ++toastId, kind, text, action };
  setUi({ toasts: [...ui().toasts, t] });
  setTimeout(() => setUi({ toasts: ui().toasts.filter((x) => x.id !== t.id) }), kind === 'error' ? Math.max(ms, 9000) : ms);
}

export function confirmDialog(req: Omit<ConfirmRequest, 'resolve'>): Promise<string> {
  return new Promise((resolve) => setUi({ confirm: { ...req, resolve } }));
}

/** Voert een langere taak uit met voortgang (na 1 seconde zichtbaar) en annuleerknop. */
export async function runTask<T>(label: string, fn: (progress: (f: number) => void, signal: AbortSignal) => Promise<T>, cancellable = true): Promise<T | null> {
  const ctl = new AbortController();
  let shown = false;
  let last: number | null = null;
  const timer = setTimeout(() => {
    shown = true;
    setUi({ task: { label, progress: last, cancel: cancellable ? () => ctl.abort() : null } });
  }, 1000);
  try {
    return await fn((f) => {
      last = f;
      if (shown) setUi({ task: { label, progress: f, cancel: cancellable ? () => ctl.abort() : null } });
    }, ctl.signal);
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      toast(`${label}: geannuleerd.`);
      return null;
    }
    toast(`${label} is niet gelukt: ${e?.message ?? e}`, 'error');
    return null;
  } finally {
    clearTimeout(timer);
    setUi({ task: null });
  }
}
