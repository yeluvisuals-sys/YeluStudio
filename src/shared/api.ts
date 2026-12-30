// Gedeelde types tussen het hoofdproces en de interface (alleen types en constanten).
import type { FileInfo } from '../core/fileInfo';

export type SpaceId = 'srgb' | 'adobergb' | 'displayp3' | 'prophoto';

export interface DecodeInfo {
  width: number;
  height: number;
  format: string;
  sourceBitDepth: number;
  sourceFloat: boolean;
  hasAlpha: boolean;
  embeddedProfile: string | null;
  matchedSpace: SpaceId | null;
  space: SpaceId;
  converted: boolean;
}

export interface FileStat {
  mtime: number;
  size: number;
}

export interface OpenedImage {
  path: string;
  name: string;
  info: DecodeInfo;
  /** RGBA half float, little-endian, rij na rij */
  pixels: ArrayBuffer;
}

export interface EncodeOptions {
  path: string;
  format: 'jpeg' | 'png' | 'tiff' | 'webp' | 'avif' | 'gif' | 'pdf';
  width: number;
  height: number;
  bitDepth: 8 | 16 | 32;
  quality: number;
  sourceSpace: SpaceId;
  targetSpace: SpaceId;
  embedIcc: boolean;
  lossless?: boolean;
  /** bronbestand waarvan de EXIF meegaat */
  exifFrom?: string;
  keepGps?: boolean;
  /** resolutie voor afdrukken (pixels per inch) in het bestand zetten */
  ppi?: number;
  /** kleurmodus van het bestand; ontbreekt = RGB */
  colorMode?: 'rgb' | 'gray' | 'cmyk' | 'lab';
  /** CMYK: pad van het ICC-profiel (leeg = ingebouwd) */
  cmykProfile?: string;
  perceptual?: boolean;
  bpc?: boolean;
  /** PDF: snijtekens, en hoeveel millimeter van het beeld afloop is */
  cropMarks?: boolean;
  bleedMm?: number;
  /** PDF of TIFF met meer bladzijden: `first` begint opnieuw, `more` = er komt er nog een */
  paged?: boolean;
  first?: boolean;
  more?: boolean;
  /** bestand hoogstens zo groot (kB): de kwaliteit zakt tot het past */
  maxKb?: number;
  /** maker, copyright, omschrijving in het bestand */
  info?: FileInfo;
}

/** Afdrukken: maten in millimeter; x/y = linkerbovenhoek van de foto op het blad. */
export interface PrintLayout {
  pageW: number;
  pageH: number;
  x: number;
  y: number;
  imgW: number;
  imgH: number;
}

export interface EncodeResult {
  path: string;
  bytes: number;
  bitDepth: number;
  warnings: string[];
  /** met welke kwaliteit het binnen de gevraagde bestandsgrootte paste */
  quality?: number;
  /** CMYK: hoogste en gemiddelde inktdekking in procent */
  inkMax?: number | null;
  inkMean?: number | null;
}

export interface RecoverableSession {
  sessionId: string;
  title: string;
  savedAt: number;
  width: number;
  height: number;
}

export interface ProjectOpenResult {
  sessionId: string;
  state: unknown;
}

/** Grootte bij exporteren. */
export interface ExportSize {
  /** original = volle grootte; long/short/width/height = die zijde op `px`; box = passend binnen w × h; fill = precies w × h, bijsnijden vanuit het midden */
  mode: 'original' | 'long' | 'short' | 'width' | 'height' | 'box' | 'fill';
  px?: number;
  w?: number;
  h?: number;
  /** ook vergroten als de foto kleiner is (standaard niet) */
  upscale?: boolean;
}

export type WatermarkPos = 'tl' | 'tc' | 'tr' | 'cl' | 'c' | 'cr' | 'bl' | 'bc' | 'br';

export interface Watermark {
  kind: 'text' | 'image';
  text: string;
  font: string;
  bold: boolean;
  color: string;
  /** pad naar een PNG (met transparantie) voor kind = image */
  imagePath: string;
  position: WatermarkPos;
  /** grootte in % van de korte zijde: teksthoogte of breedte van het logo */
  size: number;
  /** 0–100 */
  opacity: number;
  /** marge in % van de korte zijde */
  margin: number;
}

export interface ExportPreset {
  id: string;
  name: string;
  builtin?: boolean;
  format: EncodeOptions['format'];
  quality: number;
  bitDepth: 8 | 16 | 32;
  targetSpace: SpaceId;
  /** ontbreekt = zoals het document */
  colorMode?: 'rgb' | 'gray' | 'cmyk' | 'lab';
  cmykProfile?: string;
  perceptual?: boolean;
  cropMarks?: boolean;
  bleedMm?: number;
  embedIcc: boolean;
  /** EXIF (camera, lens, belichting, datum) meenemen; standaard aan */
  keepExif?: boolean;
  /** GPS-locatie meenemen; standaard uit */
  keepGps?: boolean;
  size: ExportSize;
  /** 0 = uit, 1 laag, 2 standaard, 3 hoog */
  sharpen: 0 | 1 | 2 | 3;
  medium: 'screen' | 'print';
  watermark: Watermark | null;
  /** bestand hoogstens zo groot (kB) */
  maxKb?: number;
  /** achter de bestandsnaam, bv. "_web" */
  suffix: string;
}

/** Eén stap van een opgenomen actie. */
/** Voorwaarde: een stap alleen uitvoeren bij staande/liggende foto's of (geen) RAW. */
export type StepWhen = 'portrait' | 'landscape' | 'raw' | 'notRaw';
export type ActionStep = (
  | { type: 'run'; id: string; nl: string }
  /** selectievorm in delen van de breedte/hoogte (0..1), zodat ze op elk formaat past */
  | { type: 'shape'; nl: string; polys: [number, number][][]; mode: string; antiAlias: boolean }
  /** afspelen pauzeren: de gebruiker doet zelf iets en klikt dan Doorgaan */
  | { type: 'pause'; nl: string; message: string }
  | { type: 'filter'; spec: string; values: Record<string, unknown>; nl: string }
  | { type: 'adjust'; nl: string; name: string; adjust: unknown; opacity: number; blend: string }
  | { type: 'geometry'; nl: string; geometry: GeometrySettings }
  | { type: 'raw'; nl: string; settings: RawSettings }
  /** bijsnijden: kader in delen van breedte/hoogte; `auto` = zelf rechtzetten en het voorstel nemen */
  /** beeldgrootte: percentages, een vaste lange zijde, of vaste maten */
  | { type: 'resize'; nl: string; percent?: [number, number]; long?: number; size?: [number, number]; interp: string; ppi: number }
  /** canvasgrootte: rand in pixels (links, boven, rechts, onder) of vaste maten met een ankerpunt (0..1) */
  | { type: 'canvas'; nl: string; pad?: [number, number, number, number]; size?: [number, number]; anchor: [number, number]; color: string | null }
  | { type: 'crop'; nl: string; angle: number; x: number; y: number; w: number; h: number; ratio: number | null; auto?: 'level' | 'suggest'; free?: boolean; fill?: string | null; keep?: boolean; size?: [number, number] }
  /** penseelstreek; punten in delen van breedte/hoogte, `diag` = diagonaal van het document bij het opnemen */
  | { type: 'stroke'; nl: string; settings: Record<string, any>; mode: 'paint' | 'erase'; color: string; extra: Record<string, any>; lines: [number, number][][]; diag: number }
  | { type: 'wand'; nl: string; x: number; y: number; mode: string; settings: Record<string, any> }
  /** een laag kiezen: op naam, anders op plaats van onderen geteld */
  | { type: 'selectLayer'; nl: string; name: string; fromBottom: number; mask: boolean }
) & { when?: StepWhen };

export interface RecordedAction {
  id: string;
  name: string;
  steps: ActionStep[];
}

export const LIBRARIES = ['adjustPresets', 'patterns', 'styles', 'brushes', 'swatches', 'toolPresets', 'contours', 'gradients', 'fxDefaults', 'templates'] as const;
export type LibraryName = (typeof LIBRARIES)[number];

export interface Prefs {
  defaultSpace: SpaceId;
  exportPresets: ExportPreset[];
  actions: RecordedAction[];
  historyMemoryMB: number;
  /** de geheugengrens is afgestemd op het werkgeheugen van deze computer */
  memoryChecked?: boolean | 2;
  autosaveSeconds: number;
  keymap: Record<string, string[]>;
  recentFiles: string[];
  /** maker en copyright die in elke export komen */
  info?: FileInfo;
  /** snellere AI-motoren: zelf meten en kiezen (standaard; 'on' komt uit oude versies) of alleen de gewone processor */
  aiGpuMode?: 'auto' | 'on' | 'off';
}

/** Gemeten AI-model: de gekozen motor en de tijden per motor (ms). */
export interface AiMotor {
  model: string;
  engine: 'ort' | 'dml' | 'ov-cpu' | 'ov-gpu' | null;
  tried: Record<string, { ms?: number; open?: number; diff?: number; error?: string }> | null;
  version: string | null;
}

export const DEFAULT_PREFS: Prefs = {
  defaultSpace: 'adobergb',
  exportPresets: [],
  actions: [],
  historyMemoryMB: 2048,
  autosaveSeconds: 5,
  keymap: {},
  recentFiles: [],
};

/** Bestandsextensies van camera-RAW-bestanden die YeluStudio kan ontwikkelen. */
/** Gewone afbeeldingen die geopend kunnen worden (naast RAW en PSD). */
export const PICTURE_EXT = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'webp', 'avif', 'heic', 'heif', 'hif', 'gif', 'bmp', 'tga', 'jp2'];
/** Vectorbestanden en bladzijden: vragen eerst welke bladzijde en hoe groot. */
export const PAGE_EXT = ['pdf', 'svg'];
export const RAW_EXT = ['arw', 'srf', 'sr2', 'dng', 'nef', 'nrw', 'cr2', 'cr3', 'crw', 'raf', 'orf', 'rw2', 'rwl', 'pef', 'srw', 'erf', 'mef', 'mrw', '3fr', 'fff'];
export const isRawPath = (p: string) => RAW_EXT.includes((p.split('.').pop() ?? '').toLowerCase());

/** Instellingen van het RAW-ontwikkelvenster (zie engine/src/raw.rs). */
/** Lens en perspectief (zie engine/src/geom.rs). */
export interface GeometrySettings {
  lensProfile: boolean;
  distortion: number;
  vignette: number;
  vignetteMid: number;
  /** handmatige kleurranden (laterale CA), −100..100 */
  caRed?: number;
  caBlue?: number;
  upright: 'off' | 'auto' | 'vertical' | 'full' | 'guided';
  /** hulplijnen (x1, y1, x2, y2), genormaliseerd: midden = 0, hoek op afstand 1 */
  guides: [number, number, number, number][];
  vertical: number;
  horizontal: number;
  rotate: number;
  aspect: number;
  scale: number;
  autoCrop: boolean;
}

export const GEOMETRY_DEFAULTS: GeometrySettings = {
  lensProfile: true,
  distortion: 0,
  vignette: 0,
  vignetteMid: 50,
  upright: 'off',
  guides: [],
  vertical: 0,
  horizontal: 0,
  rotate: 0,
  aspect: 0,
  scale: 100,
  autoCrop: true,
};

/** Hoe de beeldmotor de geometrie toepaste: nodig om hulplijnen mee te tekenen. */
export interface GeometrySummary {
  /** 3x3, rij voor rij: lensgecorrigeerd punt -> resultaat (vóór zoom) */
  h: number[];
  zoom: number;
  center: [number, number];
  aspect: number;
  k: number;
  lens: boolean;
  report: { lines: number; applied: boolean; message: string };
}

export interface LocalStroke {
  pts: [number, number][];
  radius: number;
  feather: number;
  flow: number;
  erase: boolean;
}
export type LocalKind = 'linear' | 'radial' | 'brush' | 'subject' | 'sky';
/** Hoe de foto rechtgezet was toen een masker gemaakt werd; daardoor schuift het masker mee. */
export type LocalFrame = Pick<GeometrySummary, 'h' | 'zoom' | 'center' | 'aspect' | 'k' | 'lens'>;
/** Lokale aanpassing in het RAW-venster; coördinaten genormaliseerd 0..1. */
export interface LocalAdjust {
  id: string;
  name: string;
  kind: LocalKind;
  enabled: boolean;
  invert: boolean;
  geom: [number, number, number, number];
  feather: number;
  strokes: LocalStroke[];
  mask: string;
  maskW: number;
  maskH: number;
  frame?: LocalFrame | null;
  /** maskers die erbij of eraf gaan */
  parts?: LocalAdjust[];
  mode?: 'add' | 'subtract' | 'intersect';
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temperature: number;
  tint: number;
  saturation: number;
  clarity: number;
}

export interface RawSettings {
  /** kelvin; 0 = zoals opgenomen */
  temperature: number;
  tint: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
  sharpenAmount: number;
  sharpenRadius: number;
  sharpenDetail: number;
  sharpenMasking: number;
  noiseLuminance: number;
  noiseColor: number;
  noiseLuminanceDetail: number;
  noiseColorDetail: number;
  /** ruis verwijderen in één schuifregelaar (0…100), meet zelf het ruisniveau */
  denoise: number;
  /** sterkte van de ruisvrije AI-versie, 0…100 (0 = uit) */
  aiDenoise: number;
  geometry: GeometrySettings;
  // tooncurve
  curveHighlights: number;
  curveLights: number;
  curveDarks: number;
  curveShadows: number;
  curveSplits: [number, number, number];
  /** punten 0…255; leeg = recht */
  pointCurve: [number, number][];
  pointCurveRed: [number, number][];
  pointCurveGreen: [number, number][];
  pointCurveBlue: [number, number][];
  // kleurmixer: rood, oranje, geel, groen, aqua, blauw, paars, magenta
  hslHue: number[];
  hslSat: number[];
  hslLum: number[];
  // kleurgradatie
  gradeShadows: GradeWheel;
  gradeMidtones: GradeWheel;
  gradeHighlights: GradeWheel;
  gradeGlobal: GradeWheel;
  gradeBlending: number;
  gradeBalance: number;
  pointColors: PointColor[];
  /** lokale aanpassingen: maskers met eigen schuifregelaars */
  local?: LocalAdjust[];
  // effecten
  vignetteAmount: number;
  vignetteMidpoint: number;
  vignetteRoundness: number;
  vignetteFeather: number;
  vignetteHighlights: number;
  grainAmount: number;
  grainSize: number;
  grainRoughness: number;
  glow: number;
  // kalibratie
  shadowTint: number;
  calibrationHue: [number, number, number];
  calibrationSat: [number, number, number];
}

export interface GradeWheel {
  hue: number;
  sat: number;
  lum: number;
}

/** Puntkleur: gekozen kleur in OkLCh (lum 0…1, chroma, hue in graden) en de verschuiving. */
export interface PointColor {
  lum: number;
  chroma: number;
  hue: number;
  hueShift: number;
  satShift: number;
  lumShift: number;
  variance: number;
  range: number;
  hueRange: number;
  satRange: number;
  lumRange: number;
}

export const POINT_COLOR_DEFAULTS: Omit<PointColor, 'lum' | 'chroma' | 'hue'> = { hueShift: 0, satShift: 0, lumShift: 0, variance: 0, range: 50, hueRange: 50, satRange: 50, lumRange: 50 };
const WHEEL0: GradeWheel = { hue: 0, sat: 0, lum: 0 };

export const RAW_DEFAULTS: RawSettings = {
  temperature: 0,
  tint: 0,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  texture: 0,
  clarity: 0,
  dehaze: 0,
  vibrance: 0,
  saturation: 0,
  sharpenAmount: 25,
  sharpenRadius: 1,
  sharpenDetail: 25,
  sharpenMasking: 0,
  noiseLuminance: 0,
  noiseColor: 25,
  noiseLuminanceDetail: 50,
  noiseColorDetail: 50,
  denoise: 0,
  aiDenoise: 0,
  geometry: GEOMETRY_DEFAULTS,
  curveHighlights: 0,
  curveLights: 0,
  curveDarks: 0,
  curveShadows: 0,
  curveSplits: [25, 50, 75],
  pointCurve: [],
  pointCurveRed: [],
  pointCurveGreen: [],
  pointCurveBlue: [],
  hslHue: [0, 0, 0, 0, 0, 0, 0, 0],
  hslSat: [0, 0, 0, 0, 0, 0, 0, 0],
  hslLum: [0, 0, 0, 0, 0, 0, 0, 0],
  gradeShadows: WHEEL0,
  gradeMidtones: WHEEL0,
  gradeHighlights: WHEEL0,
  gradeGlobal: WHEEL0,
  gradeBlending: 50,
  gradeBalance: 0,
  pointColors: [],
  vignetteAmount: 0,
  vignetteMidpoint: 50,
  vignetteRoundness: 0,
  vignetteFeather: 50,
  vignetteHighlights: 0,
  grainAmount: 0,
  grainSize: 25,
  grainRoughness: 50,
  glow: 0,
  shadowTint: 0,
  calibrationHue: [0, 0, 0],
  calibrationSat: [0, 0, 0],
};

export interface RawInfo {
  width: number;
  height: number;
  make: string;
  model: string;
  asShotTemperature: number;
  asShotTint: number;
  genericColor: boolean;
  reconstructed: number;
  /** het bestand heeft een lensprofiel (vervormingstabel) */
  lensProfile: boolean;
  focal35: number | null;
}

export interface RawRender {
  w: number;
  h: number;
  /** RGBA half float, zoals OpenedImage */
  pixels: ArrayBuffer;
  geometry?: GeometrySummary;
}

/** Bewerkingen die de beeldmotor op een gebied uitvoert (alleen deze zijn toegestaan). */
export const ENGINE_OPS = ['mask_blur', 'mask_grow', 'mask_shrink', 'mask_border', 'mask_smooth', 'mask_refine', 'wand', 'color_range', 'blur_rgba', 'heal', 'spot_heal', 'freq_sep', 'oklch', 'img_cache', 'img_has', 'magnetic_snap', 'magnetic_trace', 'quick_select', 'red_eye', 'ca_fill', 'filter', 'filter_halo', 'liquify_begin', 'liquify_stroke', 'liquify_global', 'liquify_undo', 'liquify_face', 'ai_faces', 'ai_face_mask', 'raw_prefetch', 'raw_ai', 'ai_tags', 'liquify_apply', 'liquify_end', 'transform', 'resize', 'export_prep', 'merge_begin', 'merge_add', 'merge_add_pixels', 'merge_align', 'merge_run', 'merge_frame', 'merge_mask', 'merge_end', 'pano_prepare', 'pano_render', 'ps_read', 'ps_write', 'psd_begin', 'psd_layer', 'psd_group_begin', 'psd_group_end', 'psd_finish', 'psd_cancel', 'psd_open', 'psd_layer_pixels', 'psd_layer_mask', 'psd_composite', 'psd_close', 'psd_smart_source', 'psd_smart_pixels', 'psd_pattern_add', 'psd_pattern', 'file_pages', 'cmyk_tables', 'ai_info', 'ai_unload', 'ai_sam_ready', 'ai_select', 'ai_subject', 'ai_sky', 'ai_inpaint', 'ai_upscale', 'gen_fast', 'gen_start', 'gen_step', 'gen_finish', 'gen_cancel', 'ai_denoise', 'ai_prob', 'ca_scale', 'tilt', 'proof_lut', 'proof_profiles', 'deglare', 'defringe', 'ai_text', 'ai_wires', 'ai_depth', 'depth_blur', 'merge_focus_index', 'merge_focus_mask'] as const;
export type EngineOp = (typeof ENGINE_OPS)[number];

/** Voorinstelling voor het RAW-venster; `settings` bevat alleen wat de preset aanpast. */
export interface RawPreset {
  id: string;
  name: string;
  group: string;
  settings: Partial<RawSettings> & Record<string, unknown>;
  /** wat niet overgenomen kon worden, in gewone woorden */
  skipped: string[];
  /** 'xmp' | 'lrtemplate' | 'eigen' */
  source: string;
  created: number;
}

export interface PresetImportResult {
  added: RawPreset[];
  errors: string[];
}

/** Een lokaal AI-model en of het al op deze computer staat. */
export interface AiModelInfo {
  id: string;
  title: string;
  en: string;
  purpose: string;
  licence: string;
  licenceUrl: string;
  source: string;
  bytes: number;
  installed: boolean;
  dir: string;
  /** meegeleverd met YeluStudio (niet apart te verwijderen) */
  bundled?: boolean;
}

export interface LibraryItem {
  rating: number;
  flag: 'pick' | 'reject' | null;
  label: 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null;
  keywords: string[];
  /** opmerking (bv. van de klant uit de klantgalerij) */
  note?: string;
}
export interface LibraryCollection {
  id: string;
  name: string;
  paths: string[];
}
export interface LibraryData {
  folders: string[];
  items: Record<string, LibraryItem>;
  collections: LibraryCollection[];
}
export interface LibraryInfo {
  w: number;
  h: number;
  width?: number;
  height?: number;
  date?: string | null;
  make?: string | null;
  model?: string | null;
  lens?: string | null;
  iso?: number | null;
  fNumber?: number | null;
  exposure?: number | null;
  focal?: number | null;
  rating?: number | null;
  keywords?: string[];
}
/** Meting voor de selectiehulp (culling), op de voorvertoning. */
export interface CullInfo {
  /** scherpte, ongeveer 0..100 (onder 8 duidelijk onscherp) */
  sharp: number;
  /** 64-bit verschil-hash in hex, voor bijna-dubbele foto's */
  hash: string;
  mean: number;
  /** aandeel uitgebrande / dichtgelopen pixels */
  hi: number;
  lo: number;
  date: string | null;
  /** gezichten, grootste eerst: breedte als deel van de foto, ogen dicht 0..1, glimlach 0..1 */
  faces?: { size: number; blink: number; smile: number }[] | null;
}
export interface LibraryThumb {
  jpeg: Uint8Array;
  info: LibraryInfo;
}

export interface YeluApi {
  platform: string;
  /** `link`: ook YeluStudio-projecten, en één bestand tegelijk */
  openImageDialog(link?: boolean): Promise<string[] | null>;
  openFolderDialog(title?: string): Promise<string | null>;
  /** afbeeldingen en RAW-bestanden in een map (niet in submappen), op naam gesorteerd */
  listImages(folder: string): Promise<string[]>;
  pathExists(p: string): Promise<boolean>;
  /** wanneer een bestand gewijzigd is en hoe groot het is; null = bestaat niet */
  fileStat(p: string): Promise<FileStat | null>;
  makeDir(p: string): Promise<void>;
  /** tekst wegschrijven; weigert een bestaand bestand tenzij overwrite */
  writeText(p: string, text: string, overwrite?: boolean): Promise<void>;
  /** een tekstbestand kiezen en inlezen */
  openTextFile(title: string, name: string, exts: string[]): Promise<{ path: string; text: string } | null>;
  decodeImage(path: string, target: SpaceId | 'auto', pick?: { page?: number; dpi?: number; scale?: number }): Promise<OpenedImage>;
  saveDialog(opts: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
  /** Zet een afbeelding (RGBA f16) op het klembord van het systeem, met een merkteken van onze eigen kopie. */
  clipboardWrite(opts: { id: string; width: number; height: number; space: SpaceId }, pixels: ArrayBuffer): Promise<void>;
  /** De afbeelding op het klembord; { own: true } als het nog onze eigen kopie `id` is; null zonder afbeelding. */
  clipboardRead(id: string, target: SpaceId | 'auto'): Promise<OpenedImage | { own: true } | null>;
  encodeImage(opts: EncodeOptions, pixels: ArrayBuffer): Promise<EncodeResult>;
  /** RAW-bestand inlezen (blijft in de beeldmotor klaarliggen voor snel ontwikkelen). */
  /** Kiest een .cube-bestand en geeft naam en tekst terug. */
  /** een lijst (csv/txt) voor een reeks, met de map waar ze staat */
  openListDialog(): Promise<{ dir: string; name: string; text: string } | null>;
  openCubeDialog(): Promise<{ name: string; text: string } | null>;
  /** kiest een ICC-profiel; geeft het pad terug */
  openIccDialog(): Promise<string | null>;
  /** een script (.js) kiezen en inlezen */
  openScript(): Promise<{ name: string; code: string } | null>;
  /** voert scriptcode uit (afgeschermd); `yelu`-aanroepen komen terug via window.__yeluScript */
  runScriptCode(code: string): Promise<{ ok: boolean; error?: string }>;
  /** drukt de pixels af via het afdrukvenster van het systeem */
  printImage(opts: Omit<EncodeOptions, 'path'>, pixels: ArrayBuffer, layout: PrintLayout): Promise<{ ok: boolean; error?: string }>;
  /** `direct` (batch): meteen volledig ontwikkelen, of net alleen de snelle kopie; niet in 'recente bestanden' */
  rawOpen(path: string, direct?: 'full' | 'small'): Promise<RawInfo>;
  /** de ingebouwde JPEG-voorvertoning van een RAW-bestand (rechtop gezet), of null */
  rawPreview(path: string): Promise<Uint8Array | null>;
  /** het bestand zelf, om een gewone foto al te tonen terwijl ze geladen wordt; null = niet geschikt */
  photoBytes(path: string): Promise<Uint8Array | null>;
  /** RAW ontwikkelen; maxLong geeft een kleinere voorvertoning. */
  rawRender(path: string, settings: RawSettings, space: SpaceId, maxLong: number | null, batch?: boolean): Promise<RawRender>;
  /** het originele bestand dat bij de sessie bewaard wordt (RAW opnieuw ontwikkelen) */
  sessionSourcePath(sessionId: string): Promise<string | null>;
  /** Lens en perspectief voor een gewone foto: eerst de pixels laden, dan zo vaak renderen als nodig. */
  geomLoad(w: number, h: number, sourcePath: string | null, pixels: ArrayBuffer): Promise<{ focal35: number | null }>;
  geomRender(geometry: GeometrySettings, maxLong: number | null): Promise<RawRender>;
  geomUnload(): Promise<void>;
  // voorinstellingen (RAW-venster)
  presetList(): Promise<RawPreset[]>;
  /** kiest .xmp/.lrtemplate/.zip-bestanden en importeert ze; null als geannuleerd */
  presetImportDialog(): Promise<PresetImportResult | null>;
  presetImportFiles(paths: string[]): Promise<PresetImportResult>;
  presetSave(name: string, group: string, settings: Partial<RawSettings>): Promise<RawPreset>;
  presetDelete(id: string): Promise<void>;
  presetRename(id: string, name: string, group: string): Promise<void>;
  /** Lightroom-instellingen uit de .xmp naast een RAW-bestand, of null */
  rawSidecar(rawPath: string): Promise<{ file: string; preset: Omit<RawPreset, 'id' | 'created'> } | null>;
  convertPixels(from: SpaceId, to: SpaceId, pixels: ArrayBuffer): Promise<ArrayBuffer>;
  /** Rekenwerk op pixels of maskers in de beeldmotor; gegevens in en uit als half float. */
  engineOp(op: EngineOp, params: Record<string, unknown>, payload: ArrayBuffer): Promise<ArrayBuffer>;
  aiModels(): Promise<AiModelInfo[]>;
  aiModelDownload(id: string): Promise<AiModelInfo>;
  aiModelCancel(id: string): Promise<void>;
  aiModelRemove(id: string): Promise<void>;
  /** lokaal taalmodel voor tekstopdrachten */
  /** Meet het volgende AI-model op een rustig moment; geeft terug hoeveel er nog volgen. */
  aiPrepare(): Promise<number>;
  aiOverview(): Promise<AiMotor[]>;
  llmState(): Promise<'ready' | 'download' | 'none'>;
  /** het taalmodel alvast starten en de vaste uitleg laten inlezen */
  llmWarm(messages: unknown[]): Promise<void>;
  llmAsk(messages: unknown[], schema: unknown): Promise<unknown>;
  llmCancel(): Promise<void>;
  onAiProgress(cb: (p: { id: string; done: number; total: number }) => void): void;
  /** Zoals engineCall, maar op een aparte motor voor voorbeelden op het scherm; previewCancel stopt die meteen. */
  previewOp(op: 'filter' | 'filter_halo', params: Record<string, unknown>, payload: ArrayBuffer): Promise<{ head: Record<string, any>; payload: ArrayBuffer }>;
  previewCancel(): Promise<void>;
  engineCall(op: EngineOp, params: Record<string, unknown>, payload: ArrayBuffer): Promise<{ head: Record<string, any>; payload: ArrayBuffer }>;
  // sessie-opslag (autosave, geschiedenis op schijf, projectbestanden)
  sessionCreate(sessionId: string, meta: { title: string; width: number; height: number }): Promise<void>;
  sessionWriteTiles(sessionId: string, tiles: { id: string; data: ArrayBuffer }[]): Promise<void>;
  sessionReadTile(sessionId: string, id: string): Promise<ArrayBuffer>;
  sessionHasTiles(sessionId: string, ids: string[]): Promise<boolean[]>;
  sessionWriteState(sessionId: string, state: unknown, meta: { title: string; width: number; height: number }): Promise<void>;
  /** kopie van een open document: zelfde tegels en bronbestand onder een nieuw id */
  sessionCopy(from: string, to: string, meta: { title: string; width: number; height: number }, tiles: string[]): Promise<void>;
  sessionAttachSource(sessionId: string, sourcePath: string): Promise<void>;
  sessionClose(sessionId: string): Promise<void>;
  sessionListRecoverable(): Promise<RecoverableSession[]>;
  sessionRecover(sessionId: string): Promise<{ state: unknown }>;
  sessionDiscard(sessionId: string): Promise<void>;
  projectSave(sessionId: string, path: string, state: unknown, tileIds: string[], preview: ArrayBuffer | null): Promise<void>;
  projectOpen(path: string, newSessionId: string): Promise<ProjectOpenResult>;
  openProjectDialog(): Promise<string | null>;
  isSourceFile(sessionId: string, path: string): Promise<boolean>;
  /** eigen verzamelingen (voorinstellingen van aanpassingen, patronen), elk als los bestand bij de instellingen */
  getLibrary(name: LibraryName): Promise<unknown[]>;
  setLibrary(name: LibraryName, items: unknown[]): Promise<void>;
  /** grijswaarden van eigen penseelpunten, ingepakt naast de verzamelingen */
  saveTip(id: string, px: ArrayBuffer): Promise<void>;
  loadTip(id: string): Promise<ArrayBuffer | null>;
  removeTips(ids: string[]): Promise<void>;
  /** waar een eigen ontwerp bewaard wordt (de map wordt gemaakt) */
  templateFile(id: string): Promise<string>;
  removeTemplate(id: string): Promise<void>;
  /** penselen kiezen (.abr van Photoshop of een eigen set) */
  openBrushFiles(): Promise<{ name: string; ext: string; data: ArrayBuffer }[]>;
  /** Kleine bestanden laten kiezen en inlezen (stijlen, contouren, verlopen, patronen, curven). */
  openDataFiles(title: string, kind: string, exts: string[]): Promise<{ name: string; ext: string; data: ArrayBuffer }[]>;
  /** Vraagt waar het bestand komt; null = geannuleerd. */
  saveDataFile(title: string, kind: string, name: string, ext: string, data: ArrayBuffer): Promise<string | null>;
  /** eigen set bewaren als bestand; geeft het pad of null bij annuleren */
  saveBrushFile(name: string, text: string): Promise<string | null>;
  getPrefs(): Promise<Prefs>;
  setPrefs(p: Partial<Prefs>): Promise<Prefs>;
  onCloseRequest(cb: () => void): void;
  /** bestanden waarmee het programma gestart is (eenmalig) */
  takeLaunchFiles(): Promise<string[]>;
  libLoad(): Promise<LibraryData>;
  libSave(d: LibraryData): Promise<void>;
  libScan(folder: string): Promise<{ path: string; size: number; mtime: number }[]>;
  libThumb(path: string, size?: number): Promise<LibraryThumb>;
  libCull(path: string): Promise<CullInfo>;
  /** tethered fotograferen: map bewaken op nieuwe opnamen */
  tetherStart(dir: string): Promise<void>;
  tetherStop(): Promise<void>;
  onTetherFile(cb: (path: string) => void): void;
  showInFolder(path: string): Promise<void>;
  onOpenFiles(cb: (files: string[]) => void): void;
  /** einde van de prestatietest (--bench) */
  benchDone(result: unknown): void;
  confirmClose(): void;
  setTitle(title: string): void;
  getPathForFile(file: File): string;
}
