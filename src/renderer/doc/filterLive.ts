// Filters live tonen. Het voorbeeld rekent alleen wat op het scherm staat, op de fijnheid van het
// scherm: dat zijn altijd een paar megapixels, hoe groot de foto ook is. De volle foto volgt bij Toepassen.
import { gatherSpec } from '../gpu/filterSpec';
import type { DocSession } from './session';
import { TILE, find, tileKey, type PixelLayer, type SmartFilter, type SmartObject, type TileRef } from '../../core/document';
import { lodForZoom, visibleRect } from '../../core/viewport';
import { scaleFilter } from '../../core/filterScale';
import { gatherColor, gatherMask, scatterColor, type Region } from './region';
import { filterHalo, filteredLayer, mixFilter, renderSmart, runFilter, smartFrame, type FilterCall, type FilterParams, type Pixels } from './filterOps';

/** Zoveel pixels mag een voorbeeld hoogstens zijn; daarboven wordt het grover. */
const MAX_PX = 4.5e6;
/** Zo snel moet er tijdens het schuiven iets te zien zijn (ms); een zwaar filter begint daarom grover. */
const QUICK = 180;
/** gemeten rekentijd per filter, in ms per pixel */
const cost = new Map<string, number>();
/** Zo lang mag een oud voorbeeld nog doorrekenen als er al nieuwe instellingen zijn. */
const PATIENCE = 250;

export interface LiveJob {
  /** sleutel van de instellingen */
  key: string;
  params: FilterParams;
  meta: Pick<SmartFilter, 'spec' | 'values'>;
  name: string;
  /** bestaand slim filter dat aangepast wordt */
  filterId?: string;
}

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError';
const stop = (s: AbortSignal) => {
  if (s.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

export class FilterLive {
  private want: LiveJob | null = null;
  private running: { job: LiveJob; ctl: AbortController; /** begin van het rekenwerk; 0 = nog aan het lezen, dat mag altijd af */ since: number; full: boolean; px?: number } | null = null;
  private shown: { key: string; view: string; tiles: Record<string, TileRef>; done: Set<string> } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watch: ReturnType<typeof setInterval>;
  /** het beeld onder het filter, per fijnheid en stuk (grof en fijn wisselen elkaar af) */
  private srcs = new Map<string, { px: Uint16Array; mask: Uint16Array | null }>();
  /** beeld vóór het aangepaste slimme filter */
  private before: Promise<Record<string, TileRef>> | null = null;
  private beforeIds: string[] = [];
  private closed = false;
  /** het volledige resultaat, als dat al berekend is */
  full: { key: string; patch: Partial<PixelLayer> } | null = null;

  constructor(private d: DocSession, private layerId: string, private on: { busy(b: boolean): void; error(e: string | null): void }) {
    // schuiven of zoomen: het stuk dat in beeld komt ook tonen
    this.watch = setInterval(() => {
      if (this.want && this.shown && !this.running && !this.timer && this.shown.view !== this.viewKey()) this.next();
    }, 100);
  }

  private call: FilterCall = (op, p, px) => this.d.api.previewOp(op, p, px);

  private layer(): PixelLayer {
    const l = find(this.d.history.current.layers, this.layerId)?.layer;
    if (l?.kind !== 'pixel') throw new Error('De laag bestaat niet meer.');
    return l;
  }

  private viewKey() {
    const v = this.d.view, p = this.d.viewport;
    return [v.zoom, v.rotation, Math.round(v.cx), Math.round(v.cy), p.w, p.h].join();
  }

  /** Toont deze instellingen zo snel mogelijk; een vorige vraag telt niet meer. */
  show(job: LiveJob) {
    if (this.closed) return;
    this.want = job;
    const r = this.running;
    // loopt er al een aftelling voor het oude voorbeeld, dan blijft die lopen
    if (r && !r.full && this.timer) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!r) return this.next();
    if (r.job.key === job.key) return;
    // een kort voorbeeld mag af (dan blijft het beeld bewegen), zwaar werk stopt
    if (r.full) return this.kill();
    this.expire(r);
  }

  private expire(r: NonNullable<FilterLive['running']>) {
    const wait = r.since ? PATIENCE - (performance.now() - r.since) : PATIENCE;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running !== r) return;
      if (r.since && performance.now() - r.since >= PATIENCE) this.kill();
      else this.expire(r);
    }, Math.max(0, wait));
  }

  private kill() {
    const r = this.running;
    if (r?.px) this.learn(r.job, r.px, (performance.now() - r.since) * 1.5, true);
    this.running?.ctl.abort();
    void this.d.api.previewCancel();
  }

  private learn(job: LiveJob, px: number, ms: number, least = false) {
    const f = job.params.filter, c = ms / px, old = cost.get(f);
    cost.set(f, least ? Math.max(old ?? 0, c) : old === undefined ? c : old * 0.4 + c * 0.6);
  }

  /** Voorvertoning uit. */
  hide() {
    this.want = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.running) this.kill();
    this.shown = null;
    this.full = null;
    this.d.previewLayerTiles(this.layerId, undefined);
    this.on.busy(false);
  }

  /** Sluiten; met `keep` blijft het voorbeeld staan tot het echte resultaat er is. */
  close(keep = false) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.watch);
    if (this.timer) clearTimeout(this.timer);
    if (this.running) this.kill();
    if (!keep) this.d.previewLayerTiles(this.layerId, undefined);
    this.d.tiles.release(this.beforeIds);
    this.srcs.clear();
  }

  private next(fine = false) {
    const job = this.want;
    if (!job || this.closed) return;
    const ctl = new AbortController();
    const run = (this.running = { job, ctl, since: 0, full: fine });
    this.on.busy(true);
    void (async () => {
      let res = { rough: false, coarse: false };
      try {
        if (this.full && this.full.key === job.key) {
          // al volledig berekend: overal goed, ook na schuiven of zoomen
          if (this.shown) this.shown.view = this.viewKey();
        } else {
          res = await this.quick(job, ctl.signal, fine);
          this.on.error(null);
        }
      } catch (e) {
        if (!isAbort(e) && !ctl.signal.aborted) this.on.error((e as Error)?.message ?? String(e));
      } finally {
        if (this.running === run) this.running = null;
      }
      if (this.closed) return;
      if (this.want && this.want.key !== job.key) {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        return this.next();
      }
      if (res.coarse && !ctl.signal.aborted) return this.next(true);
      if (res.rough && !ctl.signal.aborted) return this.later(job);
      this.on.busy(false);
    })();
  }

  /** Filters die naar losse pixels kijken: als het even stil is, alsnog op volle grootte rekenen. */
  private later(job: LiveJob) {
    this.timer = setTimeout(async () => {
      this.timer = null;
      const ctl = new AbortController();
      const run = (this.running = { job, ctl, since: performance.now(), full: true });
      try {
        const l = this.layer();
        let patch: Partial<PixelLayer>;
        if (job.filterId && l.smart) {
          const smart = this.edited(l.smart, job);
          patch = { smart, tiles: await renderSmart(this.d, smart, undefined, ctl.signal, undefined, this.call) };
        } else patch = await filteredLayer(this.d, l, job.params, job.name, undefined, ctl.signal, job.meta, this.call);
        if (this.closed || ctl.signal.aborted) return;
        this.full = { key: job.key, patch };
        this.shown = { key: job.key, view: this.viewKey(), tiles: patch.tiles!, done: new Set() };
        this.d.previewLayerTiles(this.layerId, patch.tiles);
      } catch (e) {
        if (!isAbort(e) && !ctl.signal.aborted && !this.closed) this.on.error((e as Error)?.message ?? String(e));
      } finally {
        if (this.running === run) this.running = null;
        if (!this.closed) {
          if (this.want && this.want.key !== job.key) this.next();
          else this.on.busy(false);
        }
      }
    }, 450);
  }

  /** Het slimme object met de nieuwe instellingen van het aangepaste filter. */
  private edited = (s: SmartObject, job: LiveJob): SmartObject => ({ ...s, filters: s.filters.map((f) => (f.id === job.filterId ? { ...f, params: job.params, ...job.meta } : f)) });

  /** Het beeld waar het filter op werkt, en welke stappen er te rekenen zijn. */
  private async steps(l: PixelLayer, job: LiveJob, signal: AbortSignal): Promise<{ tiles: Record<string, TileRef>; list: { params: FilterParams; mix?: SmartFilter }[] }> {
    const s = l.smart;
    if (!s) return { tiles: l.tiles, list: [{ params: job.params }] };
    if (!job.filterId) {
      // een nieuw slim filter werkt op het beeld zoals het nu is
      const sel = this.d.history.current.selection;
      const mix = { id: '', name: '', params: job.params, enabled: true, ...(sel ? { mask: { tiles: sel.tiles, fill: 0, enabled: true } } : {}) } as SmartFilter;
      return { tiles: l.tiles, list: [{ params: job.params, mix }] };
    }
    const at = s.filters.findIndex((f) => f.id === job.filterId);
    const earlier = s.filters.slice(0, at).filter((f) => f.enabled);
    let tiles = s.tiles;
    if (s.transform || earlier.length) {
      // wat eraan voorafgaat verandert niet: één keer per venster
      this.before ??= renderSmart(this.d, { ...s, filters: earlier }).then((t) => {
        this.beforeIds = Object.values(t).filter((r): r is string => typeof r === 'string');
        if (this.closed) this.d.tiles.release(this.beforeIds);
        return t;
      });
      try {
        tiles = await this.before;
      } catch (e) {
        this.before = null;
        throw e;
      }
      stop(signal);
    }
    const list = this.edited(s, job).filters.slice(at).filter((f) => f.enabled || f.id === job.filterId).map((f) => ({ params: f.params as FilterParams, mix: f }));
    return { tiles, list };
  }

  /**
   * Rekent wat in beeld is. `coarse`: het filter is zwaar, dit was een grovere eerste versie.
   * `rough`: het filter kijkt naar losse pixels, verkleind is dit maar een benadering.
   */
  private async quick(job: LiveJob, signal: AbortSignal, fine: boolean): Promise<{ rough: boolean; coarse: boolean }> {
    const { d } = this;
    const st = d.history.current;
    const l = this.layer();
    const { tiles: from, list } = await this.steps(l, job, signal);
    const view = this.viewKey();
    const vis = visibleRect(d.view, d.viewport.w, d.viewport.h, st) ?? { x: 0, y: 0, w: st.width, h: st.height };
    const max = 7;
    let lod = Math.min(max, lodForZoom(d.view.zoom * d.viewport.dpr));
    const sharp = lod;
    const ms = cost.get(job.params.filter) ?? 0;
    let first = 0; // aantal pixels op de fijnheid van het scherm
    // op de videokaart: geen beeld heen en weer sturen, dus meteen zo fijn als het scherm
    const onGpu = (p: FilterParams[]) => (p.length === 1 && !list[0].mix && (l.smart || !st.selection) ? gatherSpec(p[0]) : null);
    let plan: { size: { width: number; height: number }; area: Region; src: Region; params: FilterParams[]; rough: boolean };
    for (; ; lod++) {
      const ts = TILE >> lod, k = 2 ** lod;
      const size = { width: Math.ceil(st.width / k), height: Math.ceil(st.height / k) };
      const scaled = list.map((s) => scaleFilter(s.params, lod));
      const params = scaled.map((s) => s.params as FilterParams);
      const halos = await Promise.all(params.map((p) => filterHalo(this.call, p, size)));
      stop(signal);
      const all = { x: 0, y: 0, w: size.width, h: size.height };
      let area = all, src = all;
      if (halos.every((h) => h !== null)) {
        const pad = halos.reduce((a, b) => a! + b!, 0)!;
        const x = Math.floor(vis.x / k / ts) * ts, y = Math.floor(vis.y / k / ts) * ts;
        area = { x, y, w: Math.min(size.width, Math.ceil((vis.x + vis.w) / k / ts) * ts) - x, h: Math.min(size.height, Math.ceil((vis.y + vis.h) / k / ts) * ts) - y };
        const sx = Math.max(0, x - pad), sy = Math.max(0, y - pad);
        src = { x: sx, y: sy, w: Math.min(size.width, area.x + area.w + pad) - sx, h: Math.min(size.height, area.y + area.h + pad) - sy };
      }
      plan = { size, area, src, params, rough: scaled.some((s) => s.rough) };
      const n = src.w * src.h;
      if (lod >= max) break;
      if (n > MAX_PX) continue;
      first ||= n;
      if (onGpu(params) || fine || ms * n <= QUICK || lod >= sharp + 3) break;
    }
    const { size, area, src, params } = plan;
    const spec = onGpu(params), gather = spec && d.gather.fits(spec, size) ? spec : null;
    const coarse = !gather && !fine && src.w * src.h < first;
    const sel = !l.smart ? (st.selection ?? null) : null;
    const key = [lod, src.x, src.y, src.w, src.h].join();
    let base = this.srcs.get(key);
    if (!base && !gather) {
      const [px, mask] = await Promise.all([gatherColor(d, from, src, signal, lod), sel ? gatherMask(d, sel.tiles, 0, src, signal, lod) : null]);
      base = { px, mask };
      if (this.srcs.size >= 3) this.srcs.delete(this.srcs.keys().next().value!);
      this.srcs.set(key, base);
    }
    const ts = TILE >> lod;
    let cur: Pixels | null = base ? { rect: src, px: base.px } : null;
    const t0 = performance.now();
    if (this.running?.job === job) Object.assign(this.running, { px: src.w * src.h, since: t0 });
    for (let i = 0; i < params.length && cur && !gather; i++) {
      const last = i === params.length - 1;
      const mix = list[i].mix;
      const out = await runFilter(d, cur, params[i], base!.mask, signal, size, { call: this.call, tile: ts, area: last ? area : src, frame: l.smart ? smartFrame(l.smart, 2 ** lod) : null });
      stop(signal);
      cur = mix ? await mixFilter(d, cur, out ?? { rect: cur.rect, px: new Uint16Array(cur.px.length) }, mix, signal, lod) : out;
    }
    stop(signal);
    if (!gather) this.learn(job, src.w * src.h, performance.now() - t0);
    // tegels van dezelfde instellingen die al klaar waren en nu buiten beeld liggen, blijven staan
    const keep = this.shown?.key === job.key ? this.shown : null;
    const tiles: Record<string, TileRef> = { ...(l.smart ? l.tiles : from) };
    const done = new Set<string>();
    for (const k of keep?.done ?? []) {
      done.add(k);
      if (keep!.tiles[k] === undefined) delete tiles[k];
      else tiles[k] = keep!.tiles[k];
    }
    const only = new Set<string>();
    for (let y = area.y / ts; y * ts < area.y + area.h; y++) for (let x = area.x / ts; x * ts < area.x + area.w; x++) only.add(tileKey(x, y));
    let made: Record<string, TileRef | undefined> | null = null;
    if (gather) {
      const res = await d.gather.run(from, size, gather, { only, lod, signal });
      made = Object.fromEntries([...only].map((k) => [k, res[k]]));
    } else if (cur) {
      const R = align(cur, ts, size);
      made = scatterColor(d, R.px, R.rect, only, lod);
    }
    if (made) {
      for (const k of only) {
        done.add(k);
        if (made[k] !== undefined) tiles[k] = made[k]!;
        else if (k in made || l.smart) delete tiles[k];
      }
    }
    this.shown = { key: job.key, view, tiles, done };
    this.full = null; // die tegels worden nu opgeruimd
    d.previewLayerTiles(this.layerId, tiles);
    return { rough: plan.rough, coarse };
  }
}

/** Zorgt dat het beeld op een tegelgrens begint en eindigt (scatterColor verwacht dat). */
function align(p: Pixels, ts: number, size: { width: number; height: number }): Pixels {
  const R = p.rect;
  const x = Math.floor(R.x / ts) * ts, y = Math.floor(R.y / ts) * ts;
  const w = Math.min(size.width, Math.ceil((R.x + R.w) / ts) * ts) - x, h = Math.min(size.height, Math.ceil((R.y + R.h) / ts) * ts) - y;
  if (x === R.x && y === R.y && w === R.w && h === R.h) return p;
  const px = new Uint16Array(w * h * 4);
  for (let j = 0; j < R.h; j++) px.set(p.px.subarray(j * R.w * 4, (j + 1) * R.w * 4), ((R.y - y + j) * w + (R.x - x)) * 4);
  return { rect: { x, y, w, h }, px };
}
