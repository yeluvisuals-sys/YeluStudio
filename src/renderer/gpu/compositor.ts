// Compositie: alle lagen per tegel samenvoegen op de videokaart, met een cache per
// detailniveau, en het resultaat tonen met zoom, verschuiving, rotatie en kleuromzetting.
import { type Tex, ACC_FORMAT, COLOR_FORMAT, MASK_FORMAT, Gpu, TILE, UniformRing } from './gpu';
import type { TileStore } from './tiles';
import { MaskOps } from './maskops';
import type { Selection } from '../../core/document';
import { BLEND_BY_ID } from '../../core/blend';
import { TILE as DOC_TILE, newPixelLayer, type Artboard, type Rgba, type AdjustLayer, type DocState, type GroupLayer, type Layer, type Mask, type PixelLayer, tileKey, tilesX, tilesY, parseKey } from '../../core/document';
import { inkRev } from '../../core/inks';
import { buildLut, guideSpec, isFill, isSeparable, LUT_N, usesLut, type Adjustment } from '../../core/adjust';
import { gradientRamp, RAMP_N } from '../../core/gradient';
import { artRamp } from '../../core/art';
import { artUniforms } from './art';
import { patternPixels } from '../../core/pattern';
import { fromHalf, toHalf, toHalfArray } from '../../core/half';
import { convertColor, hexToRgb, linearMatrix, SPACES, trcCode } from '../../core/color';
import { buildGuide, type SmallImage } from '../../core/guide';
import { ADJUST_KIND } from './shaders';
import { lodForZoom, screenToDoc, type View } from '../../core/viewport';
import type { FxRender } from '../doc/layerStyles';
import type { SpaceId } from '../../shared/api';
import { packBlendIf } from '../../core/blendIf';

/** Wat er naast het gewone masker meespeelt: dichtheid, vectormasker en overvloeien op helderheid. */
interface Extra {
  density: number;
  v: Mask | null;
  vd: number;
  bi: Float32Array | null;
  sig: string;
}

type Op =
  | { k: 'layer'; l: PixelLayer; clipped: boolean; mode: number; opacity: number; mask: Mask | null; x?: Extra | null }
  | { k: 'push' }
  | { k: 'pushCopy' }
  | { k: 'merge'; mode: number; opacity: number; mask: Mask | null; x?: Extra | null; sig: string }
  | { k: 'lerp'; opacity: number; mask: Mask | null; x?: Extra | null; sig: string }
  | { k: 'maskView'; mask: Mask }
  | { k: 'adjust'; l: AdjustLayer; space: SpaceId; lutKey: string; mode: number; opacity: number; mask: Mask | null; x?: Extra | null; sig: string; /** alleen voor vullagen: binnen de basis van een uitknipgroep blijven */ clipped: boolean };
type AdjustOp = Extract<Op, { k: 'adjust' }>;

export interface Program {
  ops: Op[];
  /** maat van het document */
  w: number;
  h: number;
}

const modeCode = (b: string) => (b === 'passThrough' ? 0 : BLEND_BY_ID[b as keyof typeof BLEND_BY_ID].code);
const activeMask = (l: Layer) => (emitFx ? emitFx.mask(l) : l.mask && l.mask.enabled ? l.mask : null);

/** Dichtheid, vectormasker en (met `bi`) overvloeien op helderheid van een laag; null = niets bijzonders. */
function extraOf(l: Layer, what: 'all' | 'mask' | 'bi' = 'all'): Extra | null {
  const density = what === 'bi' || !l.mask?.enabled ? 1 : (l.mask.density ?? 1);
  const v = what === 'bi' || !(l.vectorMask?.enabled || (l.kind === 'group' && l.artboard)) ? null : (emitFx?.vector(l) ?? null);
  const bi = what === 'mask' || !l.blendIf ? null : packBlendIf(l.blendIf);
  if (density >= 1 && !v && !bi) return null;
  const vd = l.vectorMask?.density ?? 1;
  return { density, v, vd, bi, sig: `${density}:${v ? vd : ''}:${bi ? bi.join() : ''}` };
}

/** Korte, stabiele hash van een tekst (FNV-1a), voor de cachesleutels van aanpassingen. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

/** Aanpassingen zijn onveranderlijk: de sleutel hoeft maar één keer berekend te worden. */
const adjHash = new WeakMap<Adjustment, string>();
function adjustHash(a: Adjustment): string {
  let h = adjHash.get(a);
  if (!h) adjHash.set(a, (h = hash(JSON.stringify(a))));
  return h;
}

let emitSize = '';
let emitSpace: SpaceId = 'srgb';
/** levert de berekende laagstijl-effecten van een laag (of null) */
export interface FxSource {
  version: number;
  get(l: Layer): FxRender | null;
  /** het werkende laagmasker, met zachte rand */
  mask(l: Layer): Mask | null;
  /** het vectormasker als tegels (of null zolang het berekend wordt) */
  vector(l: Layer): Mask | null;
}
let emitFx: FxSource | null = null;

const boardFills = new WeakMap<Artboard, { space: SpaceId; l: PixelLayer }>();
/** De achtergrond van een tekengebied: effen tegels onder het kader (het kader zelf knipt bij). */
function boardFill(b: Artboard, space: SpaceId): PixelLayer {
  const hit = boardFills.get(b);
  if (hit?.space === space) return hit.l;
  const solid: Rgba = [...convertColor(hexToRgb(b.color!), 'srgb', space), 1];
  const tiles: PixelLayer['tiles'] = {};
  for (let ty = Math.max(0, Math.floor(b.y / TILE)); ty * TILE < b.y + b.h; ty++) for (let tx = Math.max(0, Math.floor(b.x / TILE)); tx * TILE < b.x + b.w; tx++) tiles[tileKey(tx, ty)] = { solid };
  const l = newPixelLayer('Achtergrond', tiles);
  boardFills.set(b, { space, l });
  return l;
}

function emitLayer(l: Layer, ops: Op[], over?: { mode: number; opacity: number; noMask?: boolean }, clipped = false) {
  const mask = over?.noMask ? null : activeMask(l);
  // als basis van een uitknipgroep geldt overvloeien op helderheid voor de hele groep
  const x = over?.noMask ? null : extraOf(l, over ? 'mask' : 'all');
  const fill = over?.noMask ? 1 : (l.fillOpacity ?? 1);
  const fx = l.style && emitFx && !over?.noMask ? emitFx.get(l) : null;
  if (fx && (fx.below.length || fx.inner.length || fx.above.length)) {
    emitStyled(l, fx, ops, over?.mode ?? modeCode(l.blend), over?.opacity ?? l.opacity, mask, clipped, fill, !over);
    return;
  }
  if (l.kind === 'adjust') {
    const mode = over?.mode ?? modeCode(l.blend);
    const opacity = (over?.opacity ?? l.opacity) * fill;
    const lutKey = `${emitSpace}:${adjustHash(l.adjust)}${l.adjust.type === 'modelCurves' && l.adjust.model === 'cmyk' ? ':' + inkRev() : ''}`;
    ops.push({ k: 'adjust', l, space: emitSpace, lutKey, mode, opacity, mask, x, clipped, sig: `${lutKey}:${mode}:${opacity}:${clipped ? 1 : 0}${usesLut(l.adjust) ? '' : ':' + emitSize}` });
    return;
  }
  if (l.kind === 'pixel') {
    ops.push({ k: 'layer', l, clipped, mode: over?.mode ?? modeCode(l.blend), opacity: (over?.opacity ?? l.opacity) * fill, mask, x });
    return;
  }
  const g = l as GroupLayer;
  const opacity = (over?.opacity ?? g.opacity) * fill;
  if (g.blend === 'passThrough' && !g.artboard && !clipped && !over && !x?.bi) {
    if (opacity >= 1 && !mask && !x) {
      emitList(g.children, ops);
      return;
    }
    ops.push({ k: 'pushCopy' });
    emitList(g.children, ops);
    ops.push({ k: 'lerp', opacity, mask, x, sig: `${g.id}:${opacity}` });
    return;
  }
  ops.push({ k: 'push' });
  if (g.artboard?.color) ops.push({ k: 'layer', l: boardFill(g.artboard, emitSpace), clipped: false, mode: 0, opacity: 1, mask: null });
  emitList(g.children, ops);
  const mode = over?.mode ?? (g.blend === 'passThrough' ? 0 : modeCode(g.blend));
  ops.push({ k: 'merge', mode: clipped ? -1 - mode : mode, opacity, mask, x, sig: `${g.id}:${mode}:${opacity}:${clipped}` });
}

/**
 * Laag met laagstijl: effecten eronder (slagschaduw, gloed) mengen met wat eronder ligt, de laag zelf
 * met de effecten erin (uitgeknipt op haar vorm) als groep, en de lijn erboven. De dekking van de
 * laag geldt voor alles.
 */
function emitStyled(l: Layer, fx: FxRender, ops: Op[], mode: number, opacity: number, mask: Mask | null, clipped: boolean, fill: number, bi: boolean) {
  const x = extraOf(l, bi ? 'all' : 'mask');
  for (const p of fx.below) ops.push({ k: 'layer', l: p, clipped, mode: modeCode(p.blend), opacity: p.opacity * opacity, mask: null });
  if (fx.shaped) {
    // vuldekking: de pixels zelf vervagen, de effecten (al op de vorm geknipt) niet
    if (fill > 0) emitBase(l, ops, clipped, mode, opacity * fill, mask, x);
    for (const p of fx.inner) ops.push({ k: 'layer', l: p, clipped, mode: modeCode(p.blend), opacity: p.opacity * opacity, mask: null });
  } else if (fx.inner.length) {
    ops.push({ k: 'push' });
    emitBase(l, ops, false, 0, 1, mask, extraOf(l, 'mask'));
    for (const p of fx.inner) ops.push({ k: 'layer', l: p, clipped: true, mode: modeCode(p.blend), opacity: p.opacity, mask: null });
    ops.push({ k: 'merge', mode: clipped ? -1 - mode : mode, opacity, mask: null, x: bi ? extraOf(l, 'bi') : null, sig: `fx:${l.id}:${fx.sig}:${mode}:${opacity}:${clipped}` });
  } else emitBase(l, ops, clipped, mode, opacity, mask, x);
  for (const p of fx.above) ops.push({ k: 'layer', l: p, clipped, mode: modeCode(p.blend), opacity: p.opacity * opacity, mask: null });
}

/** De laag zelf, zonder haar effecten: de pixels, de vulling of de inhoud van de groep. */
function emitBase(l: Layer, ops: Op[], clipped: boolean, mode: number, opacity: number, mask: Mask | null, x: Extra | null) {
  if (l.kind === 'pixel') ops.push({ k: 'layer', l, clipped, mode, opacity, mask, x });
  else if (l.kind === 'adjust') {
    const lutKey = `${emitSpace}:${adjustHash(l.adjust)}`;
    ops.push({ k: 'adjust', l, space: emitSpace, lutKey, mode, opacity, mask, x, clipped, sig: `${lutKey}:${mode}:${opacity}:${clipped ? 1 : 0}:${emitSize}` });
  } else {
    ops.push({ k: 'push' });
    emitList(l.children, ops);
    ops.push({ k: 'merge', mode: clipped ? -1 - mode : mode, opacity, mask, x, sig: `fxg:${l.id}:${mode}:${opacity}:${clipped}` });
  }
}

/** Lagen van onder naar boven, met uitknipgroepen. */
function emitList(layers: Layer[], ops: Op[]) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.clipped && i < layers.length - 1 && hasBase(layers, i)) continue; // wordt bij de basis verwerkt
    const clippers: Layer[] = [];
    for (let j = i - 1; j >= 0 && layers[j].clipped; j--) clippers.push(layers[j]);
    if (!l.visible) continue;
    const visibleClippers = clippers.filter((c) => c.visible);
    if (!visibleClippers.length) {
      emitLayer(l, ops);
      continue;
    }
    ops.push({ k: 'push' });
    emitLayer(l, ops, { mode: 0, opacity: 1 });
    for (const c of visibleClippers) emitLayer(c, ops, undefined, true);
    ops.push({ k: 'merge', mode: l.kind === 'group' && l.blend === 'passThrough' ? 0 : modeCode(l.blend), opacity: l.opacity, mask: null, x: extraOf(l, 'bi'), sig: `clip:${l.id}:${l.blend}:${l.opacity}` });
  }
}
function hasBase(layers: Layer[], i: number) {
  for (let j = i + 1; j < layers.length; j++) if (!layers[j].clipped) return true;
  return false;
}

const progCache = new WeakMap<object, Program & { space: SpaceId; fxv: number }>();
const progCacheBefore = new WeakMap<object, Program & { space: SpaceId; fxv: number }>();
/** Lagen zonder aanpassingslagen (vullagen blijven): de "voor"-weergave. */
function withoutAdjust(ls: Layer[]): Layer[] {
  return ls.filter((l) => l.kind !== 'adjust' || isFill(l.adjust)).map((l) => (l.kind === 'group' ? { ...l, children: withoutAdjust(l.children) } : l));
}

export function compile(state: DocState, opts: { maskView?: string | null; solo?: string | null; selectionView?: boolean; before?: boolean; fx?: FxSource | null } = {}): Program {
  const key = opts.maskView || opts.solo || opts.selectionView ? null : state.layers;
  const cache = opts.before ? progCacheBefore : progCache;
  const cached = key && cache.get(key);
  const fxv = opts.fx ? opts.fx.version : -1;
  if (cached && cached.space === state.space && cached.fxv === fxv && cached.w === state.width && cached.h === state.height) return cached;
  emitSpace = state.space;
  emitSize = `${state.width}x${state.height}`;
  emitFx = opts.fx ?? null;
  const ops: Op[] = [];
  if (opts.selectionView) {
    // selectie als grijswaarden: wit = geselecteerd
    ops.push({ k: 'maskView', mask: { tiles: state.selection?.tiles ?? {}, fill: 0, enabled: true } });
  } else if (opts.maskView) {
    const find = (ls: Layer[]): Layer | null => {
      for (const l of ls) {
        if (l.id === opts.maskView) return l;
        if (l.kind === 'group') {
          const f = find(l.children);
          if (f) return f;
        }
      }
      return null;
    };
    const l = find(state.layers);
    if (l?.mask) ops.push({ k: 'maskView', mask: l.mask });
  } else if (opts.solo) {
    const find = (ls: Layer[]): Layer | null => {
      for (const l of ls) {
        if (l.id === opts.solo) return l;
        if (l.kind === 'group') {
          const f = find(l.children);
          if (f) return f;
        }
      }
      return null;
    };
    const l = find(state.layers);
    if (l) emitLayer({ ...l, visible: true } as Layer, ops, { mode: 0, opacity: 1, noMask: true });
  } else emitList(opts.before ? withoutAdjust(state.layers) : state.layers, ops);
  emitFx = null;
  const p = { ops, w: state.width, h: state.height, space: state.space, fxv };
  if (key) cache.set(key, p);
  return p;
}

type Ver = (id: string) => number;
const refStr = (r: unknown, ver?: Ver) => (r === undefined ? '-' : typeof r === 'string' ? (ver ? `${r}@${ver(r)}` : r) : JSON.stringify(r));
const maskRef = (m: Mask | null, key: string, ver?: Ver) => (m ? refStr(m.tiles[key] ?? { solid: m.fill }, ver) : '');
const extraRef = (x: Extra | null | undefined, key: string, ver?: Ver) => (x ? `|${x.sig}|${maskRef(x.v, key, ver)}` : '');

/** Een sleutel die verandert zodra iets dat deze tegel beïnvloedt verandert (ook de inhoud van een tegel tijdens een streek). */
export const tileSignature = (p: Program, key: string, ver?: Ver, lut?: (op: AdjustOp) => string): string => opSignatures(p, key, ver, lut).join('');

/** Dezelfde sleutel per stap: zo is te zien vanaf welke stap er iets veranderd is. Leeg = deze stap doet hier niets. */
export function opSignatures(p: Program, key: string, ver?: Ver, lut?: (op: AdjustOp) => string): string[] {
  const out: string[] = [];
  for (const op of p.ops) {
    let s = '';
    switch (op.k) {
      case 'layer': {
        const t = op.l.tiles[key];
        if (t === undefined) break;
        s = `L${refStr(t, ver)}|${op.mode}|${op.opacity}|${op.clipped ? 1 : 0}|${maskRef(op.mask, key, ver)}${extraRef(op.x, key, ver)};`;
        break;
      }
      case 'push': s = 'P;'; break;
      case 'pushCopy': s = 'C;'; break;
      case 'merge': s = `M${op.sig}|${maskRef(op.mask, key, ver)}${extraRef(op.x, key, ver)};`; break;
      case 'lerp': s = `X${op.sig}|${maskRef(op.mask, key, ver)}${extraRef(op.x, key, ver)};`; break;
      case 'maskView': s = `V${maskRef(op.mask, key, ver)};`; break;
      case 'adjust': s = `A${op.sig}${lut ? lut(op) : ''}|${maskRef(op.mask, key, ver)}${extraRef(op.x, key, ver)};`; break;
    }
    out.push(s);
  }
  return out;
}

/** Alle tegel-id's die nodig zijn om deze tegel samen te stellen. */
export function tilesNeeded(p: Program, key: string): string[] {
  const out: string[] = [];
  const addMask = (m: Mask | null) => {
    const r = m?.tiles[key];
    if (typeof r === 'string') out.push(r);
  };
  for (const op of p.ops) {
    if (op.k === 'layer') {
      const t = op.l.tiles[key];
      if (t === undefined) continue;
      if (typeof t === 'string') out.push(t);
      addMask(op.mask);
      addMask(op.x?.v ?? null);
    } else if (op.k === 'merge' || op.k === 'lerp' || op.k === 'adjust') {
      addMask(op.mask);
      addMask(op.x?.v ?? null);
    }
    else if (op.k === 'maskView') addMask(op.mask);
  }
  return out;
}

/** Het tussenresultaat vlak vóór stap `n`: wat eronder ligt hoeft dan niet opnieuw. */
interface Checkpoint {
  n: number;
  sigs: string[];
  stack: Tex[];
  bytes: number;
}

interface CacheEntry {
  tex: Tex;
  sigs: string[];
  lastUse: number;
  /** het programma en de stand waarvoor dit zeker nog klopt (dan hoeft er niets vergeleken te worden) */
  p: Program | null;
  epoch: number;
  cp: Checkpoint | null;
}

const samePrefix = (a: string[], b: string[], n: number) => {
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
};

export interface DisplayTarget {
  view: View;
  /** CSS-pixels */
  width: number;
  height: number;
  dpr: number;
  /** clippingwaarschuwing tonen */
  clip?: boolean;
  /** kanaal als grijs tonen: 1 rood, 2 groen, 3 blauw */
  chan?: number;
}

interface GuideTex {
  key: string;
  tex: GPUTexture;
  air: [number, number, number];
  /** documentpixels die de kaart beslaat */
  cover: [number, number];
  lastUse: number;
}
/** Langste zijde van de omgevingskaart. */
const GUIDE_MAX = 1024;
const FILL_SHAPES = ['linear', 'radial', 'angle', 'reflected', 'diamond'];

const allKeys = (p: { w: number; h: number }) => {
  const out: string[] = [];
  for (let ty = 0; ty * TILE < p.h; ty++) for (let tx = 0; tx * TILE < p.w; tx++) out.push(tileKey(tx, ty));
  return out;
};

export class Compositor {
  private ring: UniformRing;
  private pool = new Map<number, Tex[]>();
  private refs = new Map<Tex, number>();
  private cache = new Map<string, CacheEntry>();
  private clock = 0;
  private cacheBytes = 0;
  private cacheBudget = 384 * 1024 * 1024;
  /** geheugen van de tussenresultaten; ze gaan weg als er even niets verandert */
  private cpBytes = 0;
  private cpBudget = 256 * 1024 * 1024;
  private cpTimer: ReturnType<typeof setTimeout> | null = null;
  /** stijgt als een tabel of omgevingskaart verandert */
  private auxEpoch = 0;
  private get epoch() {
    return this.auxEpoch + this.tiles.epoch;
  }
  /** aantal getekende stappen, voor metingen */
  passes = 0;

  private ver: Ver = (id) => this.tiles.version(id);
  private luts = new Map<string, { tex: GPUTexture; lastUse: number; draft: boolean }>();
  /** Wanneer de laatste (niet per kanaal te splitsen) tabel berekend werd. */
  private lastLutBuild = -Infinity;
  /** Bij opslaan en samenvoegen: altijd de volledige tabellen, nooit een snelle tussenversie. */
  private exactLuts = false;

  /** Bouwt de tabel. Volgen wijzigingen elkaar snel op (schuiven), dan eerst een grovere tussenversie. */
  private buildLutTex(op: AdjustOp, old?: GPUTexture): { tex: GPUTexture; draft: boolean } {
    const n = LUT_N;
    const sep = isSeparable(op.l.adjust);
    const now = performance.now();
    const draft = !sep && !this.exactLuts && now - this.lastLutBuild < 300;
    const data = buildLut(op.l.adjust, op.space, n, toHalf, draft);
    if (!sep) this.lastLutBuild = performance.now();
    this.auxEpoch++;
    const tex = old ?? this.gpu.device.createTexture({ size: [n, n, n], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.gpu.device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: n * 8, rowsPerImage: n }, [n, n, n]);
    return { tex, draft };
  }

  /** De 3D-opzoektabel van een aanpassing (gemaakt bij het eerste gebruik, daarna hergebruikt). */
  private lutTexture(op: AdjustOp): GPUTexture {
    const hit = this.luts.get(op.lutKey);
    if (hit) {
      hit.lastUse = ++this.clock;
      if (hit.draft && this.exactLuts) hit.draft = this.buildLutTex(op, hit.tex).draft;
      return hit.tex;
    }
    const { tex, draft } = this.buildLutTex(op);
    this.luts.set(op.lutKey, { tex, lastUse: ++this.clock, draft });
    // oude tabellen opruimen (bij het schuiven ontstaan er veel)
    if (this.luts.size > 24) {
      const old = [...this.luts.entries()].sort((a, b) => a[1].lastUse - b[1].lastUse).slice(0, this.luts.size - 16);
      for (const [k, v] of old) {
        this.discard(v.tex);
        this.luts.delete(k);
      }
    }
    return tex;
  }

  private exact<T>(f: () => T): T {
    this.exactLuts = true;
    try {
      return f();
    } finally {
      this.exactLuts = false;
    }
  }

  /** Voor de tegelsleutel: hoort bij deze aanpassing nog een grove tussentabel? */
  private lutState = (op: AdjustOp) => (this.luts.get(op.lutKey)?.draft ? 'd' : '') + (this.opGuide.get(op)?.key ?? '');

  /**
   * Vóór het samenstellen: tabellen klaarzetten (zodat de tegelsleutel klopt) en tussenversies
   * vervangen zodra het schuiven even stilligt. Geeft true als er nog een tussenversie in gebruik is.
   */
  private prepareLuts(p: Program): boolean {
    let draft = false;
    for (const op of p.ops) {
      if (op.k !== 'adjust' || !usesLut(op.l.adjust)) continue;
      this.lutTexture(op);
      const e = this.luts.get(op.lutKey)!;
      if (e.draft && performance.now() - this.lastLutBuild >= 250) {
        this.lastLutBuild = -Infinity;
        e.draft = this.buildLutTex(op, e.tex).draft;
      }
      draft ||= e.draft;
    }
    return draft;
  }

  // ---------- hulpbeelden van aanpassingen: verlopen, patronen en omgevingskaarten ----------
  private aux = new Map<string, { tex: GPUTexture; lastUse: number }>();
  /** Kleurentabel van een verloop of de pixels van een patroon, in de werkruimte. */
  private auxTexture(op: AdjustOp): GPUTexture | null {
    const a = op.l.adjust;
    if (a.type !== 'gradientMap' && a.type !== 'fillGradient' && a.type !== 'fillPattern' && a.type !== 'fillArt') return null;
    const hit = this.aux.get(op.lutKey);
    if (hit) {
      hit.lastUse = ++this.clock;
      return hit.tex;
    }
    const q = this.gpu.device.queue;
    let tex: GPUTexture;
    if (a.type === 'fillPattern') {
      const { w, h, px } = patternPixels(a.pattern);
      const f = new Float32Array(w * h * 4);
      const memo = new Map<number, [number, number, number]>();
      for (let i = 0; i < f.length; i += 4) {
        const id = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
        let c = memo.get(id);
        if (!c) memo.set(id, (c = convertColor([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255], 'srgb', op.space)));
        const al = px[i + 3] / 255;
        // voorvermenigvuldigd: zo mengen de randen netjes bij verkleinen en draaien
        f[i] = c[0] * al; f[i + 1] = c[1] * al; f[i + 2] = c[2] * al; f[i + 3] = al;
      }
      tex = this.gpu.tex(COLOR_FORMAT, w, h, Math.floor(Math.log2(Math.max(w, h))) + 1);
      q.writeTexture({ texture: tex }, toHalfArray(f) as Uint16Array<ArrayBuffer>, { bytesPerRow: w * 8 }, [w, h]);
      const enc = this.gpu.device.createCommandEncoder();
      this.gpu.genMips(enc, tex, false, true);
      q.submit([enc.finish()]);
    } else {
      const r = a.type === 'fillArt' ? artRamp(a.colors, op.space, RAMP_N) : gradientRamp(a.stops, (hex) => convertColor(hexToRgb(hex), 'srgb', op.space), a.reverse);
      tex = this.gpu.tex(COLOR_FORMAT, RAMP_N, 1);
      q.writeTexture({ texture: tex }, toHalfArray(r) as Uint16Array<ArrayBuffer>, { bytesPerRow: RAMP_N * 8 }, [RAMP_N, 1]);
    }
    this.aux.set(op.lutKey, { tex, lastUse: ++this.clock });
    this.trimAux(this.aux, 24);
    return tex;
  }

  private trimAux(m: Map<string, { tex: GPUTexture; lastUse: number }>, max: number) {
    if (m.size <= max) return;
    for (const [k, v] of [...m.entries()].sort((a, b) => a[1].lastUse - b[1].lastUse).slice(0, m.size - Math.ceil(max * 0.6))) {
      this.discard(v.tex);
      m.delete(k);
    }
  }

  /** Omgevingskaarten (lokale helderheid, nevel, schaduwen/hooglichten), op inhoud van wat eronder ligt. */
  private guides = new Map<string, GuideTex>();
  private guideJobs = new Map<string, Promise<void>>();
  /** kaart die een stap nu gebruikt, en de laatste per laag (tijdelijk goed genoeg tijdens het bewerken) */
  private opGuide = new WeakMap<AdjustOp, GuideTex>();
  private lastGuide = new Map<string, string>();
  private lastGuideAt = -Infinity;

  private guideKey(p: Program, i: number): string {
    const op = p.ops[i] as AdjustOp;
    const s = guideSpec(op.l.adjust)!;
    const below: Program = { ...p, ops: p.ops.slice(0, i) };
    let t = '';
    for (const k of allKeys(p)) t += tileSignature(below, k, this.ver, this.lutState) + '#';
    return `${s.kind}:${s.radius}:${s.eps}:${op.space}:${p.w}x${p.h}:${hash(t)}`;
  }

  private useGuide(op: AdjustOp, key: string): boolean {
    const g = this.guides.get(key);
    if (!g) return false;
    g.lastUse = ++this.clock;
    if (this.opGuide.get(op) !== g) this.auxEpoch++;
    this.opGuide.set(op, g);
    this.lastGuide.set(op.l.id, key);
    return true;
  }

  /**
   * Koppelt aan elke stap die er een nodig heeft de juiste kaart. Ontbreekt die nog, dan wordt ze op de
   * achtergrond gemaakt en doet de vorige zolang dienst. Geeft true als alles klopt.
   */
  private guidesFor: { p: Program; epoch: number } | null = null;
  private syncGuides(p: Program): boolean {
    if (this.guidesFor?.p === p && this.guidesFor.epoch === this.epoch) {
      for (const op of p.ops) {
        const g = op.k === 'adjust' && this.opGuide.get(op);
        if (g) g.lastUse = ++this.clock;
      }
      return true;
    }
    let ok = true;
    for (let i = 0; i < p.ops.length; i++) {
      const op = p.ops[i];
      if (op.k !== 'adjust' || !guideSpec(op.l.adjust)) continue;
      const key = this.guideKey(p, i);
      if (this.useGuide(op, key)) continue;
      ok = false;
      const old = this.guides.get(this.lastGuide.get(op.l.id) ?? '');
      if (old && this.opGuide.get(op) !== old) {
        this.opGuide.set(op, old);
        this.auxEpoch++;
      }
      if (!this.guideJobs.size && (!old || performance.now() - this.lastGuideAt > 300)) void this.makeGuide(p, i, key).catch((e) => console.error(e));
    }
    this.guidesFor = ok ? { p, epoch: this.epoch } : null;
    return ok;
  }

  /** Voor opslaan, meten en miniaturen: wacht tot alle kaarten er zijn. */
  async prepareGuides(p: Program, signal?: AbortSignal) {
    for (let i = 0; i < p.ops.length; i++) {
      const op = p.ops[i];
      if (op.k !== 'adjust' || !guideSpec(op.l.adjust)) continue;
      const key = this.guideKey(p, i);
      if (this.useGuide(op, key)) continue;
      if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      await this.makeGuide(p, i, key);
      if (!this.useGuide(op, key)) this.useGuide(op, this.guideKey(p, i));
    }
  }

  private makeGuide(p: Program, i: number, key: string): Promise<void> {
    const busy = this.guideJobs.get(key);
    if (busy) return busy;
    const op = p.ops[i] as AdjustOp;
    const s = guideSpec(op.l.adjust)!;
    const job = (async () => {
      const img = await this.readSmall({ ...p, ops: p.ops.slice(0, i) }, GUIDE_MAX, `guide-${op.l.id}`);
      if (!img || this.gone) return;
      const g = buildGuide(img, s.kind, s.radius, s.eps);
      const n = g.w * g.h;
      const f = new Uint16Array(n * 4);
      for (let j = 0; j < n; j++) {
        f[j * 4] = toHalf(g.ab[j * 2]);
        f[j * 4 + 1] = toHalf(g.ab[j * 2 + 1]);
      }
      const tex = this.gpu.tex(COLOR_FORMAT, g.w, g.h);
      this.gpu.device.queue.writeTexture({ texture: tex }, f, { bytesPerRow: g.w * 8 }, [g.w, g.h]);
      this.guides.set(key, { key, tex, air: g.air, cover: [g.w * img.scale, g.h * img.scale], lastUse: ++this.clock });
      this.trimAux(this.guides, 10);
    })().finally(() => {
      this.guideJobs.delete(key);
      this.lastGuideAt = performance.now();
    });
    this.guideJobs.set(key, job);
    return job;
  }

  /** Het beeld verkleind (langste zijde hoogstens `max`), in de werkruimte; `scale` = documentpixels per pixel. */
  async readSmall(p: Program, max: number, tag = 'small'): Promise<(SmallImage & { scale: number }) | null> {
    await this.prepareGuides(p);
    let lod = 0;
    while (lod < 9 && Math.ceil(Math.max(p.w, p.h) / (1 << lod)) > max) lod++;
    const size = TILE >> lod;
    const scale = 1 << lod;
    const w = Math.ceil(p.w / scale);
    const h = Math.ceil(p.h / scale);
    const keys = allKeys(p);
    const big = this.gpu.tex(COLOR_FORMAT, Math.ceil(p.w / TILE) * size, Math.ceil(p.h / TILE) * size);
    try {
      for (let i = 0; i < keys.length; i += 8) {
        const batch = keys.slice(i, i + 8);
        await this.tiles.ensure(batch.flatMap((k) => tilesNeeded(p, k)));
        if (this.gone) return null;
        const enc = this.gpu.device.createCommandEncoder();
        for (const k of batch) {
          const e = this.exact(() => this.ensureCached(enc, p, k, lod, tag));
          if (!e) continue;
          const [tx, ty] = parseKey(k);
          enc.copyTextureToTexture(this.gpu.at(e.tex), { texture: big, origin: [tx * size, ty * size] }, [size, size]);
        }
        this.submit(enc);
      }
      const half = new Uint16Array(await this.gpu.readTexture(big, 8, w, h));
      const data = new Float32Array(half.length);
      for (let i = 0; i < half.length; i++) data[i] = fromHalf(half[i]);
      return { w, h, data, scale };
    } finally {
      big.destroy();
    }
  }

  /** Alles onder laag `id` in het programma (voor automatische niveaus en kleur afstemmen). */
  below(p: Program, id: string): Program {
    const i = p.ops.findIndex((o) => o.k === 'adjust' && o.l.id === id);
    return i < 0 ? p : { ...p, ops: p.ops.slice(0, i) };
  }

  private gone = false;

  /** Vult de instellingen van een aanpassing met eigen formule in; `lod` bepaalt de fijnheid van patronen. */
  private adjustUniforms(op: AdjustOp, p: Program, f: Float32Array, lod: number, guide: GuideTex | undefined) {
    const a = op.l.adjust;
    const P0 = 12, P1 = 16, P2 = 20;
    f.fill(0, P0, P2 + 4);
    f[P2] = op.clipped ? 1 : 0;
    switch (a.type) {
      case 'posterize': f[P0] = Math.max(2, Math.round(a.levels)); break;
      case 'threshold': f[P0] = a.level; break;
      case 'gradientMap': f[P0] = a.dither ? 1 : 0; break;
      case 'grain': {
        // korrelgrootte in verhouding tot de foto, zodat elke resolutie er hetzelfde uitziet
        const px = Math.max(1, (0.9 + (a.size / 100) * 6) * (Math.max(p.w, p.h) / 6000));
        f.set([(a.amount / 100) * 0.55, px, a.roughness / 100, a.color ? 1 : 0], P0);
        break;
      }
      case 'fillColor': f.set([...convertColor(hexToRgb(a.color), 'srgb', op.space), 1], P0); break;
      case 'fillGradient': {
        const r = (a.angle * Math.PI) / 180;
        const dx = Math.cos(r), dy = -Math.sin(r);
        const len = a.shape === 'linear' ? Math.abs(p.w * dx) + Math.abs(p.h * dy) : a.shape === 'reflected' ? Math.abs(p.w * dx) + Math.abs(p.h * dy) : Math.min(p.w, p.h);
        f.set([FILL_SHAPES.indexOf(a.shape), dx, dy, (len * a.scale) / 100, (p.w * a.x) / 100, (p.h * a.y) / 100, a.dither ? 1 : 0, 0], P0);
        break;
      }
      case 'fillArt': artUniforms(a, p.w, p.h, f, P0); break;
      case 'fillPattern': {
        const r = (a.angle * Math.PI) / 180;
        const k = 100 / Math.max(1, a.scale);
        f.set([Math.cos(r) * k, -Math.sin(r) * k, Math.max(0, lod + Math.log2(k))], P0);
        break;
      }
      case 'clarity':
      case 'dehaze':
      case 'shadowsHighlights':
        if (a.type === 'clarity') f[P0] = a.amount >= 0 ? (a.amount / 100) * 1.8 : a.amount / 100;
        else if (a.type === 'dehaze') {
          f[P0] = a.amount / 100;
          f.set(guide?.air ?? [1, 1, 1], P1);
        } else f.set([a.shadows / 100, 0.1 + (a.shadowTone / 100) * 0.9, a.highlights / 100, 0.1 + (a.highlightTone / 100) * 0.9, a.color / 100, a.midtone / 100], P0);
        if (guide) f.set(guide.cover, P2);
        break;
    }
  }

  constructor(private gpu: Gpu, private tiles: TileStore) {
    this.ring = new UniformRing(gpu, 8192);
  }

  // ---------- hulptexturen voor tussenresultaten ----------
  private poolUsed = 0;
  private poolTimer: ReturnType<typeof setTimeout> | null = null;
  /** Even niets samengesteld? Dan gaan de hulptexturen weg. */
  private poolLater() {
    this.poolTimer = setTimeout(() => {
      this.poolTimer = null;
      if (performance.now() - this.poolUsed < 10000) return this.poolLater();
      for (const l of this.pool.values()) for (const t of l) t.destroy();
      this.pool.clear();
    }, 10000);
  }

  private acquire(size: number): Tex {
    this.poolUsed = performance.now();
    if (!this.poolTimer) this.poolLater();
    const list = this.pool.get(size) ?? [];
    const t = list.pop() ?? this.gpu.slot(ACC_FORMAT, size);
    this.refs.set(t, 1);
    return t;
  }
  private retain(t: Tex) {
    this.refs.set(t, (this.refs.get(t) ?? 0) + 1);
  }
  private releaseAcc(t: Tex) {
    const n = (this.refs.get(t) ?? 1) - 1;
    if (n > 0) {
      this.refs.set(t, n);
      return;
    }
    this.refs.delete(t);
    const list = this.pool.get(t.width) ?? [];
    if (list.length < 24) {
      list.push(t);
      this.pool.set(t.width, list);
    } else this.discard(t);
  }

  /**
   * Texturen die weg mogen. Niet meteen: een opdracht in opbouw kan ze nog gebruiken, en dan weigert de
   * videokaart die hele opdracht en blijven er blokken leeg. Ze gaan weg zodra de opdracht verstuurd is.
   */
  private bin: Tex[] = [];
  private discard(t: Tex) {
    this.bin.push(t);
  }
  private emptyBin() {
    for (const t of this.bin) t.destroy();
    this.bin = [];
  }

  private submit(enc: GPUCommandEncoder) {
    this.ring.flush();
    this.gpu.device.queue.submit([enc.finish()]);
    this.emptyBin();
  }

  /**
   * Stelt één documenttegel samen op detailniveau `lod`.
   * Geeft een rgba32float-textuur terug (vrijgeven met releaseAcc) of null als tegels nog laden.
   */
  private composeTile(enc: GPUCommandEncoder, p: Program, key: string, lod: number, from: Checkpoint | null = null, saveAt = -1): Tex | null {
    const size = Math.max(1, TILE >> lod);
    const [tx, ty] = parseKey(key);
    const d = this.gpu.device;
    const stack: Tex[] = [];
    const fresh = () => {
      const t = this.acquire(size);
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      pass.end();
      return t;
    };
    if (from) {
      for (const t of from.stack) {
        this.retain(t);
        stack.push(t);
      }
    } else stack.push(fresh());
    this.saved = null;

    const maskBinding = (m: Mask | null): { view: GPUTextureView; has: number; solid: number } | null => {
      if (!m) return { view: this.gpu.dummyMask.createView(), has: 0, solid: 1 };
      const r = m.tiles[key];
      if (r === undefined) return { view: this.gpu.dummyMask.createView(), has: 0, solid: m.fill };
      if (typeof r !== 'string') return { view: this.gpu.dummyMask.createView(), has: 0, solid: r.solid };
      const t = this.tiles.get(r);
      if (!t) return null;
      return { view: t.createView(), has: 1, solid: 0 };
    };

    /** Vult de extra maskergegevens in vanaf getal `at`; geeft het vectormasker, of null als dat nog laadt. */
    const putExtra = (f: Float32Array, at: number, x: Extra | null | undefined): GPUTextureView | null => {
      const v = maskBinding(x?.v ?? null);
      if (!v) return null;
      f.set([x?.density ?? 1, v.has ? -1 : v.solid, x?.vd ?? 1, x?.bi ? 1 : 0], at);
      if (x?.bi) f.set(x.bi, at + 4);
      return v.view;
    };
    /** Zijn de tegels van alle maskers van deze stap er? */
    const ready = (x: Extra | null | undefined) => !x?.v || !!maskBinding(x.v);

    const pass = (o: { x?: Extra | null; op: number; mode: number; srcLevel?: number; acc: Tex; src?: GPUTextureView; srcSolid?: number[]; hasSrc: number; mask: { view: GPUTextureView; has: number; solid: number }; opacity: number; below?: Tex }) => {
      if (this.ring.full) throw new Error('ring');
      this.passes++;
      const out = this.acquire(size);
      const u = this.ring.alloc();
      u.u32[0] = o.op;
      u.u32[1] = o.mode;
      u.u32[2] = o.srcLevel ?? lod;
      u.u32[3] = lod;
      u.u32[4] = o.hasSrc;
      u.u32[5] = o.mask.has;
      u.u32[6] = tx;
      u.u32[7] = ty;
      const sc = o.srcSolid ?? [0, 0, 0, 0];
      u.f32[8] = sc[0];
      u.f32[9] = sc[1];
      u.f32[10] = sc[2];
      u.f32[11] = sc[3];
      u.f32[12] = o.opacity;
      u.f32[13] = o.mask.solid;
      u.f32[14] = 1 << lod;
      const vview = putExtra(u.f32, 16, o.x)!;
      const bg = d.createBindGroup({
        layout: this.gpu.compositePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.ring.buffer, offset: u.offset, size: 208 } },
          { binding: 1, resource: o.acc.createView() },
          { binding: 2, resource: o.src ?? this.gpu.dummyColor.createView() },
          { binding: 3, resource: o.mask.view },
          { binding: 4, resource: (o.below ?? this.gpu.dummyAcc).createView() },
          { binding: 5, resource: vview },
        ],
      });
      const rp = enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      rp.setPipeline(this.gpu.compositePipeline);
      rp.setBindGroup(0, bg);
      rp.draw(3);
      rp.end();
      return out;
    };

    for (let i = from?.n ?? 0; i < p.ops.length; i++) {
      const op = p.ops[i];
      if (i === saveAt) {
        for (const t of stack) this.retain(t);
        this.saved = [...stack];
      }
      if (op.k === 'push') stack.push(fresh());
      else if (op.k === 'pushCopy') {
        const top = stack[stack.length - 1];
        this.retain(top);
        stack.push(top);
      } else if (op.k === 'layer') {
        const r = op.l.tiles[key];
        if (r === undefined) continue;
        const m = maskBinding(op.mask);
        if (!m || !ready(op.x)) return this.abort(stack);
        let src: GPUTextureView | undefined;
        let solid: number[] | undefined;
        let srcLevel = lod;
        if (typeof r === 'string') {
          const base = this.tiles.base(r);
          const t = this.tiles.level(r, Math.max(0, lod - base));
          if (!t) return this.abort(stack);
          src = t.tex.createView();
          srcLevel = lod >= base ? t.mipLevel : 256 + base - lod;
        } else solid = r.solid;
        const top = stack.pop()!;
        stack.push(pass({ op: op.clipped ? 1 : 0, mode: op.mode, srcLevel, acc: top, src, srcSolid: solid, hasSrc: src ? 1 : 0, mask: m, opacity: op.opacity, x: op.x }));
        this.releaseAcc(top);
      } else if (op.k === 'merge' || op.k === 'lerp') {
        const m = maskBinding(op.mask);
        if (!m || !ready(op.x)) return this.abort(stack);
        const top = stack.pop()!;
        const below = stack.pop()!;
        let out: Tex;
        if (op.k === 'lerp') out = pass({ op: 3, mode: 0, acc: top, hasSrc: 0, mask: m, opacity: op.opacity, x: op.x, below });
        else if (op.mode < 0) {
          // geknipte groep: resultaat als geknipte laag over de achtergrond
          const mode = -1 - op.mode;
          out = pass({ op: 1, mode, srcLevel: 0, acc: below, src: top.createView(), hasSrc: 1, mask: m, opacity: op.opacity, x: op.x });
        } else out = pass({ op: 2, mode: op.mode, acc: top, hasSrc: 0, mask: m, opacity: op.opacity, x: op.x, below });
        this.releaseAcc(top);
        this.releaseAcc(below);
        stack.push(out);
      } else if (op.k === 'adjust') {
        const m = maskBinding(op.mask);
        if (!m || !ready(op.x)) return this.abort(stack);
        if (this.ring.full) throw new Error('ring');
        const top = stack.pop()!;
        this.passes++;
        const out = this.acquire(size);
        const u = this.ring.alloc();
        const guide = this.opGuide.get(op);
        const lut = usesLut(op.l.adjust);
        const kind = ADJUST_KIND[op.l.adjust.type] ?? 0;
        const pipe = lut ? this.gpu.adjustLutPipeline : kind === ADJUST_KIND.fillArt ? this.gpu.artPipeline : this.gpu.adjustPipeline;
        const waiting = !guide && !!guideSpec(op.l.adjust); // kaart nog onderweg: laag even zonder effect
        u.u32[0] = op.mode;
        u.u32[1] = m.has;
        u.u32[2] = lod;
        u.u32[3] = kind;
        u.f32[4] = waiting ? 0 : op.opacity;
        u.f32[5] = m.solid;
        u.f32[6] = LUT_N;
        u.f32[7] = 1 << lod;
        u.f32.set([tx * TILE, ty * TILE, p.w, p.h], 8);
        this.adjustUniforms(op, p, u.f32, lod, guide);
        const vview = putExtra(u.f32, 24, op.x)!;
        const bg = d.createBindGroup({
          layout: pipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.ring.buffer, offset: u.offset, size: 240 } },
            { binding: 1, resource: top.createView() },
            { binding: 2, resource: m.view },
            { binding: 3, resource: (lut ? this.lutTexture(op) : this.gpu.dummyLut).createView({ dimension: '3d' }) },
            { binding: 4, resource: kind === ADJUST_KIND.fillPattern ? this.gpu.repeatSampler : this.gpu.lutSampler },
            { binding: 5, resource: (guide?.tex ?? this.auxTexture(op) ?? this.gpu.dummyColor).createView() },
            { binding: 6, resource: vview },
          ],
        });
        const rp = enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        rp.setPipeline(pipe);
        rp.setBindGroup(0, bg);
        rp.draw(3);
        rp.end();
        this.releaseAcc(top);
        stack.push(out);
      } else if (op.k === 'maskView') {
        const m = maskBinding(op.mask);
        if (!m) return this.abort(stack);
        const top = stack.pop()!;
        stack.push(pass({ op: 4, mode: 0, acc: top, hasSrc: 0, mask: m, opacity: 1 }));
        this.releaseAcc(top);
      }
    }
    while (stack.length > 1) this.releaseAcc(stack.shift()!);
    return stack[0];
  }

  /** de tussenresultaten van de laatste composeTile (met saveAt) */
  private saved: Tex[] | null = null;

  private abort(stack: Tex[]): null {
    for (const t of this.saved ?? []) this.releaseAcc(t);
    this.saved = null;
    for (const t of stack) this.releaseAcc(t);
    return null;
  }

  /** Stelt één tegel samen in `dst` (COLOR_FORMAT, TILE×TILE). De tegels moeten geladen zijn. */
  composeInto(p: Program, key: string, dst: GPUTexture): boolean {
    if (!this.syncGuides(p)) return false;
    const enc = this.gpu.device.createCommandEncoder();
    const acc = this.exact(() => this.composeTile(enc, p, key, 0));
    if (!acc) return false;
    this.copyTo(enc, acc, dst);
    this.submit(enc);
    this.releaseAcc(acc);
    return true;
  }

  private copyTo(enc: GPUCommandEncoder, src: Tex, dst: Tex) {
    const bg = this.gpu.device.createBindGroup({ layout: this.gpu.copyToCache.getBindGroupLayout(0), entries: [{ binding: 0, resource: src.createView() }] });
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: dst.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(this.gpu.copyToCache);
    rp.setBindGroup(0, bg);
    rp.draw(3);
    rp.end();
  }

  /** Zorgt dat de cache-tegel up-to-date is; geeft false als tegels nog van schijf komen. */
  private ensureCached(enc: GPUCommandEncoder, p: Program, key: string, lod: number, cacheTag: string): CacheEntry | null {
    const ck = `${cacheTag}|${lod}|${key}`;
    const epoch = this.epoch;
    let e = this.cache.get(ck);
    if (e && e.p === p && e.epoch === epoch) {
      e.lastUse = ++this.clock;
      return e;
    }
    const sigs = opSignatures(p, key, this.ver, this.lutState);
    const same = e ? e.sigs.length === sigs.length && samePrefix(e.sigs, sigs, sigs.length) : false;
    if (e && same) {
      e.lastUse = ++this.clock;
      e.p = p;
      e.epoch = epoch;
      return e;
    }
    // vanaf welke stap is er iets veranderd? Alles daaronder blijft bewaard voor de volgende keer
    let cp = e?.cp ?? null;
    if (cp && (cp.n > sigs.length || !samePrefix(cp.sigs, sigs, cp.n))) cp = null;
    let saveAt = -1;
    if (e) {
      let n = 0;
      while (n < sigs.length && n < e.sigs.length && sigs[n] === e.sigs[n]) n++;
      // tel alleen stappen die hier echt iets tekenen
      let work = 0;
      for (let i = cp?.n ?? 0; i < n; i++) if (sigs[i]) work++;
      if (work > 0 && n < sigs.length) saveAt = n;
    }
    const acc = this.composeTile(enc, p, key, lod, cp, saveAt);
    if (!acc) return e ?? null; // nog aan het laden: oude versie tonen als die er is
    const size = Math.max(1, TILE >> lod);
    if (!e) {
      e = { tex: this.gpu.slot(COLOR_FORMAT, size), sigs, lastUse: 0, p, epoch, cp: null };
      this.cache.set(ck, e);
      this.cacheBytes += size * size * 8;
    }
    if (this.saved) {
      this.dropCp(e);
      const bytes = new Set(this.saved).size * size * size * 16;
      e.cp = { n: saveAt, sigs, stack: this.saved, bytes };
      this.saved = null;
      this.cpBytes += bytes;
      this.cpLater();
    } else if (!cp) this.dropCp(e);
    this.copyTo(enc, acc, e.tex);
    this.releaseAcc(acc);
    e.sigs = sigs;
    e.p = p;
    e.epoch = epoch;
    e.lastUse = ++this.clock;
    return e;
  }

  private dropCp(e: CacheEntry) {
    if (!e.cp) return;
    for (const t of e.cp.stack) this.releaseAcc(t);
    this.cpBytes -= e.cp.bytes;
    e.cp = null;
  }

  /** Verandert er 20 s niets, dan geven we het geheugen van de tussenresultaten terug. */
  private cpLater() {
    if (this.cpTimer) clearTimeout(this.cpTimer);
    this.cpTimer = setTimeout(() => {
      this.cpTimer = null;
      for (const e of this.cache.values()) this.dropCp(e);
      for (const l of this.pool.values()) for (const t of l) t.destroy();
      this.pool.clear();
      this.emptyBin();
    }, 20000);
  }

  /** Is deze cachetegel helemaal bij? */
  private isFresh(e: CacheEntry, p: Program) {
    return e.p === p && e.epoch === this.epoch;
  }

  private trimCache(keep: Set<string>) {
    if (this.cpBytes > this.cpBudget)
      for (const e of [...this.cache.values()].filter((e) => e.cp).sort((a, b) => a.lastUse - b.lastUse)) {
        if (this.cpBytes <= this.cpBudget * 0.8) break;
        this.dropCp(e);
      }
    this.emptyBin();
    if (this.cacheBytes <= this.cacheBudget) return;
    const entries = [...this.cache.entries()].filter(([k]) => !keep.has(k)).sort((a, b) => a[1].lastUse - b[1].lastUse);
    for (const [k, e] of entries) {
      if (this.cacheBytes <= this.cacheBudget * 0.8) break;
      this.dropCp(e);
      e.tex.destroy();
      this.cache.delete(k);
      this.cacheBytes -= e.tex.width * e.tex.height * 8;
    }
  }

  clearCache(tag?: string) {
    for (const [k, e] of this.cache) {
      if (tag && !k.startsWith(tag + '|')) continue;
      this.dropCp(e);
      e.tex.destroy();
      this.cacheBytes -= e.tex.width * e.tex.height * 8;
      this.cache.delete(k);
    }
    this.emptyBin();
  }

  private displayUniforms(space: SpaceId, out: SpaceId, m: number[], checkerPx: number, f32: Float32Array, clip = false, chan = 0) {
    f32.set([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0], 0);
    const c = linearMatrix(space, out);
    f32.set([c[0], c[1], c[2], 0, c[3], c[4], c[5], 0, c[6], c[7], c[8], 0], 8);
    const ti = trcCode(SPACES[space].trc);
    const to = trcCode(SPACES[out].trc);
    f32.set([ti[0], ti[1], clip ? 1 : 0, chan, to[0], to[1], 0, 0], 20);
    f32.set([checkerPx, 0.8, 0.62, 0], 28);
  }

  /**
   * Tekent het document in een canvas. Geeft true terug als alles klaar is,
   * false als er nog tegels laden (dan later opnieuw tekenen). Met `left` komt alleen de linkerkant
   * (zoveel schermpixels) over het beeld dat er al staat.
   */
  private antsScratch: GPUTexture | null = null;

  render(target: GPUTexture, state: DocState, p: Program, t: DisplayTarget, cacheTag: string, ants?: { selection: Selection; phase: number; offset?: [number, number]; quick?: boolean }, left?: number): boolean {
    const outFormat = target.format;
    const { view, width, height, dpr } = t;
    const lod = lodForZoom(view.zoom * dpr);
    const corners = [
      [0, 0],
      [width, 0],
      [0, height],
      [width, height],
    ].map(([x, y]) => screenToDoc(view, width, height, x, y));
    const minX = Math.max(0, Math.min(...corners.map((c) => c[0])));
    const maxX = Math.min(state.width, Math.max(...corners.map((c) => c[0])));
    const minY = Math.max(0, Math.min(...corners.map((c) => c[1])));
    const maxY = Math.min(state.height, Math.max(...corners.map((c) => c[1])));
    const keys: string[] = [];
    if (maxX > minX && maxY > minY) {
      for (let ty = Math.floor(minY / DOC_TILE); ty <= Math.min(tilesY(state) - 1, Math.floor(maxY / DOC_TILE)); ty++)
        for (let tx = Math.floor(minX / DOC_TILE); tx <= Math.min(tilesX(state) - 1, Math.floor(maxX / DOC_TILE)); tx++) keys.push(tileKey(tx, ty));
    }
    const d = this.gpu.device;
    // een grove tussentabel: zo meteen nog eens tekenen met de volledige
    let complete = !this.prepareLuts(p);
    if (!this.syncGuides(p)) complete = false;
    const ready: [string, CacheEntry][] = [];
    const keep = new Set<string>();
    let enc = d.createCommandEncoder();
    for (const k of keys) {
      if (this.ring.slots - this.ring.used < p.ops.length + 4) {
        this.submit(enc);
        enc = d.createCommandEncoder();
      }
      const e = this.ensureCached(enc, p, k, lod, cacheTag);
      if (!e || !this.isFresh(e, p)) complete = false;
      if (e) {
        ready.push([k, e]);
        keep.add(`${cacheTag}|${lod}|${k}`);
      }
    }
    // weergave
    const pipe = this.gpu.displayPipeline(outFormat);
    const c = Math.cos(view.rotation);
    const s = Math.sin(view.rotation);
    const z = view.zoom;
    // document -> CSS-scherm -> clipruimte
    const ax = (2 / width) * z * c;
    const bx = (2 / width) * -z * s;
    const cxv = (2 / width) * (width / 2 - z * (view.cx * c - view.cy * s)) - 1;
    const ay = -(2 / height) * z * s;
    const by = -(2 / height) * z * c;
    const cyv = 1 - (2 / height) * (height / 2 - z * (view.cx * s + view.cy * c));
    const vu = this.ring.alloc();
    this.displayUniforms(state.space, 'displayp3', [ax, bx, cxv, ay, by, cyv], 8 * dpr, vu.f32, !!t.clip, t.chan ?? 0);
    const sampler = view.zoom * dpr >= 1.5 ? this.gpu.nearestSampler : this.gpu.linearSampler;
    const g0 = d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ring.buffer, offset: vu.offset, size: 128 } },
        { binding: 1, resource: sampler },
      ],
    });
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: left === undefined ? 'clear' : 'load', storeOp: 'store', clearValue: [0.105, 0.105, 0.105, 1] }],
    });
    rp.setPipeline(pipe);
    if (left !== undefined) rp.setScissorRect(0, 0, Math.max(1, Math.min(target.width, Math.round(left * dpr))), target.height);
    rp.setBindGroup(0, g0);
    for (const [k, e] of ready) {
      const [tx, ty] = parseKey(k);
      const x = tx * DOC_TILE;
      const y = ty * DOC_TILE;
      const tu = this.ring.alloc();
      tu.f32.set([x, y, Math.min(DOC_TILE, state.width - x), Math.min(DOC_TILE, state.height - y)], 0);
      const g1 = d.createBindGroup({
        layout: pipe.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: { buffer: this.ring.buffer, offset: tu.offset, size: 16 } },
          { binding: 1, resource: e.tex.createView() },
        ],
      });
      rp.setBindGroup(1, g1);
      rp.draw(6);
    }
    rp.end();
    if (ants) {
      if (!this.antsScratch || this.antsScratch.width !== target.width || this.antsScratch.height !== target.height) {
        this.antsScratch?.destroy();
        this.antsScratch = this.gpu.tex(MASK_FORMAT, target.width, target.height);
      }
      const level = Math.min(lod, 9);
      const tiles: { rect: number[]; tex: Tex | null; solid: number; level: number }[] = [];
      const [ox, oy] = ants.offset ?? [0, 0];
      // een verschoven selectie kan uit tegels komen die zelf buiten beeld liggen
      for (const k of ox || oy ? Object.keys(ants.selection.tiles) : keys) {
        const r = ants.selection.tiles[k] ?? (ants.quick ? { solid: 0 } : undefined);
        if (r === undefined) continue;
        const [tx, ty] = parseKey(k);
        const rect = [tx * DOC_TILE + ox, ty * DOC_TILE + oy, Math.min(DOC_TILE, state.width - tx * DOC_TILE), Math.min(DOC_TILE, state.height - ty * DOC_TILE)];
        if (typeof r === 'string') {
          const tex = this.tiles.get(r);
          if (!tex) {
            complete = false;
            continue;
          }
          tiles.push({ rect, tex, solid: 0, level });
        } else tiles.push({ rect, tex: null, solid: r.solid, level });
      }
      MaskOps.for(this.gpu).drawAnts(enc, target, this.antsScratch, [ax, bx, cxv, ay, by, cyv], tiles, ants.phase, 4 * dpr, ants.quick);
    }
    this.submit(enc);
    this.trimCache(keep);
    return complete;
  }

  /** Stelt het hele document samen op volle resolutie en geeft RGBA half float terug. */
  /** Het samengestelde beeld (of een gebied ervan, met x/y een veelvoud van TILE) als RGBA half float. */
  async readComposite(state: DocState, p: Program, onProgress?: (f: number) => void, signal?: AbortSignal, region?: { x: number; y: number; w: number; h: number }): Promise<ArrayBuffer> {
    await this.prepareGuides(p, signal);
    const R = region ?? { x: 0, y: 0, w: state.width, h: state.height };
    const W = R.w;
    const H = R.h;
    const out = new Uint8Array(W * H * 8);
    const keys: string[] = [];
    for (let ty = Math.floor(R.y / TILE); ty * TILE < R.y + R.h; ty++)
      for (let tx = Math.floor(R.x / TILE); tx * TILE < R.x + R.w; tx++) keys.push(tileKey(tx, ty));
    // in kleine groepen: samenstellen, dan alle tegels tegelijk teruglezen (sneller dan één voor één)
    const BATCH = 8;
    const tmps = Array.from({ length: Math.min(BATCH, keys.length) }, () => this.gpu.tex(COLOR_FORMAT, TILE, TILE));
    try {
      for (let i0 = 0; i0 < keys.length; i0 += BATCH) {
        if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        const batch = keys.slice(i0, i0 + BATCH);
        await this.tiles.ensure(batch.flatMap((k) => tilesNeeded(p, k)));
        const enc = this.gpu.device.createCommandEncoder();
        this.exactLuts = true;
        try {
          batch.forEach((k, j) => {
            const acc = this.composeTile(enc, p, k, 0);
            if (!acc) throw new Error('tegel kon niet geladen worden');
            this.copyTo(enc, acc, tmps[j]);
            this.releaseAcc(acc);
          });
        } finally {
          this.exactLuts = false;
        }
        this.submit(enc);
        await Promise.all(
          batch.map(async (k, j) => {
            const [tx, ty] = parseKey(k);
            // het gebied hoeft niet op een tegelgrens te beginnen
            const sx = Math.max(0, R.x - tx * TILE), sy = Math.max(0, R.y - ty * TILE);
            const x0 = tx * TILE + sx - R.x;
            const y0 = ty * TILE + sy - R.y;
            const w = Math.min(TILE - sx, W - x0);
            const h = Math.min(TILE - sy, H - y0);
            const data = new Uint8Array(await this.gpu.readTexture(tmps[j], 8, w, h, sx, sy));
            for (let y = 0; y < h; y++) out.set(data.subarray(y * w * 8, (y + 1) * w * 8), ((y0 + y) * W + x0) * 8);
          }),
        );
        onProgress?.(Math.min(1, (i0 + batch.length) / keys.length));
      }
    } finally {
      for (const t of tmps) t.destroy();
    }
    return out.buffer;
  }

  /** Alleen de dekking van een programma over een gebied (in pixels van detailniveau `lod`, op tegelgrenzen), als half floats. */
  async readAlpha(p: Program, R: { x: number; y: number; w: number; h: number }, lod: number, signal?: AbortSignal): Promise<Uint16Array> {
    await this.prepareGuides(p, signal);
    const ts = TILE >> lod, out = new Uint16Array(R.w * R.h);
    const keys: string[] = [];
    for (let ty = Math.floor(R.y / ts); ty * ts < R.y + R.h; ty++) for (let tx = Math.floor(R.x / ts); tx * ts < R.x + R.w; tx++) keys.push(tileKey(tx, ty));
    for (let i = 0; i < keys.length; i += 8) {
      if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      const batch = keys.slice(i, i + 8);
      await this.tiles.ensure(batch.flatMap((k) => tilesNeeded(p, k)));
      const enc = this.gpu.device.createCommandEncoder();
      const accs = this.exact(() => batch.map((k) => this.composeTile(enc, p, k, lod)));
      this.submit(enc);
      await Promise.all(
        batch.map(async (k, j) => {
          const acc = accs[j];
          if (!acc) throw new Error('tegel kon niet geladen worden');
          const [tx, ty] = parseKey(k);
          const x0 = tx * ts - R.x, y0 = ty * ts - R.y, w = Math.min(ts, R.w - x0), h = Math.min(ts, R.h - y0);
          const px = new Float32Array(await this.gpu.readTexture(acc, 16, w, h));
          this.releaseAcc(acc);
          for (let y = 0; y < h; y++) for (let x = 0, a = y * w * 4 + 3, o = (y0 + y) * R.w + x0; x < w; x++, a += 4) out[o + x] = toHalf(px[a]);
        }),
      );
    }
    return out;
  }

  /** De samengestelde kleur (werkruimte, 32-bit) van één documentpixel, of het gemiddelde van size × size pixels errond. */
  async samplePixel(p: Program, x: number, y: number, size = 1): Promise<[number, number, number, number]> {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    const k = tileKey(tx, ty);
    await this.prepareGuides(p);
    await this.tiles.ensure(tilesNeeded(p, k));
    const enc = this.gpu.device.createCommandEncoder();
    const acc = this.exact(() => this.composeTile(enc, p, k, 0));
    this.submit(enc);
    if (!acc) return [0, 0, 0, 0];
    // het vak schuift op tot het binnen de tegel past
    const at = (v: number) => Math.max(0, Math.min(TILE - size, Math.floor(v) - (size >> 1)));
    const data = new Float32Array(await this.gpu.readTexture(acc, 16, size, size, at(x - tx * TILE), at(y - ty * TILE)));
    this.releaseAcc(acc);
    const s = [0, 0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) s[c] += data[i + c] * data[i + 3];
      s[3] += data[i + 3];
    }
    return s[3] > 0 ? [s[0] / s[3], s[1] / s[3], s[2] / s[3], s[3] / (size * size)] : [0, 0, 0, 0];
  }

  /** Een kleine sRGB-afbeelding (miniatuur) van een programma, met dambord. */
  async thumbnail(state: DocState, p: Program, maxSize: number, cacheTag: string, outSpace: SpaceId = 'srgb'): Promise<ImageData | null> {
    await this.prepareGuides(p);
    const scale = Math.min(maxSize / state.width, maxSize / state.height, 1);
    const w = Math.max(1, Math.round(state.width * scale));
    const h = Math.max(1, Math.round(state.height * scale));
    const lod = lodForZoom(scale);
    const keys: string[] = [];
    for (let ty = 0; ty < tilesY(state); ty++) for (let tx = 0; tx < tilesX(state); tx++) keys.push(tileKey(tx, ty));
    for (let i = 0; i < keys.length; i += 8) await this.tiles.ensure([...new Set(keys.slice(i, i + 8).flatMap((k) => tilesNeeded(p, k)))]);
    const target = this.gpu.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const d = this.gpu.device;
    let enc = d.createCommandEncoder();
    const entries: [string, CacheEntry][] = [];
    for (const k of keys) {
      if (this.ring.slots - this.ring.used < p.ops.length + 8) {
        this.submit(enc);
        enc = d.createCommandEncoder();
      }
      const e = this.ensureCached(enc, p, k, lod, cacheTag);
      if (!e) {
        target.destroy();
        this.submit(enc);
        return null;
      }
      entries.push([k, e]);
    }
    const pipe = this.gpu.displayPipeline('rgba8unorm');
    const vu = this.ring.alloc();
    // document -> clipruimte voor een rechte, passende weergave
    this.displayUniforms(state.space, outSpace, [(2 / w) * scale, 0, -1, 0, -(2 / h) * scale, 1], 4, vu.f32);
    const g0 = d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ring.buffer, offset: vu.offset, size: 128 } },
        { binding: 1, resource: this.gpu.linearSampler },
      ],
    });
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, g0);
    for (const [k, e] of entries) {
      const [tx, ty] = parseKey(k);
      const tu = this.ring.alloc();
      tu.f32.set([tx * TILE, ty * TILE, Math.min(TILE, state.width - tx * TILE), Math.min(TILE, state.height - ty * TILE)], 0);
      rp.setBindGroup(1, d.createBindGroup({ layout: pipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: this.ring.buffer, offset: tu.offset, size: 16 } }, { binding: 1, resource: e.tex.createView() }] }));
      rp.draw(6);
    }
    rp.end();
    this.submit(enc);
    const data = await this.gpu.readTexture(target, 4);
    target.destroy();
    return new ImageData(new Uint8ClampedArray(data), w, h);
  }

  destroy() {
    if (this.cpTimer) clearTimeout(this.cpTimer);
    if (this.poolTimer) clearTimeout(this.poolTimer);
    this.antsScratch?.destroy();
    this.clearCache();
    for (const v of this.luts.values()) v.tex.destroy();
    this.luts.clear();
    this.gone = true;
    for (const m of [this.aux, this.guides]) {
      for (const v of m.values()) v.tex.destroy();
      m.clear();
    }
    for (const list of this.pool.values()) for (const t of list) t.destroy();
    this.pool.clear();
  }
}
