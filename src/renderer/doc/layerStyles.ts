// Laagstijlen: slagschaduw, schaduw binnen, gloed buiten/binnen, schuine kant en reliëf,
// kleur- en verloopbedekking en lijn. De effecten worden uit de vorm (alfa) van de laag berekend
// en als extra tegels onder, in (uitgeknipt) en boven de laag getekend. Ze staan niet in de
// geschiedenis: alleen de instellingen. Na elke wijziging van de laag worden ze opnieuw berekend.
import type { DocSession } from './session';
import { TILE, find, tileKey, walk, type FxBevel, type FxGlow, type FxGradient, type FxOverlay, type FxShadow, type FxStroke, type Layer, type LayerStyle, type Mask, type PixelLayer, type TileRef } from '../../core/document';
import { isFill } from '../../core/adjust';
import { compile } from '../gpu/compositor';
import type { BlendMode } from '../../core/blend';
import type { GradientStop } from '../../core/gradient';
import { computeFx, effectPad, effectsOf, halfTable, isMulti, type FxInput, type FxKey, type FxSink, type FxWhere } from '../../core/fxCompute';
import { gatherAlpha, regionAround, type Region } from './region';
import { builtinPattern } from '../../core/pattern';
import { MaskStore } from './maskStore';

export { MULTI_FX, blurAlpha, distance2, effectsOf, isMulti, signedDistance, tent, type FxKey } from '../../core/fxCompute';

export const FX_LIST: { id: FxKey; nl: string; en: string }[] = [
  { id: 'bevel', nl: 'Schuine kant en reliëf', en: 'Bevel & Emboss' },
  { id: 'stroke', nl: 'Lijn', en: 'Stroke' },
  { id: 'innerShadow', nl: 'Schaduw binnen', en: 'Inner Shadow' },
  { id: 'innerGlow', nl: 'Gloed binnen', en: 'Inner Glow' },
  { id: 'satin', nl: 'Satijn', en: 'Satin' },
  { id: 'colorOverlay', nl: 'Kleurbedekking', en: 'Color Overlay' },
  { id: 'gradientOverlay', nl: 'Verloopbedekking', en: 'Gradient Overlay' },
  { id: 'patternOverlay', nl: 'Patroonbedekking', en: 'Pattern Overlay' },
  { id: 'outerGlow', nl: 'Gloed buiten', en: 'Outer Glow' },
  { id: 'dropShadow', nl: 'Slagschaduw', en: 'Drop Shadow' },
];

const BW: GradientStop[] = [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }];
export const FX_DEFAULTS: Required<Omit<LayerStyle, 'more' | 'off'>> = {
  satin: { enabled: true, color: '#000000', opacity: 0.5, blend: 'multiply', angle: 20, distance: 11, size: 14, invert: true, contour: 'gaussian', aa: true },
  patternOverlay: { enabled: true, pattern: builtinPattern('dots'), opacity: 1, blend: 'normal', scale: 100, angle: 0, link: true, x: 0, y: 0 },
  dropShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, global: true, distance: 12, spread: 0, size: 16, contour: 'linear', aa: false, noise: 0, knock: true },
  innerShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, global: true, distance: 6, spread: 0, size: 10, contour: 'linear', aa: false, noise: 0 },
  outerGlow: { enabled: true, color: '#fff3b0', opacity: 0.6, blend: 'screen', spread: 0, size: 20, contour: 'linear', aa: false, noise: 0, technique: 'softer', range: 0.5, jitter: 0 },
  innerGlow: { enabled: true, color: '#fff3b0', opacity: 0.6, blend: 'screen', spread: 0, size: 14, contour: 'linear', aa: false, noise: 0, technique: 'softer', source: 'edge', range: 0.5, jitter: 0 },
  bevel: { enabled: true, size: 10, depth: 100, angle: 120, altitude: 30, global: true, soften: 0, highlight: 0.75, shadow: 0.75, down: false, kind: 'inner', technique: 'smooth', hiColor: '#ffffff', loColor: '#000000', hiBlend: 'screen', loBlend: 'multiply', gloss: 'linear', glossAa: false, contour: 'linear', contourOn: false, contourAa: false, range: 0.5, texture: { on: false, pattern: builtinPattern('canvas'), scale: 100, depth: 100, invert: false, link: true, x: 0, y: 0 } },
  colorOverlay: { enabled: true, color: '#ff0000', opacity: 1, blend: 'normal' },
  gradientOverlay: { enabled: true, from: '#000000', to: '#ffffff', opacity: 1, blend: 'normal', angle: 90, reverse: false, shape: 'linear', scale: 100, stops: BW, smooth: 1, x: 0, y: 0, align: true, dither: false },
  stroke: { enabled: true, color: '#000000', opacity: 1, blend: 'normal', size: 3, position: 'outside', fill: 'color', gradient: { stops: BW, smooth: 1, shape: 'linear', angle: 90, scale: 100, reverse: false, align: true, x: 0, y: 0, dither: false }, pattern: { pattern: builtinPattern('dots'), scale: 100, angle: 0, link: true, x: 0, y: 0 } },
};

export function hasEffects(s: LayerStyle | undefined): boolean {
  return effectCount(s) > 0;
}

/**
 * Een stijl opschonen: alleen wat aan staat, of met `keep` ook wat uitgezet is maar ingesteld blijft
 * (het oog in het lagenpaneel). undefined als er niets overblijft.
 */
export function cleanStyle(s: LayerStyle, keep = false): LayerStyle | undefined {
  const out: Record<string, unknown> = {};
  const more: Record<string, unknown> = {};
  for (const { id } of FX_LIST) {
    const all = [s[id], ...(isMulti(id) ? (s.more?.[id] ?? []) : [])] as ({ enabled: boolean } | undefined)[];
    const [first, ...rest] = all.filter((e) => e && (keep || e.enabled));
    if (first) out[id] = first;
    if (rest.length) more[id] = rest;
  }
  if (Object.keys(more).length) out.more = more;
  if (!Object.keys(out).length) return undefined;
  if (s.off && keep) out.off = true;
  return out as LayerStyle;
}

export function effectCount(s: LayerStyle | undefined) {
  return s ? FX_LIST.reduce((n, f) => n + effectsOf(s, f.id).length, 0) : 0;
}

/** Een effect als extra laag (alleen voor de compositie). */
export interface FxPart {
  layer: PixelLayer;
}
export interface FxRender {
  below: PixelLayer[];
  inner: PixelLayer[];
  above: PixelLayer[];
  /** effecten zijn zelf op de vorm geknipt (nodig als de vuldekking lager dan 100 % is) */
  shaped?: boolean;
  sig: string;
}

// ---------- rekenwerk ----------

let partSeq = 0;
function part(owner: Layer, name: string, tiles: Record<string, TileRef>, blend: BlendMode, opacity: number): PixelLayer {
  return { id: `${owner.id}~fx~${name}~${++partSeq}`, kind: 'pixel', name, visible: true, opacity, blend, clipped: false, mask: null, tiles };
}

// ---------- rekendraad ----------

let worker: Worker | null = null;
let workerIdle: ReturnType<typeof setTimeout> | null = null;
let line: Promise<unknown> = Promise.resolve();

/** Waar de uitkomst heen gaat; `n` is het nummer van het onderdeel (van onder naar boven per plaats). */
interface FxOut {
  part(n: number, ...a: Parameters<FxSink['part']>): void;
  tile(n: number, ...a: Parameters<FxSink['tile']>): void;
}

/** Rekent in de rekendraad (één opdracht tegelijk). Stoppen kan altijd: de draad wordt dan vervangen. */
function runFx(o: FxInput, sink: FxOut, signal?: AbortSignal): Promise<void> {
  const job = () =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Geannuleerd', 'AbortError'));
      if (typeof Worker === 'undefined') {
        let n = -1;
        computeFx(o, { part: (...a) => sink.part(++n, ...a), tile: (...a) => sink.tile(n, ...a) });
        return resolve();
      }
      worker ??= new Worker(new URL('./fx.worker.ts', import.meta.url), { type: 'module' });
      const w = worker;
      if (workerIdle) clearTimeout(workerIdle);
      const end = (err?: Error, drop = false) => {
        w.onmessage = w.onerror = null;
        signal?.removeEventListener('abort', stop);
        if (drop) {
          w.terminate();
          if (worker === w) worker = null;
        } else {
          // even niets te doen: de draad houdt na een grote foto honderden megabytes vast
          workerIdle = setTimeout(() => {
            w.terminate();
            if (worker === w) worker = null;
          }, 1500);
        }
        if (err) reject(err);
        else resolve();
      };
      const stop = () => end(new DOMException('Geannuleerd', 'AbortError'), true);
      signal?.addEventListener('abort', stop);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.k === 'part') sink.part(m.n, m.where, m.name, m.blend, m.opacity);
        else if (m.k === 'tile') sink.tile(m.n, m.key, m.t);
        else end(m.k === 'fout' ? new Error(m.message) : undefined);
      };
      w.onerror = (e) => end(new Error(e.message || 'de laagstijl kon niet berekend worden'), true);
      w.postMessage(o, [o.alpha.buffer, ...(o.cov ? [o.cov.buffer] : [])]);
    });
  const p = line.then(job, job);
  line = p.catch(() => undefined);
  return p;
}

/** Detailniveau waarop het gebied hoogstens `max` pixels telt. */
function lodFor(R: Region, max: number) {
  let lod = 0;
  while (lod < 5 && (R.w * R.h) / 4 ** lod > max) lod++;
  return lod;
}
/** Kan deze laag een laagstijl hebben? Pixel- en vullagen en gewone groepen. */
export const canStyle = (l: Layer | null | undefined): l is Layer => !!l && (l.kind === 'pixel' || (l.kind === 'group' && !l.artboard) || (l.kind === 'adjust' && isFill(l.adjust)));

/** Tellen de effecten binnen de laag los van de laag zelf mee? Dan zijn ze zelf op de vorm geknipt. */
const isShaped = (l: Layer) => (l.fillOpacity ?? 1) < 1 || (!l.fxGroup && l.blend !== 'normal' && l.blend !== 'passThrough');

/** Wat bepaalt of de inhoud van de laag veranderd is. */
const contentOf = (l: Layer): object => (l.kind === 'pixel' ? l.tiles : l.kind === 'group' ? l.children : l.adjust);

/** Tegels waar de laag (of de inhoud van de groep) iets toont. */
function tileKeys(d: DocSession, l: Layer): string[] {
  if (l.kind === 'pixel') return Object.keys(l.tiles);
  const st = d.history.current, out = new Set<string>();
  const all = () => {
    for (let ty = 0; ty * TILE < st.height; ty++) for (let tx = 0; tx * TILE < st.width; tx++) out.add(tileKey(tx, ty));
  };
  if (l.kind === 'adjust') all();
  else
    walk(l.children, (c) => {
      if (!c.visible) return;
      if (c.kind === 'adjust') isFill(c.adjust) && all();
      else {
        if (c.kind === 'pixel') for (const k of Object.keys(c.tiles)) out.add(k);
        const fx = hasEffects(c.style) ? d.fx.peek(c.id) : null;
        for (const p of fx ? [...fx.below, ...fx.inner, ...fx.above] : []) for (const k of Object.keys(p.tiles)) out.add(k);
      }
    });
  return [...out];
}

/** De dekking van de laag, zonder eigen masker, dekking of effecten. */
async function alphaOf(d: DocSession, l: Layer, R: Region, lod: number, signal?: AbortSignal): Promise<Uint16Array> {
  if (l.kind === 'pixel') return gatherAlpha(d, l.tiles, R, lod, signal);
  if (l.kind === 'adjust' && l.adjust.type === 'fillColor') return new Uint16Array(R.w * R.h).fill(0x3c00);
  const st = d.history.current;
  const bare = { ...l, visible: true, opacity: 1, fillOpacity: 1, blend: 'normal', clipped: false, mask: null, vectorMask: undefined, blendIf: undefined, style: undefined } as Layer;
  if (l.kind === 'group') await d.fx.masks.ensure(l.children);
  return d.compositor.readAlpha(compile({ ...st, layers: [bare] }, { fx: d.fx }), R, lod, signal);
}

/** De vorm van een laag als getallen 0..1, zo nodig verkleind tot hoogstens `max` pixels; null = leeg. */
export async function layerAlpha(d: DocSession, l: Layer, max: number, signal?: AbortSignal): Promise<{ a: Float32Array; R: Region; lod: number } | null> {
  const full = regionAround(d.history.current, tileKeys(d, l), 0);
  if (!full) return null;
  const lod = lodFor(full, max), k = 2 ** lod;
  const R = { x: full.x / k, y: full.y / k, w: Math.ceil(full.w / k), h: Math.ceil(full.h / k) };
  const raw = await alphaOf(d, l, R, lod, signal), cov = await d.fx.masks.coverage(l, R, halfTable(), lod), H = halfTable();
  const a = Float32Array.from(raw, (v) => Math.min(1, Math.max(0, H[v])));
  let any = false;
  for (let i = 0; i < a.length; i++) {
    if (cov) a[i] *= cov[i];
    if (a[i] >= 0.5) any = true;
  }
  return any ? { a, R, lod } : null;
}

const fxRegion = (d: DocSession, l: Layer) => regionAround(d.history.current, tileKeys(d, l), effectPad(l.style!));

/** Berekent alle effecten van een laag; met `lod` > 0 een verkleinde versie voor het scherm. */
export async function renderEffects(d: DocSession, l: Layer, style: LayerStyle, lod = 0, signal?: AbortSignal): Promise<FxRender> {
  const st = d.history.current;
  const shaped = isShaped(l);
  const res: FxRender = { below: [], inner: [], above: [], shaped, sig: '' };
  const full = fxRegion(d, l);
  if (!full) return res;
  if (full.w * full.h > 120e6) throw new Error('Deze laag is te groot voor laagstijlen.');
  const k = 2 ** lod;
  const R = { x: full.x / k, y: full.y / k, w: Math.ceil(full.w / k), h: Math.ceil(full.h / k) };
  const alpha = await alphaOf(d, l, R, lod, signal);
  const cov = await d.fx.masks.coverage(l, R, halfTable(), lod);
  // de stukken komen door elkaar binnen: per onderdeel verzamelen, en op het einde in volgorde zetten
  const parts: { where: FxWhere; layer: PixelLayer }[] = [];
  try {
    await runFx(
      { alpha, cov, R, lod, doc: { width: st.width, height: st.height }, space: st.space, style, keys: tileKeys(d, l), shaped },
      {
        part: (n, where, name, blend, opacity) => void (parts[n] = { where, layer: part(l, name, {}, blend, opacity) }),
        tile: (n, key, t) => void (parts[n].layer.tiles[key] = t instanceof Uint16Array ? d.tiles.upload('color', t, 0, (TILE >> lod) * 8, TILE >> lod, TILE >> lod, lod) : t),
      },
      signal,
    );
  } catch (e) {
    d.tiles.release(parts.flatMap((p) => Object.values(p.layer.tiles).filter((t): t is string => typeof t === 'string')));
    throw e;
  }
  for (const p of parts) res[p.where].push(p.layer);
  d.tiles.flushMips();
  res.sig = [...res.below, ...res.inner, ...res.above].map((p) => p.id).join(',');
  return res;
}

// ---------- cache per document ----------

interface Entry {
  key: string;
  tiles: object;
  mask: object | null;
  vector: object | null;
  out: FxRender;
  /** nog een verkleinde versie; de volledige volgt als er even niets verandert */
  rough: boolean;
}

/** Zoveel pixels rekent de snelle versie hoogstens (een kwart seconde of minder). */
const QUICK_PX = 1.2e6;
/** Zo lang moet het stil zijn voor de volledige versie begint (ms). */
const REST = 300;

const tileIdsOf = (r: FxRender) => [...r.below, ...r.inner, ...r.above].flatMap((p) => Object.values(p.tiles).filter((t): t is string => typeof t === 'string'));

/** Effecten van alle lagen van één document; berekent ze op de achtergrond opnieuw als een laag verandert. */
export class FxStore {
  version = 0;
  private cache = new Map<string, Entry>();
  private queue = new Map<string, Layer>();
  private running: Promise<void> | null = null;
  /** de volledige berekening die nu loopt, of de pauze ervoor */
  private full: { id: string; ctl: AbortController } | null = null;
  /** exporteren en opslaan wachten niet op de pauze en slaan de snelle versie over */
  private hurry = 0;
  private wake: (() => void) | null = null;
  readonly masks: MaskStore;
  constructor(private d: DocSession) {
    this.masks = new MaskStore(d, () => {
      this.version++;
      d.emit();
    });
  }
  mask = (l: Layer): Mask | null => this.masks.mask(l);
  vector = (l: Layer): Mask | null => this.masks.vector(l);

  /** Voor voorbeelden en gebieden: wat er nu is, zonder iets aan te vragen. */
  peek(id: string): FxRender | null {
    return this.cache.get(id)?.out ?? null;
  }

  private ids = new WeakMap<object, number>();
  private idSeq = 0;
  private oid(o: object | null) {
    if (!o) return 0;
    let n = this.ids.get(o);
    if (!n) this.ids.set(o, (n = ++this.idSeq));
    return n;
  }
  private styleKeys = new WeakMap<LayerStyle, string>();
  private keyOf(l: Layer) {
    let s = this.styleKeys.get(l.style!);
    if (!s) this.styleKeys.set(l.style!, (s = JSON.stringify(l.style)));
    let key = `${this.d.history.current.space}|${isShaped(l)}|${s}`;
    // een groep hangt ook af van de effecten en maskers van de lagen erin
    if (l.kind === 'group')
      walk(l.children, (c) => {
        if (c.visible && hasEffects(c.style)) key += `|${c.id}:${this.cache.get(c.id)?.out.sig ?? ''}`;
        if (c.visible && (c.mask?.feather || c.vectorMask)) key += `|${this.oid(this.masks.mask(c))},${this.oid(this.masks.vector(c))}`;
      });
    return key;
  }
  private fresh(e: Entry | undefined, l: Layer) {
    return !!e && e.key === this.keyOf(l) && e.tiles === contentOf(l) && e.mask === l.mask && e.vector === (l.vectorMask ?? null);
  }

  /** De effecten voor de compositie (eventueel nog van een vorige versie terwijl de nieuwe berekend wordt). */
  get = (l: Layer): FxRender | null => {
    if (!hasEffects(l.style) || !canStyle(l)) return null;
    const e = this.cache.get(l.id);
    // tijdens het schilderen op een masker wachten de effecten tot de streek klaar is
    if (!this.fresh(e, l) && !(e && e.tiles === contentOf(l) && this.d.painting)) this.request(l);
    return e?.out ?? null;
  };

  private request(l: Layer) {
    this.queue.set(l.id, l);
    // iets nieuws voor dezelfde laag: de volledige versie van het vorige is niet meer nodig
    if (this.full?.id === l.id) this.full.ctl.abort();
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
  }

  /** Pauze tot er niets meer verandert; `ensure` breekt ze meteen af. */
  private rest(signal: AbortSignal) {
    if (this.hurry) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.wake = null;
        resolve();
      };
      const t = setTimeout(done, REST);
      this.wake = done;
      signal.addEventListener('abort', done, { once: true });
    });
  }

  private store(l: Layer, key: string, out: FxRender, rough: boolean) {
    const old = this.cache.get(l.id);
    this.cache.set(l.id, { key, tiles: contentOf(l), mask: l.mask, vector: l.vectorMask ?? null, out, rough });
    if (old) this.d.tiles.release(tileIdsOf(old.out));
    this.version++;
    this.d.emit();
  }

  private async run() {
    await Promise.resolve();
    /** lagen die alleen nog een verkleinde versie hebben */
    const later = new Map<string, Layer>();
    while (this.queue.size || later.size) {
      const quick = this.queue.size > 0;
      const [id, l] = (quick ? this.queue : later).entries().next().value as [string, Layer];
      (quick ? this.queue : later).delete(id);
      if (quick) later.delete(id);
      const key = this.keyOf(l);
      const e = this.cache.get(id);
      if (this.fresh(e, l) && (!e!.rough || quick)) {
        if (e!.rough) later.set(id, l);
        continue;
      }
      const R = fxRegion(this.d, l);
      const lod = R && quick && !this.hurry ? lodFor(R, QUICK_PX) : 0;
      const ctl = new AbortController();
      try {
        if (lod === 0 && !quick) {
          this.full = { id, ctl };
          await this.rest(ctl.signal);
          if (this.queue.size && !ctl.signal.aborted) {
            // een andere laag gaat voor
            later.set(id, l);
            continue;
          }
          // een kleine laag is snel klaar: die laten uitlopen, anders zie je tijdens het schuiven niets
        } else if (lod === 0 && R && R.w * R.h > QUICK_PX) this.full = { id, ctl };
        if (ctl.signal.aborted) continue;
        this.store(l, key, await renderEffects(this.d, l, l.style!, lod, ctl.signal), lod > 0);
        if (lod > 0) later.set(id, l);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') continue;
        // intussen gesloten of de laag is al vervangen: dit resultaat is niet meer nodig
        const cur = find(this.d.state.layers, id)?.layer;
        if (this.d.closed || !cur || contentOf(cur) !== contentOf(l)) continue;
        console.error(err);
        this.d.onError?.(err instanceof Error ? err.message : String(err));
        this.cache.set(id, { key, tiles: contentOf(l), mask: l.mask, vector: l.vectorMask ?? null, out: { below: [], inner: [], above: [], sig: 'fout' }, rough: false });
      } finally {
        this.full = null;
      }
      if (this.d.closed) return;
    }
  }

  /** Wacht tot de effecten van alle lagen van deze toestand klaar zijn (voor exporteren). */
  async ensure(layers: Layer[]) {
    await this.masks.ensure(layers);
    this.hurry++;
    try {
      this.wake?.();
      // een groep wacht op de effecten van de lagen erin, dus een paar rondes
      for (let i = 0; i < 6; i++) {
        const todo: Layer[] = [];
        walk(layers, (l) => {
          if (!hasEffects(l.style) || !canStyle(l)) return;
          this.get(l);
          const e = this.cache.get(l.id);
          if (e?.rough) todo.push(l);
        });
        if (!this.running && !todo.length) break;
        if (!this.running) for (const l of todo) this.request(l);
        while (this.running) await this.running;
      }
    } finally {
      this.hurry--;
    }
  }

  dispose() {
    this.full?.ctl.abort();
    this.queue.clear();
    this.masks.dispose();
    for (const e of this.cache.values()) this.d.tiles.release(tileIdsOf(e.out));
    this.cache.clear();
  }
}

/** Eigen beginwaarden (Standaard maken), per effect. */
export interface OwnDefault { k: FxKey; v: Record<string, unknown> }
let own: OwnDefault[] = [];
export const ownDefaults = () => own;
export const setOwnDefaults = (list: OwnDefault[]) => void (own = list.filter((d) => d?.k in FX_DEFAULTS && d.v && typeof d.v === 'object'));

export function defaultEffect<K extends FxKey>(k: K, factory = false): NonNullable<LayerStyle[K]> {
  return structuredClone({ ...FX_DEFAULTS[k], ...(factory ? {} : own.find((d) => d.k === k)?.v), enabled: true }) as NonNullable<LayerStyle[K]>;
}

export type { FxShadow, FxGlow, FxStroke, FxOverlay, FxGradient, FxBevel };
