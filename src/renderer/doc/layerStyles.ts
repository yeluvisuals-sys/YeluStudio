// Laagstijlen: slagschaduw, schaduw binnen, gloed buiten/binnen, schuine kant en reliëf,
// kleur- en verloopbedekking en lijn. De effecten worden uit de vorm (alfa) van de laag berekend
// en als extra tegels onder, in (uitgeknipt) en boven de laag getekend. Ze staan niet in de
// geschiedenis: alleen de instellingen. Na elke wijziging van de laag worden ze opnieuw berekend.
import type { DocSession } from './session';
import { TILE, find, walk, type FxBevel, type FxGlow, type FxGradient, type FxOverlay, type FxShadow, type FxStroke, type Layer, type LayerStyle, type Mask, type PixelLayer, type TileRef } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { computeFx, effectPad, effectsOf, halfTable, type FxInput, type FxKey, type FxSink } from '../../core/fxCompute';
import { gatherAlpha, regionAround, type Region } from './region';
import { builtinPattern } from '../../core/pattern';
import { MaskStore } from './maskStore';

export { MULTI_FX, blurAlpha, distance2, effectsOf, isMulti, type FxKey } from '../../core/fxCompute';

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

export const FX_DEFAULTS: Required<Omit<LayerStyle, 'more'>> = {
  satin: { enabled: true, color: '#000000', opacity: 0.5, blend: 'multiply', angle: 20, distance: 11, size: 14, invert: true, contour: 'gaussian' },
  patternOverlay: { enabled: true, pattern: builtinPattern('dots'), opacity: 1, blend: 'normal', scale: 100, angle: 0 },
  dropShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 12, spread: 0, size: 16, contour: 'linear' },
  innerShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 6, spread: 0, size: 10, contour: 'linear' },
  outerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 20, contour: 'linear' },
  innerGlow: { enabled: true, color: '#fff3b0', opacity: 0.75, blend: 'screen', spread: 0, size: 14, contour: 'linear' },
  bevel: { enabled: true, size: 10, depth: 100, angle: 120, altitude: 30, soften: 0, highlight: 0.75, shadow: 0.75, down: false, kind: 'inner', technique: 'smooth', hiColor: '#ffffff', loColor: '#000000', contour: 'linear' },
  colorOverlay: { enabled: true, color: '#ff0000', opacity: 1, blend: 'normal' },
  gradientOverlay: { enabled: true, from: '#000000', to: '#ffffff', opacity: 1, blend: 'normal', angle: 90, reverse: false, shape: 'linear', scale: 100, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }] },
  stroke: { enabled: true, color: '#000000', opacity: 1, blend: 'normal', size: 3, position: 'outside' },
};

export function hasEffects(s: LayerStyle | undefined): boolean {
  return effectCount(s) > 0;
}

/** Alleen wat aan staat; undefined als er niets overblijft. */
export function cleanStyle(s: LayerStyle): LayerStyle | undefined {
  const out: Record<string, unknown> = {};
  const more: Record<string, unknown> = {};
  for (const { id } of FX_LIST) {
    const [first, ...rest] = effectsOf(s, id);
    if (first) out[id] = first;
    if (rest.length) more[id] = rest;
  }
  if (Object.keys(more).length) out.more = more;
  return Object.keys(out).length ? (out as LayerStyle) : undefined;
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
function part(owner: PixelLayer, name: string, tiles: Record<string, TileRef>, blend: BlendMode, opacity: number): PixelLayer {
  return { id: `${owner.id}~fx~${name}~${++partSeq}`, kind: 'pixel', name, visible: true, opacity, blend, clipped: false, mask: null, tiles };
}

// ---------- rekendraad ----------

let worker: Worker | null = null;
let workerIdle: ReturnType<typeof setTimeout> | null = null;
let line: Promise<unknown> = Promise.resolve();

/** Rekent in de rekendraad (één opdracht tegelijk). Stoppen kan altijd: de draad wordt dan vervangen. */
function runFx(o: FxInput, sink: FxSink, signal?: AbortSignal): Promise<void> {
  const job = () =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Geannuleerd', 'AbortError'));
      if (typeof Worker === 'undefined') {
        computeFx(o, sink);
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
        if (m.k === 'part') sink.part(m.where, m.name, m.blend, m.opacity);
        else if (m.k === 'tile') sink.tile(m.key, m.t);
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
const fxRegion = (d: DocSession, l: PixelLayer) => regionAround(d.history.current, Object.keys(l.tiles), effectPad(l.style!));

/** Berekent alle effecten van een laag; met `lod` > 0 een verkleinde versie voor het scherm. */
export async function renderEffects(d: DocSession, l: PixelLayer, style: LayerStyle, lod = 0, signal?: AbortSignal): Promise<FxRender> {
  const st = d.history.current;
  const shaped = (l.fillOpacity ?? 1) < 1;
  const res: FxRender = { below: [], inner: [], above: [], shaped, sig: '' };
  const full = fxRegion(d, l);
  if (!full) return res;
  if (full.w * full.h > 120e6) throw new Error('Deze laag is te groot voor laagstijlen.');
  const k = 2 ** lod;
  const R = { x: full.x / k, y: full.y / k, w: Math.ceil(full.w / k), h: Math.ceil(full.h / k) };
  const alpha = await gatherAlpha(d, l.tiles, R, lod, signal);
  const cov = await d.fx.masks.coverage(l, R, halfTable(), lod);
  let cur: PixelLayer | null = null;
  try {
    await runFx(
      { alpha, cov, R, lod, doc: { width: st.width, height: st.height }, space: st.space, style, keys: Object.keys(l.tiles), shaped },
      {
        part: (where, name, blend, opacity) => res[where].push((cur = part(l, name, {}, blend, opacity))),
        tile: (key, t) => void (cur!.tiles[key] = t instanceof Uint16Array ? d.tiles.upload('color', t, 0, (TILE >> lod) * 8, TILE >> lod, TILE >> lod, lod) : t),
      },
      signal,
    );
  } catch (e) {
    d.tiles.release(tileIdsOf(res));
    throw e;
  }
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
  private queue = new Map<string, PixelLayer>();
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

  private keyOf(l: PixelLayer) {
    return `${this.d.history.current.space}|${(l.fillOpacity ?? 1) < 1}|${JSON.stringify(l.style)}`;
  }
  private fresh(e: Entry | undefined, l: PixelLayer) {
    return !!e && e.key === this.keyOf(l) && e.tiles === l.tiles && e.mask === l.mask && e.vector === (l.vectorMask ?? null);
  }

  /** De effecten voor de compositie (eventueel nog van een vorige versie terwijl de nieuwe berekend wordt). */
  get = (l: PixelLayer): FxRender | null => {
    if (!hasEffects(l.style)) return null;
    const e = this.cache.get(l.id);
    // tijdens het schilderen op een masker wachten de effecten tot de streek klaar is
    if (!this.fresh(e, l) && !(e && e.tiles === l.tiles && this.d.painting)) this.request(l);
    return e?.out ?? null;
  };

  private request(l: PixelLayer) {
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

  private store(l: PixelLayer, key: string, out: FxRender, rough: boolean) {
    const old = this.cache.get(l.id);
    this.cache.set(l.id, { key, tiles: l.tiles, mask: l.mask, vector: l.vectorMask ?? null, out, rough });
    if (old) this.d.tiles.release(tileIdsOf(old.out));
    this.version++;
    this.d.emit();
  }

  private async run() {
    await Promise.resolve();
    /** lagen die alleen nog een verkleinde versie hebben */
    const later = new Map<string, PixelLayer>();
    while (this.queue.size || later.size) {
      const quick = this.queue.size > 0;
      const [id, l] = (quick ? this.queue : later).entries().next().value as [string, PixelLayer];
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
        if (this.d.closed || cur?.kind !== 'pixel' || cur.tiles !== l.tiles) continue;
        console.error(err);
        this.d.onError?.(err instanceof Error ? err.message : String(err));
        this.cache.set(id, { key, tiles: l.tiles, mask: l.mask, vector: l.vectorMask ?? null, out: { below: [], inner: [], above: [], sig: 'fout' }, rough: false });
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
      walk(layers, (l) => {
        if (l.kind !== 'pixel' || !hasEffects(l.style)) return;
        this.get(l);
        const e = this.cache.get(l.id);
        if (e?.rough && !this.running) this.request(l);
      });
      while (this.running) await this.running;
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

export function defaultEffect<K extends FxKey>(k: K): NonNullable<LayerStyle[K]> {
  return structuredClone(FX_DEFAULTS[k]) as NonNullable<LayerStyle[K]>;
}

export type { FxShadow, FxGlow, FxStroke, FxOverlay, FxGradient, FxBevel };
