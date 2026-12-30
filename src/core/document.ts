// Het documentmodel. Toestanden zijn onveranderlijk: elke bewerking maakt een nieuwe
// toestand die ongewijzigde delen deelt met de vorige. Pixeltegels hebben een uniek id en
// worden nooit overschreven, zodat de geschiedenis alleen verwijzingen hoeft te bewaren.
import type { SpaceId } from '../shared/api';
import type { SubPath, VectorPath } from './path';
import type { BlendIf } from './blendIf';
import type { CropStep } from './crop';
import type { BlendMode } from './blend';
import type { RawSettings } from '../shared/api';
import type { Adjustment, FillShape, PatternRef } from './adjust';
import type { GradientStop } from './gradient';

export const TILE = 512;

export type Rgba = [number, number, number, number];
/** Een tegel: een id (pixels op de videokaart / schijf) of een effen kleur zonder pixels. */
export type TileRef = string | { solid: Rgba };
export type MaskTileRef = string | { solid: number };

/** Pixels van voor een uitsnede: een beeld van W × H waarin het canvas op (x, y) begint. */
export interface Outside<T> {
  tiles: Record<string, T>;
  W: number;
  H: number;
  x: number;
  y: number;
  /** waar de laag toen stond; is ze later verschoven, dan schuift dit mee */
  at: [number, number];
  /** RAW-laag: de uitsneden die tot dit beeld leiden */
  crops?: CropStep[];
}

export interface Mask {
  tiles: Record<string, MaskTileRef>;
  /** weggesneden deel dat bewaard is */
  outside?: Outside<MaskTileRef>;
  /** waarde buiten bestaande tegels: 1 = wit (alles zichtbaar), 0 = zwart */
  fill: number;
  enabled: boolean;
  /** hoe sterk het masker werkt, 0..1; ontbreekt = 1 */
  density?: number;
  /** zachte rand in pixels, altijd terug te draaien; ontbreekt = 0 */
  feather?: number;
}

/** Vectormasker: de laag is te zien binnen de (gesloten) paden; altijd scherp en aan te passen. */
export interface VectorMask {
  subpaths: SubPath[];
  enabled: boolean;
  /** buiten de paden tonen in plaats van erbinnen */
  invert?: boolean;
  density?: number;
  feather?: number;
}

interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  opacity: number; // 0..1
  blend: BlendMode | 'passThrough';
  clipped: boolean;
  mask: Mask | null;
  vectorMask?: VectorMask;
  /** vuldekking 0..1: alleen de pixels zelf, niet de laagstijl; ontbreekt = 1 */
  fillOpacity?: number;
  /** laagstijl (slagschaduw, gloed, lijn, ...); op pixel- en vullagen en op groepen */
  style?: LayerStyle;
  /** effecten binnen de laag mengen eerst met de laag zelf en dan pas samen met wat eronder ligt */
  fxGroup?: boolean;
  /** alleen tonen binnen een bereik van helderheid of kleur */
  blendIf?: BlendIf;
  locks?: Locks;
  /** kleurlabel in het lagenpaneel */
  label?: string;
  /** lagen met hetzelfde koppelteken verplaatsen en transformeren samen */
  link?: string;
  /** het masker is losgekoppeld: het blijft staan als de laag verschuift */
  maskLoose?: boolean;
  /** hoeveel de laag verschoven is sinds ze gemaakt werd; daarmee vinden laagcomposities haar plaats terug */
  at?: [number, number];
}

/** Vergrendelingen van een laag; op een groep gelden ze ook voor alles erin. */
export interface Locks {
  /** transparante pixels blijven transparant */
  alpha?: boolean;
  /** de pixels kunnen niet gewijzigd worden */
  pixels?: boolean;
  /** de laag kan niet verplaatst of getransformeerd worden */
  position?: boolean;
  /** alles vast, ook dekking, stijl en verwijderen */
  all?: boolean;
}

/** Slim filter: een filter (instellingen in het formaat van de beeldmotor) dat altijd aan te passen blijft. */
export interface SmartFilter {
  id: string;
  /** naam in het lagenpaneel, bv. "Gaussiaans vervagen" */
  name: string;
  /** de filterinstellingen zoals de beeldmotor ze kent, bv. { filter: 'gaussianBlur', radius: 4 } */
  params: Record<string, unknown>;
  enabled: boolean;
  /** welk filter uit het menu en de stand van de schuifjes, om het later aan te passen */
  spec?: string;
  values?: Record<string, number | boolean | string>;
  /** waar het filter werkt (documentpixels); ontbreekt = overal */
  mask?: Mask;
  /** hoe sterk het filter meetelt, 0..1; ontbreekt = 1 */
  opacity?: number;
  blend?: BlendMode;
}

/**
 * Slim object: de oorspronkelijke pixels blijven bewaard. De tegels van de laag zijn het resultaat
 * van (transformatie, dan slimme filters) op die bron, en worden daaruit opnieuw berekend.
 */
export interface SmartObject {
  tiles: Record<string, TileRef>;
  /** exacte begrenzing van de bron (documentpixels) */
  bounds: { x: number; y: number; w: number; h: number };
  /** vierhoek (projectief) of 4×4 Bézier-raster, in documentcoördinaten; null = onveranderd */
  transform: { quad: [number, number][] } | { mesh: [number, number][] } | { pins: number[][] } | { planes: { p: [number, number][]; q: [number, number][] }[] } | null;
  filters: SmartFilter[];
  /** gekoppeld aan een bestand op de schijf (de tegels zijn een kopie van de laatste keer) */
  linked?: { path: string; mtime: number; size: number };
}

/** Opmaak van tekst. Kleur in sRGB (#rrggbb); maten in documentpixels. */
export interface TextStyle {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** uitvullen: 'justify' laat de laatste regel van een alinea links staan, 'justifyAll' niet (enkel in een tekstvak) */
  align: 'left' | 'center' | 'right' | 'justify' | 'justifyAll';
  /** regelafstand als factor van de lettergrootte */
  leading: number;
  /** extra ruimte tussen letters (px) */
  tracking: number;
  underline?: boolean;
  strike?: boolean;
  /** hoofdletters of kleine kapitalen */
  caps?: 'all' | 'small';
  /** superscript of subscript */
  pos?: 'super' | 'sub';
  /** hoger (+) of lager (-) dan de basislijn (px) */
  shift?: number;
  /** breedte van de letters in %, ontbreekt = 100 */
  hs?: number;
  /** OpenType-functies, bv. "liga=0 ss01 onum" */
  feat?: string;
  /** id van de tekenstijl waaraan dit stuk vasthangt */
  cs?: string;
  /** woorden afbreken in deze taal */
  hyphen?: TextLang;
  /** inspringen (px): eerste regel, links en rechts; enkel in een tekstvak */
  indent?: number;
  indentL?: number;
  indentR?: number;
  /** witruimte voor en na een alinea (px) */
  before?: number;
  after?: number;
}

export type TextLang = 'nl' | 'en' | 'fr' | 'de';

/** Wat per woord of letter kan verschillen. */
export type TextRunStyle = Pick<TextStyle, 'font' | 'size' | 'bold' | 'italic' | 'color' | 'tracking' | 'underline' | 'strike' | 'caps' | 'pos' | 'shift' | 'hs' | 'feat' | 'cs'>;
/** Wat voor de alinea's geldt. */
export type TextParaStyle = Pick<TextStyle, 'align' | 'leading' | 'hyphen' | 'indent' | 'indentL' | 'indentR' | 'before' | 'after'>;

/** Bewaarde opmaak van het document; teksten die eraan vasthangen, veranderen mee. */
export interface TextPreset {
  id: string;
  name: string;
  kind: 'char' | 'para';
  style: Partial<TextRunStyle & TextParaStyle>;
}
/** De volgende `n` tekens met alleen de afwijkingen van de basisopmaak. */
export interface TextRun {
  n: number;
  s?: Partial<TextRunStyle>;
}

/** Tekstlaag: de tekst blijft bewerkbaar; de pixels worden eruit getekend (als bron van een slim object). */
export interface TextInfo extends TextStyle {
  content: string;
  /** ankerpunt: horizontaal = begin van de eerste regel (bovenkant), verticaal = midden-boven van de eerste kolom */
  x: number;
  y: number;
  vertical: boolean;
  /** opmaak per stuk; ontbreekt als alles gelijk is */
  runs?: TextRun[];
  /** tekstvak: breedte waarbinnen de tekst vanzelf terugloopt (x = linkerkant) */
  box?: number;
  /** tekst op een pad: `start` = afstand langs het pad, `flip` = andere kant */
  path?: { sp: import('./path').SubPath; start: number; flip?: boolean };
  /** vaste vervorming van de letters; buiging en vervorming in % */
  warp?: { style: import('./warps').WarpStyle; bend: number; h: number; v: number };
  /** letterwerk: de letters vullen een vak of een andere vorm (het vak begint op x, y) */
  fit?: import('./lettering').Lettering;
  /** id van de alineastijl waaraan de tekst vasthangt */
  ps?: string;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon' | 'custom' | 'path';

/** Opmaak van een vorm (zonder de plaats). Kleuren in sRGB (#rrggbb). */
export interface ShapeStyle {
  fill: string | null;
  stroke: string | null;
  /** lijndikte van de omlijning, of de dikte van een lijn (px) */
  strokeWidth: number;
  /** afgeronde hoeken van een rechthoek (px) */
  radius: number;
  /** elke hoek apart: linksboven, rechtsboven, rechtsonder, linksonder; ontbreekt = overal `radius` */
  radii?: [number, number, number, number];
  /** streepjeslijn: streep en tussenruimte in lijndiktes */
  dash?: [number, number];
  /** uiteinden en hoeken van de lijn; ontbreekt = recht einde en ronde hoeken */
  cap?: 'round' | 'square';
  join?: 'miter' | 'bevel';
  /** plaats van de omlijning; ontbreekt = midden op de rand */
  strokePos?: 'inside' | 'outside';
  /** aantal hoeken of punten van een veelhoek/ster */
  sides: number;
  star: boolean;
  /** hoe diep de ster ingesneden is, 0..1 */
  starDepth: number;
  /** naam van de eigen vorm */
  custom: string;
  /** pijlpunt aan het eind van een lijn */
  arrow: boolean;
}

/** Vormlaag: de vorm blijft aan te passen; de pixels worden eruit getekend (als bron van een slim object). */
export interface ShapeInfo extends ShapeStyle {
  kind: ShapeKind;
  /** begin- en eindpunt van het slepen (hoeken van het kader, of de uiteinden van een lijn) */
  a: [number, number];
  b: [number, number];
  /** eigen pad (kind 'path'), in 0..1 van het kader */
  subs?: import('./path').SubPath[];
  rule?: 'nonzero';
}

/** Laagstijl: effecten die uit de vorm (alfa) van de laag berekend worden en altijd aan te passen blijven. */
type Contour = import('./contour').Contour;
/** `aa`: gladde randen bij steile contouren; `noise`: ruis 0..1; `global`: zelfde lichthoek voor alle lagen */
export interface FxShadow { enabled: boolean; color: string; opacity: number; blend: BlendMode; angle: number; distance: number; spread: number; size: number; contour?: Contour; aa?: boolean; noise?: number; global?: boolean;
  /** de laag spaart de schaduw uit als ze doorschijnt; ontbreekt = ja */
  knock?: boolean }
export interface FxGlow { enabled: boolean; color: string; opacity: number; blend: BlendMode; spread: number; size: number; contour?: Contour; aa?: boolean; noise?: number;
  /** verloop in plaats van één kleur (links = tegen de rand) */
  stops?: GradientStop[]; smooth?: number;
  technique?: 'softer' | 'precise';
  /** alleen gloed binnen: vanaf de rand of vanuit het midden */
  source?: 'edge' | 'center';
  /** welk deel van het verloop de contour beslaat, 0..1; ontbreekt = 1 */
  range?: number;
  /** korrel in het verloop, 0..1 */
  jitter?: number }
export interface FxStroke { enabled: boolean; color: string; opacity: number; blend: BlendMode; size: number; position: 'outside' | 'inside' | 'center';
  fill?: 'color' | 'gradient' | 'pattern';
  gradient?: FxStrokeGradient;
  pattern?: FxStrokePattern }
/** `burst` = het verloop volgt de rand van de vorm */
export interface FxStrokeGradient { stops: GradientStop[]; smooth?: number; shape: FillShape | 'burst'; angle: number; scale: number; reverse: boolean; align?: boolean; x?: number; y?: number; dither?: boolean }
export interface FxStrokePattern { pattern: PatternRef; scale: number; angle: number; link?: boolean; x?: number; y?: number }
export interface FxOverlay { enabled: boolean; color: string; opacity: number; blend: BlendMode }
export interface FxGradient { enabled: boolean; from: string; to: string; opacity: number; blend: BlendMode; angle: number; reverse: boolean; /** kleurpunten; ontbreekt = van `from` naar `to` */ stops?: GradientStop[]; smooth?: number; shape?: FillShape; /** % van de laag; ontbreekt = 100 */ scale?: number;
  /** verschuiving, als deel van de breedte en hoogte */
  x?: number; y?: number;
  /** meten op de laag (ja, ook als het ontbreekt) of op het hele document */
  align?: boolean; dither?: boolean }
export interface FxSatin { enabled: boolean; color: string; opacity: number; blend: BlendMode; angle: number; distance: number; size: number; invert: boolean; contour?: Contour; aa?: boolean }
export interface FxPattern { enabled: boolean; pattern: PatternRef; opacity: number; blend: BlendMode; scale: number; angle: number;
  /** vast aan de laag (ja) of aan het document (nee) */
  link?: boolean; /** verschuiving in pixels */ x?: number; y?: number }
export interface FxBevel { enabled: boolean; size: number; depth: number; angle: number; altitude: number; soften: number; highlight: number; shadow: number; down: boolean;
  /** zelfde lichthoek voor alle lagen */
  global?: boolean;
  /** waar de rand komt; ontbreekt = binnen */
  kind?: 'inner' | 'outer' | 'emboss' | 'pillow' | 'stroke';
  /** zacht afgerond, strak gebeiteld of gebeiteld met zachte rand; ontbreekt = zacht */
  technique?: 'smooth' | 'chisel' | 'chiselSoft';
  hiColor?: string;
  loColor?: string;
  hiBlend?: BlendMode;
  loBlend?: BlendMode;
  /** glanscontour: hoe het licht over de helling loopt */
  gloss?: Contour;
  glossAa?: boolean;
  /** onderdeel Contour: het profiel van de helling */
  contour?: Contour;
  contourOn?: boolean;
  contourAa?: boolean;
  /** 0..1, ontbreekt = 0,5: hoe ver het profiel over de helling uitgerekt wordt (0,5 = precies de hele helling) */
  range?: number;
  /** onderdeel Structuur: een patroon als reliëf in het oppervlak */
  texture?: { on: boolean; pattern: PatternRef; scale: number; /** % van -1000 tot 1000 */ depth: number; invert?: boolean; link?: boolean; x?: number; y?: number };
}
export interface LayerStyle {
  dropShadow?: FxShadow;
  innerShadow?: FxShadow;
  outerGlow?: FxGlow;
  innerGlow?: FxGlow;
  bevel?: FxBevel;
  colorOverlay?: FxOverlay;
  gradientOverlay?: FxGradient;
  patternOverlay?: FxPattern;
  satin?: FxSatin;
  stroke?: FxStroke;
  /** alle effecten tijdelijk verborgen (het oog bij Effecten) */
  off?: boolean;
  /** extra effecten van dezelfde soort, elk met eigen instellingen */
  more?: { [K in MultiFx]?: NonNullable<LayerStyle[K]>[] };
}
/** effecten die meer dan één keer op een laag kunnen */
export type MultiFx = 'dropShadow' | 'innerShadow' | 'colorOverlay' | 'gradientOverlay' | 'stroke';

/** Invulvak van een kant-en-klaar ontwerp: deze laag hoort bij een foto of tekst die je in het paneel Ontwerpen wijzigt. */
export type LayerSlot =
  | { kind: 'text'; id: string; label: string; /** letters worden kleiner boven deze breedte (in delen van de gewone grootte) */ max?: number; size?: number }
  | { kind: 'photo'; id: string; label: string; /** maat en vorm van het kader, in pixels van het ontwerp; waar het staat, zegt de transformatie van het slimme object */ frame: { w: number; h: number; r?: number | number[]; subs?: import('./path').SubPath[] }; view: import('./templates').PhotoView; cut?: boolean; flip?: boolean; tone?: import('./templates').PhotoTone;
      /** de hele foto, zodat je ze in haar kader kunt verschuiven en in een ander kader kunt zetten; ontbreekt = nog geen foto */
      src?: { tiles: Record<string, TileRef>; w: number; h: number } };

export interface PixelLayer extends LayerBase {
  kind: 'pixel';
  slot?: LayerSlot;
  tiles: Record<string, TileRef>;
  /** weggesneden deel dat bewaard is */
  outside?: Outside<TileRef>;
  /** slim object: de bron en wat erop toegepast wordt (ontbreekt bij een gewone laag) */
  smart?: SmartObject;
  /** tekstlaag (altijd ook een slim object: de getekende tekst is de bron) */
  text?: TextInfo;
  /** vormlaag (altijd ook een slim object) */
  shape?: ShapeInfo;
  /** laag met glinsteringen, die opnieuw geplaatst kan worden */
  sparkles?: boolean;
  /** RAW-laag: ontwikkeld uit het originele RAW-bestand van de sessie, altijd opnieuw te ontwikkelen */
  raw?: { settings: RawSettings; /** bijsnijdingen van het document sindsdien, opnieuw toegepast bij ontwikkelen */ crops?: CropStep[] };
}

export interface GroupLayer extends LayerBase {
  kind: 'group';
  children: Layer[]; // bovenste eerst
  expanded: boolean;
  /** tekengebied: de inhoud valt binnen dit kader, op een eigen achtergrond */
  artboard?: Artboard;
  /** varianten van generatief vullen: er is er telkens één zichtbaar */
  variants?: boolean;
  /** stijl met lagen (chroom): welke, en rond welke laag ze gebouwd is */
  look?: { id: string; layer: string };
}

export interface Artboard {
  x: number;
  y: number;
  w: number;
  h: number;
  /** sRGB #rrggbb, of null = doorzichtig */
  color: string | null;
}

/** Aanpassingslaag: past de kleuren van alles eronder aan, zonder eigen pixels. */
export interface AdjustLayer extends LayerBase {
  kind: 'adjust';
  adjust: Adjustment;
}

export type Layer = PixelLayer | GroupLayer | AdjustLayer;

export interface Guides {
  h: number[]; // y-posities in documentpixels
  v: number[]; // x-posities
}

export interface DocState {
  version: 1;
  title: string;
  width: number;
  height: number;
  /** resolutie voor afdrukken (pixels per inch); ontbreekt = 300 */
  ppi?: number;
  /** titel, maker, copyright ... die in het uitvoerbestand komen */
  info?: import('./fileInfo').FileInfo;
  space: SpaceId;
  /** kleurmodus voor weergave en export; ontbreekt = RGB. De pixels blijven RGB in de werkruimte. */
  mode?: import('./inks').ColorMode;
  /** CMYK-profiel van dit document (pad); ontbreekt = ingebouwd (FOGRA39) */
  inkProfile?: string;
  layers: Layer[]; // bovenste eerst, zoals in het lagenpaneel
  activeLayerId: string | null;
  /** extra geselecteerde lagen naast de actieve (Ctrl/Shift-klik in het lagenpaneel) */
  selectedIds?: string[];
  /** schilderen gaat naar het masker in plaats van de pixels */
  editMask: boolean;
  guides: Guides;
  /** de actieve selectie (null of ontbrekend = niets geselecteerd, dus alles bewerkbaar) */
  selection?: Selection | null;
  /** snelmasker: de selectie wordt als rood masker geschilderd (1 = geselecteerd); ontbreekt = uit */
  quickMask?: (Selection & { /** het masker hoort bij een slim filter en gaat daar naartoe terug */ filter?: { layerId: string; filterId: string } }) | null;
  /** de laatst opgeheven selectie, voor "Opnieuw selecteren" */
  lastSelection?: Selection | null;
  /** vectorpaden (pentool); ontbreekt in oudere projecten */
  paths?: VectorPath[];
  /** het pad dat in beeld staat en bewerkt wordt */
  activePathId?: string | null;
  /** lichthoek voor effecten met 'zelfde licht voor alle lagen'; ontbreekt = 120 */
  lightAngle?: number;
  /** hoogte van het gedeelde licht (0..90); ontbreekt = 30 */
  lightAltitude?: number;
  /** bewaarde selecties (alfakanalen) */
  channels?: AlphaChannel[];
  /** laagcomposities: bewaarde versies van zichtbaarheid, plaats en uiterlijk */
  comps?: import('./comps').LayerComp[];
  /** vaste kleurmeetpunten (hoogstens vier) */
  samplers?: { x: number; y: number }[];
  /** notities op de foto; komen niet in een export */
  notes?: DocNote[];
  /** gemaakt van dit kant-en-klare ontwerp */
  template?: { id: string; format?: string; /** kleuren die gewijzigd zijn: van het ontwerp naar nu */ colors?: Record<string, string> };
  /** tekenstijlen en alineastijlen */
  textStyles?: TextPreset[];
}

export interface DocNote {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
}

export interface AlphaChannel {
  id: string;
  name: string;
  tiles: Record<string, MaskTileRef>;
}

export interface Selection {
  /** buiten de tegels is de waarde 0 */
  tiles: Record<string, MaskTileRef>;
}

let counter = 0;
const rand = () => Math.random().toString(36).slice(2, 10);
export function newId(prefix = 'l'): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rand()}`;
}

export const tileKey = (tx: number, ty: number) => `${tx},${ty}`;
export function parseKey(k: string): [number, number] {
  const [a, b] = k.split(',');
  return [Number(a), Number(b)];
}
export function tilesX(s: { width: number }) {
  return Math.ceil(s.width / TILE);
}
export function tilesY(s: { height: number }) {
  return Math.ceil(s.height / TILE);
}
export function allTileKeys(s: { width: number; height: number }): string[] {
  const out: string[] = [];
  for (let ty = 0; ty < tilesY(s); ty++) for (let tx = 0; tx < tilesX(s); tx++) out.push(tileKey(tx, ty));
  return out;
}

export function newPixelLayer(name: string, tiles: Record<string, TileRef> = {}): PixelLayer {
  return { kind: 'pixel', id: newId('l'), name, visible: true, opacity: 1, blend: 'normal', clipped: false, mask: null, tiles };
}

export function newAdjustLayer(name: string, adjust: Adjustment): AdjustLayer {
  // met een wit masker, zodat je meteen kunt schilderen waar de aanpassing moet werken
  return { kind: 'adjust', id: newId('a'), name, visible: true, opacity: 1, blend: 'normal', clipped: false, mask: { tiles: {}, fill: 1, enabled: true }, adjust };
}

export function newGroup(name: string, children: Layer[]): GroupLayer {
  return {
    kind: 'group',
    id: newId('g'),
    name,
    visible: true,
    opacity: 1,
    blend: 'passThrough',
    clipped: false,
    mask: null,
    children,
    expanded: true,
  };
}

export function solidTiles(s: { width: number; height: number }, color: Rgba): Record<string, TileRef> {
  const t: Record<string, TileRef> = {};
  for (const k of allTileKeys(s)) t[k] = { solid: [...color] as Rgba };
  return t;
}

export function newDocument(opts: { title: string; width: number; height: number; space: SpaceId; background: Rgba | null }): DocState {
  const bg = newPixelLayer('Achtergrond', opts.background ? solidTiles(opts, opts.background) : {});
  return {
    version: 1,
    title: opts.title,
    width: opts.width,
    height: opts.height,
    space: opts.space,
    layers: [bg],
    activeLayerId: bg.id,
    editMask: false,
    guides: { h: [], v: [] },
  };
}

// ---------- zoeken in de boom ----------

export interface Found {
  layer: Layer;
  parent: GroupLayer | null;
  siblings: Layer[];
  index: number;
}

export function find(layers: Layer[], id: string | null, parent: GroupLayer | null = null): Found | null {
  if (!id) return null;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    if (l.id === id) return { layer: l, parent, siblings: layers, index: i };
    if (l.kind === 'group') {
      const f = find(l.children, id, l);
      if (f) return f;
    }
  }
  return null;
}

export function walk(layers: Layer[], fn: (l: Layer, depth: number) => void, depth = 0) {
  for (const l of layers) {
    fn(l, depth);
    if (l.kind === 'group') walk(l.children, fn, depth + 1);
  }
}

export function flatList(layers: Layer[]): Layer[] {
  const out: Layer[] = [];
  walk(layers, (l) => out.push(l));
  return out;
}

/** Vervangt één laag in de boom (structureel delen van de rest). */
export function mapLayer(layers: Layer[], id: string, fn: (l: Layer) => Layer): Layer[] {
  let changed = false;
  const out = layers.map((l) => {
    if (l.id === id) {
      changed = true;
      return fn(l);
    }
    if (l.kind === 'group') {
      const ch = mapLayer(l.children, id, fn);
      if (ch !== l.children) {
        changed = true;
        return { ...l, children: ch };
      }
    }
    return l;
  });
  return changed ? out : layers;
}

export function updateLayer(s: DocState, id: string, patch: Partial<PixelLayer> | Partial<GroupLayer> | Partial<AdjustLayer>): DocState {
  return { ...s, layers: mapLayer(s.layers, id, (l) => ({ ...l, ...patch }) as Layer) };
}

export function removeLayer(layers: Layer[], id: string): Layer[] {
  const out: Layer[] = [];
  for (const l of layers) {
    if (l.id === id) continue;
    out.push(l.kind === 'group' ? { ...l, children: removeLayer(l.children, id) } : l);
  }
  return out;
}

/** Voegt `layer` in boven (index) in de lijst van `parentId` (null = bovenste niveau). */
export function insertLayer(layers: Layer[], parentId: string | null, index: number, layer: Layer): Layer[] {
  if (parentId === null) {
    const out = [...layers];
    out.splice(Math.max(0, Math.min(index, out.length)), 0, layer);
    return out;
  }
  return mapLayer(layers, parentId, (g) => {
    if (g.kind !== 'group') return g;
    const ch = [...g.children];
    ch.splice(Math.max(0, Math.min(index, ch.length)), 0, layer);
    return { ...g, children: ch };
  });
}

export function isAncestor(layers: Layer[], ancestorId: string, id: string): boolean {
  const a = find(layers, ancestorId);
  if (!a || a.layer.kind !== 'group') return false;
  return !!find(a.layer.children, id);
}

/** Verplaatst een laag naar een nieuwe plek; weigert een groep in zichzelf te zetten. */
export function moveLayer(s: DocState, id: string, parentId: string | null, index: number): DocState {
  const f = find(s.layers, id);
  if (!f) return s;
  if (parentId && (parentId === id || isAncestor(s.layers, id, parentId))) return s;
  let idx = index;
  const sameParent = (f.parent?.id ?? null) === parentId;
  if (sameParent && f.index < index) idx -= 1;
  const without = removeLayer(s.layers, id);
  return { ...s, layers: insertLayer(without, parentId, idx, f.layer) };
}

export const SMART_MSG = 'Dit is een slim object: de oorspronkelijke pixels blijven bewaard. Gebruik Ctrl+T of een filter, of kies Laag > Laag rasteren om er rechtstreeks op te werken.';

/** Gooit een duidelijke fout als je rechtstreeks op de pixels van een slim object wilt werken. */
export function assertNotSmart(l: Layer | null | undefined, editMask = false) {
  if (l && l.kind === 'pixel' && l.smart && !editMask) throw new Error(SMART_MSG);
}

// ---------- tegelverwijzingen ----------

export function tileIdsOfLayer(l: Layer, out: Set<string>) {
  if (l.kind === 'pixel') for (const t of Object.values(l.tiles)) if (typeof t === 'string') out.add(t);
  if (l.kind === 'pixel' && l.smart) for (const ts of [l.smart.tiles, ...l.smart.filters.map((f) => f.mask?.tiles ?? {})]) for (const t of Object.values(ts)) if (typeof t === 'string') out.add(t);
  if (l.kind === 'pixel' && l.slot?.kind === 'photo' && l.slot.src) for (const t of Object.values(l.slot.src.tiles)) if (typeof t === 'string') out.add(t);
  if (l.mask) for (const t of Object.values(l.mask.tiles)) if (typeof t === 'string') out.add(t);
  for (const o of [l.mask?.outside, l.kind === 'pixel' ? l.outside : undefined]) if (o) for (const t of Object.values(o.tiles)) if (typeof t === 'string') out.add(t);
  if (l.kind === 'group') for (const c of l.children) tileIdsOfLayer(c, out);
}

export function tileIds(s: DocState): Set<string> {
  const out = new Set<string>();
  for (const l of s.layers) tileIdsOfLayer(l, out);
  for (const sel of [s.selection, s.lastSelection, s.quickMask, ...(s.channels ?? [])]) if (sel) for (const t of Object.values(sel.tiles)) if (typeof t === 'string') out.add(t);
  return out;
}

/** De vergrendelingen die voor een laag gelden, met die van de groepen erboven. */
export function locksOf(layers: Layer[], id: string | null): Locks {
  const out: Locks = {};
  const visit = (ls: Layer[]): boolean =>
    ls.some((l) => {
      if (l.id !== id && !(l.kind === 'group' && visit(l.children))) return false;
      for (const k of ['alpha', 'pixels', 'position', 'all'] as const) if (l.locks?.[k]) out[k] = true;
      return true;
    });
  visit(layers);
  return out;
}

const FREE_KEYS = new Set(['name', 'visible', 'locks', 'expanded', 'children', 'label', 'link', 'maskLoose']);

/** Waarom deze wijziging niet mag door een vergrendelde laag, of null als ze mag. */
export function lockViolation(prev: DocState, next: DocState, moved = false): string | null {
  if (prev.layers === next.layers || prev.width !== next.width || prev.height !== next.height) return null;
  const after = new Map(flatList(next.layers).map((l) => [l.id, l]));
  let why: string | null = null;
  const visit = (ls: Layer[], up: Locks) => {
    for (const l of ls) {
      if (why) return;
      const all = !!(up.all || l.locks?.all), pixels = !!(up.pixels || l.locks?.pixels);
      const n = after.get(l.id);
      if (n !== l) {
        if (all && !n) why = `"${l.name}" is helemaal vergrendeld en kan niet verwijderd worden.`;
        else if (all && n) {
          const keys = new Set([...Object.keys(l), ...Object.keys(n)]);
          for (const k of keys) if (!FREE_KEYS.has(k) && (l as any)[k] !== (n as any)[k]) why = `"${l.name}" is helemaal vergrendeld. Klik op het slotje in het lagenpaneel om verder te werken.`;
        } else if (pixels && !moved && n && l.kind === 'pixel' && n.kind === 'pixel' && !l.text && !l.shape && l.tiles !== n.tiles) why = `De pixels van "${l.name}" zijn vergrendeld. Klik op het slotje in het lagenpaneel om verder te werken.`;
      }
      if (l.kind === 'group') visit(l.children, { all, pixels });
    }
  };
  visit(prev.layers, {});
  return why;
}

/** Een laag knipt op de eerstvolgende niet-geknipte laag eronder (in dezelfde lijst). */
export function clipBaseIndex(siblings: Layer[], index: number): number | null {
  if (!siblings[index]?.clipped) return null;
  for (let i = index + 1; i < siblings.length; i++) if (!siblings[i].clipped) return i;
  return null;
}
