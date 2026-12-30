// Eén open document: toestand, geschiedenis, tegels op de videokaart, autosave en opslaan.
import { GpuBlur } from '../gpu/blur';
import { GpuGather } from '../gpu/gather';
import { Gpu, TILE } from '../gpu/gpu';
import { TileStore } from '../gpu/tiles';
import { Compositor, compile } from '../gpu/compositor';
import { FxStore } from './layerStyles';
import { Stroke, invertMaskTiles, type BrushSettings } from '../gpu/brush';
import { CloneSource, type StrokeSource } from '../gpu/clone';
import { WarpSource } from '../gpu/warpSource';
import { PatternSource } from '../gpu/patternSource';
import { cloneMatrix, pureShift, type CloneSample, type CloneSpec } from '../../core/cloneMap';
import { sampledState, samplingFor } from './sampling';
import { SmudgeStroke, type MixerSettings } from '../gpu/smudge';
import { gatherColor, regionAround, scatterMask, wholeDoc } from './region';
import { History } from '../../core/history';
import type { VectorPath } from '../../core/path';
import { ADJUST_INFO, isFill, type Adjustment, type PatternRef } from '../../core/adjust';
import {
  allTileKeys, type DocState, type Selection, type Layer, type Locks, type PixelLayer, type GroupLayer, type Rgba, type SmartObject, type TileRef,
  type AdjustLayer, newDocument, newPixelLayer, newGroup, newAdjustLayer, newId, find, updateLayer, removeLayer, insertLayer, moveLayer,
  type MaskTileRef, tileIds, tileKey, tilesX, tilesY, solidTiles, flatList, mapLayer, locksOf, lockViolation, SMART_MSG } from '../../core/document';
import { convertColor } from '../../core/color';
import { fitView, type View } from '../../core/viewport';
import { renderSmart } from './filterOps';
import { halfTable } from './transformOps';
import { toHalfArray } from '../../core/half';
import { recrop } from './cropOps';
import { SHAPE_PATH, shapePoints } from './shapePoints';
import { copyPixels, pasteClip } from './clipOps';
import { withLinked } from './layerTools';
import { ALPHA_MSG, clearSelection, fillSelection, maskFromSelection, selectionToLayer } from './selectionOps';
import type { OpenedImage, RawRender, RawSettings, SpaceId, YeluApi } from '../../shared/api';

declare global {
  interface Window {
    yelu: YeluApi;
  }
}

export type Listener = () => void;

export interface StrokeRecord {
  settings: BrushSettings;
  mode: 'paint' | 'erase';
  color: [number, number, number];
  extra: NonNullable<Parameters<DocSession['beginStroke']>[3]>;
  /** punten in documentpixels; een nieuwe lijst = penseel opgetild */
  lines: [number, number][][];
  label: string;
}

/** Boven zoveel videogeheugen gaan tegels die al even niet getoond zijn (en al op schijf staan) eruit. */
const MIN_TILE_BUDGET = 1024 ** 3;

/** Begin van het id van het pad dat een vectormasker voorstelt. */
export const VMASK = 'vmasker:';
/** Zoals bewaard in een project en in de automatische kopie: de toestand met de momentopnames erbij. */
type StoredState = DocState & { snapshots?: { label: string; time: number; state: DocState }[] };

export class DocSession {
  readonly id: string;
  readonly tiles: TileStore;
  /** vervagen op de videokaart */
  readonly blur: GpuBlur;
  readonly gather: GpuGather;
  readonly compositor: Compositor;
  readonly history: History;
  view: View = { zoom: 1, rotation: 0, cx: 0, cy: 0 };
  viewInitialized = false;
  /** maat van het canvas op het scherm (CSS-pixels) */
  viewport = { w: 0, h: 0, dpr: 1 };
  filePath: string | null = null;
  sourcePath: string | null = null;
  private savedState: DocState | null = null;
  private listeners = new Set<Listener>();
  /** voorlopige toestand tijdens een penseelstreek */
  private working: DocState | null = null;
  private stroke: Stroke | SmudgeStroke | null = null;
  private strokeLabel = '';
  private mergeKey: string | null = null;
  private mergeTime = 0;
  private autosaveTimer: number | null = null;
  private autosaving: Promise<void> | null = null;
  closed = false;
  historyBudgetMB = 2048;
  autosaveSeconds = 5;
  lastAutosave = 0;
  /** laagmasker als grijswaarden tonen (Alt-klik op de maskerminiatuur) */
  maskViewLayer: string | null = null;
  /** selectie als zwart-wit beeld tonen (in Rand verfijnen) */
  selectionView = false;
  /** tijdens transformeren: de lagen zoals ze getoond worden (zonder het stuk dat verplaatst wordt) */
  previewLayers: import('../../core/document').Layer[] | null = null;
  /** berekende laagstijlen */
  readonly fx = new FxStore(this);

  private constructor(readonly gpu: Gpu, readonly api: YeluApi, id: string, state: DocState, label: string) {
    this.id = id;
    this.tiles = new TileStore(gpu, {
      write: (tiles) => api.sessionWriteTiles(id, tiles),
      read: (tid) => api.sessionReadTile(id, tid),
    });
    this.compositor = new Compositor(gpu, this.tiles);
    this.blur = new GpuBlur(gpu, this.tiles);
    this.gather = new GpuGather(gpu, this.tiles);
    this.history = new History({ release: (ids) => this.tiles.release(ids) });
    this.history.reset(state, label);
    this.tiles.onLoaded = () => this.emit();
  }

  // ---------- aanmaken ----------

  static async blank(gpu: Gpu, api: YeluApi, opts: { title: string; width: number; height: number; space: SpaceId; background: Rgba | null }) {
    const id = newId('s');
    await api.sessionCreate(id, { title: opts.title, width: opts.width, height: opts.height });
    const s = new DocSession(gpu, api, id, newDocument(opts), 'Nieuw document');
    s.savedState = null;
    s.scheduleAutosave();
    return s;
  }

  static async fromImage(gpu: Gpu, api: YeluApi, img: OpenedImage) {
    const id = newId('s');
    const { width, height } = img.info;
    await api.sessionCreate(id, { title: img.name, width, height });
    await api.sessionAttachSource(id, img.path);
    const base = newDocument({ title: img.name, width, height, space: img.info.space, background: null });
    const s = new DocSession(gpu, api, id, base, 'Openen');
    const layer = s.importPixels(img.name.replace(/\.[^.]+$/, ''), new Uint8Array(img.pixels), width, height, 0, 0);
    const state: DocState = { ...base, layers: [{ ...layer, name: 'Achtergrond' }], activeLayerId: layer.id };
    s.history.reset(state, 'Openen');
    s.sourcePath = img.path;
    s.savedState = null;
    s.scheduleAutosave();
    img.pixels.transfer(0); // staat nu in tegels
    return s;
  }

  /** Nieuw document uit een ontwikkeld RAW-bestand; de achtergrond is een RAW-laag. */
  static async fromRaw(gpu: Gpu, api: YeluApi, path: string, r: RawRender, space: SpaceId, settings: RawSettings) {
    const id = newId('s');
    const name = path.split(/[\\/]/).pop() ?? 'RAW';
    await api.sessionCreate(id, { title: name, width: r.w, height: r.h });
    await api.sessionAttachSource(id, path);
    const base = newDocument({ title: name, width: r.w, height: r.h, space, background: null });
    const s = new DocSession(gpu, api, id, base, 'RAW ontwikkelen');
    const layer = s.importPixels('Achtergrond', new Uint8Array(r.pixels), r.w, r.h, 0, 0);
    const state: DocState = { ...base, layers: [{ ...layer, raw: { settings } }], activeLayerId: layer.id };
    s.history.reset(state, 'RAW ontwikkelen');
    s.sourcePath = path;
    s.savedState = null;
    s.scheduleAutosave();
    return s;
  }

  /**
   * Nieuw document uit kant-en-klare lagen (HDR, stapelen, panorama). `layers` van onder naar boven;
   * een masker is een f16-vlak van documentgrootte.
   */
  static async fromLayers(
    gpu: Gpu,
    api: YeluApi,
    opts: { title: string; width: number; height: number; space: SpaceId },
    layers: { name: string; pixels: ArrayBuffer; mask?: ArrayBuffer; visible?: boolean }[],
    label: string,
  ) {
    const id = newId('s');
    await api.sessionCreate(id, { title: opts.title, width: opts.width, height: opts.height });
    const base = newDocument({ ...opts, background: null });
    const s = new DocSession(gpu, api, id, base, label);
    const out = layers.map((l) => {
      const layer = s.importPixels(l.name, new Uint8Array(l.pixels), opts.width, opts.height, 0, 0);
      const mask = l.mask ? { tiles: scatterMask(s, new Uint16Array(l.mask), wholeDoc(base)), fill: 1, enabled: true } : null;
      return { ...layer, mask, visible: l.visible ?? true };
    });
    const top = out.reverse();
    s.history.reset({ ...base, layers: top, activeLayerId: top[0].id }, label);
    s.savedState = null;
    s.scheduleAutosave();
    return s;
  }

  /**
   * Nieuw document waarvan de lagen door `build` gemaakt worden (bv. bij het openen van een PSD).
   * `build` krijgt hulpfuncties om pixels en maskers in tegels om te zetten; lagen bovenste eerst.
   */
  static async fromTree(
    gpu: Gpu,
    api: YeluApi,
    opts: { title: string; width: number; height: number; space: SpaceId },
    build: (h: {
      session: DocSession;
      /** pixels als bron van een slim object, met hun eigen maten */
      source: (px: Uint8Array, w: number, h: number) => PixelLayer;
      pixels: (name: string, px: Uint8Array, w: number, h: number, x: number, y: number) => PixelLayer;
      mask: (data: Uint16Array, R: { x: number; y: number; w: number; h: number }) => Record<string, import('../../core/document').MaskTileRef>;
    }) => Promise<{ layers: Layer[]; /** hulplijnen, paden, resolutie */ extra?: Partial<DocState> }>,
    label: string,
  ) {
    const id = newId('s');
    await api.sessionCreate(id, { title: opts.title, width: opts.width, height: opts.height });
    const base = newDocument({ ...opts, background: null });
    const s = new DocSession(gpu, api, id, base, label);
    try {
      const { layers, extra } = await build({
        session: s,
        source: (px, w, h) => s.importPixels('', px, w, h, 0, 0, { width: w, height: h }),
        pixels: (name, px, w, h, x, y) => s.importPixels(name, px, w, h, x, y),
        mask: (data, R) => scatterMask(s, data, R),
      });
      if (!layers.length) throw new Error('het bestand bevat geen lagen');
      s.history.reset({ ...base, ...extra, layers, activeLayerId: firstPixel(layers) ?? layers[0].id }, label);
    } catch (e) {
      await s.close();
      throw e;
    }
    s.savedState = null;
    s.scheduleAutosave();
    return s;
  }

  /** Vervangt de pixels van een RAW-laag door een nieuwe ontwikkeling (ongedaan te maken). */
  async applyRaw(layerId: string, r: RawRender, settings: RawSettings, signal?: AbortSignal) {
    const cur = this.state;
    const f = find(cur.layers, layerId);
    if (!f || f.layer.kind !== 'pixel') throw new Error('de RAW-laag bestaat niet meer');
    // is het document intussen bijgesneden, dan krijgt de nieuwe ontwikkeling dezelfde uitsnede
    const crops = f.layer.raw?.crops ?? [];
    const [w0, h0] = crops.length ? [crops[0].W, crops[0].H] : [cur.width, cur.height];
    if (r.w !== w0 || r.h !== h0) throw new Error('het RAW-beeld heeft een ander formaat dan het document');
    let { tiles } = this.importPixels(f.layer.name, new Uint8Array(r.pixels), r.w, r.h, 0, 0, { width: r.w, height: r.h });
    const all = tiles, o = f.layer.outside;
    if (crops.length) tiles = await recrop(this, tiles, crops, signal);
    // ook het weggesneden deel dat bewaard is, krijgt de nieuwe ontwikkeling
    const outside = o?.crops && { ...o, tiles: await recrop(this, all, o.crops, signal) };
    this.commit(updateLayer(this.history.current, layerId, { tiles, ...(outside ? { outside } : {}), raw: { settings, ...(crops.length ? { crops } : {}) } } as Partial<PixelLayer>), 'RAW-instellingen');
  }

  static async fromProject(gpu: Gpu, api: YeluApi, path: string) {
    const id = newId('s');
    const r = await api.projectOpen(path, id);
    const s = await DocSession.fromState(gpu, api, id, r.state as DocState, 'Project openen');
    s.filePath = path;
    s.savedState = s.state;
    s.savedSnaps = s.snapKey();
    return s;
  }

  /** Los van het bestand waaruit het geopend is: een nieuw, nog niet bewaard document. */
  asNew(title: string, label: string) {
    this.filePath = null;
    this.savedState = null;
    this.history.reset({ ...this.history.current, title }, label);
    this.scheduleAutosave();
  }

  static async recover(gpu: Gpu, api: YeluApi, id: string) {
    const r = await api.sessionRecover(id);
    const s = await DocSession.fromState(gpu, api, id, r.state as DocState, 'Hersteld na crash');
    s.savedState = null;
    return s;
  }

  private savedSnaps = '';
  private snapKey() {
    return this.history.snapshots.map((s) => `${s.time}:${s.label}`).join('|');
  }

  /** De toestand om te bewaren, met de momentopnames, en alle tegels die daarbij horen. */
  private stored(st: DocState): { state: StoredState; ids: string[] } {
    const sn = this.history.snapshots;
    if (!sn.length) return { state: st, ids: [...tileIds(st)] };
    const ids = new Set(tileIds(st));
    for (const s of sn) for (const t of s.tiles) ids.add(t);
    return { state: { ...st, snapshots: sn.map((s) => ({ label: s.label, time: s.time, state: s.state })) }, ids: [...ids] };
  }

  private static async withSnapshots(s: DocSession, list: StoredState['snapshots']) {
    if (!list?.length) return;
    // een oudere versie bewaart de tegels van momentopnames niet: zulke momentopnames vallen weg
    const need = [...new Set(list.flatMap((x) => [...tileIds(x.state)]))];
    const have = await s.api.sessionHasTiles(s.id, need);
    const missing = new Set(need.filter((_, i) => !have[i]));
    for (const x of list) {
      const ids = tileIds(x.state);
      if ([...ids].some((t) => missing.has(t))) continue;
      for (const t of ids) s.tiles.registerOnDisk(t, t.startsWith('m') ? 'mask' : 'color');
      s.history.addSnapshot(x.label, x.state, x.time);
    }
  }

  private static async fromState(gpu: Gpu, api: YeluApi, id: string, stored: StoredState, label: string) {
    const { snapshots, ...state } = stored;
    const s = new DocSession(gpu, api, id, state, label);
    for (const t of tileIds(state)) s.tiles.registerOnDisk(t, t.startsWith('m') ? 'mask' : 'color');
    await DocSession.withSnapshots(s, snapshots);
    return s;
  }

  /** Maakt van een RGBA f16-afbeelding een pixellaag op positie (ox, oy). */
  private importPixels(name: string, px: Uint8Array, w: number, h: number, ox: number, oy: number, st: { width: number; height: number } = this.state): PixelLayer {
    const tiles: Record<string, TileRef> = {};
    const toWrite: { id: string; data: ArrayBuffer }[] = [];
    const tx0 = Math.max(0, Math.floor(ox / TILE));
    const ty0 = Math.max(0, Math.floor(oy / TILE));
    const tx1 = Math.min(tilesX(st) - 1, Math.floor((ox + w - 1) / TILE));
    const ty1 = Math.min(tilesY(st) - 1, Math.floor((oy + h - 1) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        // deel van de afbeelding dat in deze documenttegel valt
        const dx0 = Math.max(tx * TILE, ox);
        const dy0 = Math.max(ty * TILE, oy);
        const dx1 = Math.min((tx + 1) * TILE, ox + w, st.width);
        const dy1 = Math.min((ty + 1) * TILE, oy + h, st.height);
        if (dx1 <= dx0 || dy1 <= dy0) continue;
        const data = new Uint8Array(TILE * TILE * 8);
        for (let y = dy0; y < dy1; y++) {
          const s = ((y - oy) * w + (dx0 - ox)) * 8;
          data.set(px.subarray(s, s + (dx1 - dx0) * 8), ((y - ty * TILE) * TILE + (dx0 - tx * TILE)) * 8);
        }
        const tid = this.tiles.upload('color', data, 0, TILE * 8, TILE, TILE);
        tiles[tileKey(tx, ty)] = tid;
        toWrite.push({ id: tid, data: data.buffer });
      }
    }
    this.tiles.flushMips();
    // meteen naar de sessiemap (zonder terug te lezen van de videokaart)
    const write = async () => {
      // van achteren weghalen: zo komt het geheugen vrij terwijl er nog geschreven wordt
      const worker = async () => {
        while (toWrite.length) {
          const part = toWrite.splice(-8);
          await this.api.sessionWriteTiles(this.id, part);
          this.tiles.markPersisted(part.map((t) => t.id));
          for (const t of part) t.data.transfer(0);
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    };
    write().catch((e) => console.error('tegels opslaan mislukt', e));
    return newPixelLayer(name, tiles);
  }

  // ---------- toestand ----------

  get state(): DocState {
    return this.working ?? this.history.current;
  }
  get title() {
    return this.state.title;
  }
  /** Geldt als bewaard (de inhoud van een slim object staat in het andere document). */
  markSaved() {
    this.savedState = this.history.current;
    this.savedSnaps = this.snapKey();
    this.history.hold();
    this.emit();
  }

  /** Terug naar hoe het document geopend of laatst bewaard werd; blijft ongedaan te maken. */
  revert(): boolean {
    const b = this.history.base;
    if (!b || this.history.current === b.state || this.history.current === this.savedState) return false;
    const next = { ...b.state };
    this.commit(next, this.filePath ? 'Terug naar laatst bewaard' : 'Terug naar de geopende foto');
    if (this.filePath) {
      this.savedState = this.history.current;
      this.emit();
    }
    return true;
  }

  /** Een tweede, los document met dezelfde lagen, instellingen en bron. */
  async duplicate(title: string): Promise<DocSession> {
    const id = newId('s'), st = { ...this.history.current, title };
    const keep = this.stored(st);
    await this.tiles.persist(keep.ids);
    await this.api.sessionCopy(this.id, id, { title, width: st.width, height: st.height }, keep.ids);
    const s = await DocSession.fromState(this.gpu, this.api, id, keep.state as DocState, 'Document dupliceren');
    s.sourcePath = this.sourcePath;
    s.savedState = null;
    s.scheduleAutosave();
    return s;
  }

  /** Dit document is de inhoud van een slim object in een ander document: bewaren werkt dat bij. */
  contentOf: { docId: string; layerId: string } | null = null;

  get dirty() {
    return this.history.current !== this.savedState || this.snapKey() !== this.savedSnaps;
  }
  get paths(): VectorPath[] {
    const l = this.activeLayer;
    const pts = l && shapePoints.read(l);
    const own = [...(this.state.paths ?? []), ...(pts ? [{ id: SHAPE_PATH + l!.id, name: `Punten van ${l!.name}`, subpaths: pts }] : [])];
    // het vectormasker van de actieve laag is een pad als elk ander: de pen bewerkt het rechtstreeks
    return l?.vectorMask ? [...own, { id: VMASK + l.id, name: `Vectormasker van ${l.name}`, subpaths: l.vectorMask.subpaths }] : own;
  }
  get activePath(): VectorPath | null {
    const id = this.state.activePathId;
    return (id && this.paths.find((p) => p.id === id)) || null;
  }
  /** Paden vervangen als één geschiedenisstap. */
  setPaths(paths: VectorPath[], activePathId: string | null, label: string, merge?: string) {
    let st = this.history.current;
    const l = this.activeLayer;
    if (l?.vectorMask) {
      const v = paths.find((p) => p.id === VMASK + l.id);
      if (!v) st = updateLayer(st, l.id, { vectorMask: undefined });
      else if (v.subpaths !== l.vectorMask.subpaths) st = updateLayer(st, l.id, { vectorMask: { ...l.vectorMask, subpaths: v.subpaths } });
    }
    const now = l && paths.find((p) => p.id === SHAPE_PATH + l.id)?.subpaths;
    if (l && now && now !== shapePoints.read(l)) {
      const next = shapePoints.write(this, l, now);
      if (next) st = updateLayer(st, l.id, next);
    }
    this.commit({ ...st, paths: paths.filter((p) => !p.id.startsWith(VMASK) && !p.id.startsWith(SHAPE_PATH)), activePathId }, label, merge);
  }

  get activeLayer(): Layer | null {
    return find(this.state.layers, this.state.activeLayerId)?.layer ?? null;
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit() {
    for (const l of this.listeners) l();
  }

  /** "Voor"-weergave: de foto zonder aanpassingslagen (alleen op het scherm). */
  beforeView = false;

  get program() {
    return this.programUnder(null);
  }

  /** Het beeld met daarbovenop een aanpassing die alleen voor de weergave dient (drukproef, grijswaarden). */
  programUnder(top: AdjustLayer | null) {
    const layers = this.previewLayers ?? this.state.layers;
    const st = top || this.previewLayers ? { ...this.state, layers: top ? [top, ...layers] : layers } : this.state;
    return compile(st, { maskView: this.maskViewLayer, selectionView: this.selectionView, before: this.beforeView, fx: this.fx });
  }

  /**
   * Legt een nieuwe toestand vast in de geschiedenis. Met `merge` worden snelle opeenvolgende
   * wijzigingen (zoals slepen aan een schuifregelaar) samengevoegd tot één stap.
   */
  commit(next: DocState, label: string, merge?: string, free: boolean | 'move' = false) {
    if (next === this.history.current) return;
    const why = free === true ? null : lockViolation(this.history.current, next, free === 'move');
    if (why) {
      this.onError?.(why);
      this.emit();
      return;
    }
    if (this.batch) {
      // samengestelde bewerking: alles in één stap
      if (this.batch.started) this.history.replaceCurrent(next, this.batch.label);
      else this.history.push(next, this.batch.label);
      this.batch.started = true;
      this.mergeKey = null;
      this.afterChange();
      return;
    }
    const now = performance.now();
    if (merge && merge === this.mergeKey && now - this.mergeTime < 1500 && this.history.index > 0) this.history.replaceCurrent(next, label);
    else this.history.push(next, label);
    this.mergeKey = merge ?? null;
    this.mergeTime = now;
    this.afterChange();
  }

  private batch: { label: string; started: boolean } | null = null;
  /** Alles wat `fn` vastlegt wordt samen één geschiedenisstap; bij een fout blijft er niets van over. */
  async atomic(label: string, fn: () => Promise<void>) {
    if (this.batch) return fn();
    this.batch = { label, started: false };
    try {
      await fn();
    } catch (e) {
      if (this.batch.started) this.undo();
      throw e;
    } finally {
      this.batch = null;
    }
  }

  /** Alleen een selectie/weergavekeuze (geen geschiedenisstap): bv. actieve laag. */
  setUiState(patch: Partial<Pick<DocState, 'activeLayerId' | 'editMask' | 'activePathId' | 'selectedIds'>>) {
    const cur = this.history.current;
    // een andere actieve laag zonder meerkeuze wist de meerkeuze
    const next = { ...cur, ...('activeLayerId' in patch && !('selectedIds' in patch) ? { selectedIds: undefined } : {}), ...patch };
    this.history.entries[this.history.index] = { ...this.history.entries[this.history.index], state: next };
    if (this.savedState === cur) this.savedState = next;
    this.emit();
  }

  private afterChange() {
    this.emit();
    this.scheduleAutosave();
    this.trimMemory();
  }

  /** Is dit het document dat open staat? (anders mag het naar de schijf) */
  inView: () => boolean = () => true;

  /** Haalt uit het geheugen wat niet nodig is en al op schijf staat. */
  trimMemory() {
    if (this.closed) return;
    const budget = this.historyBudgetMB * 1024 * 1024;
    const only = this.history.historyOnlyTiles();
    this.tiles.dropSmall(only);
    if (this.tiles.residentBytes((id) => only.has(id)) > budget) this.tiles.evict(only, budget).catch((e) => console.error(e));
    if (!this.stroke) this.tiles.evictIdle(this.inView() ? Math.max(MIN_TILE_BUDGET, budget * 1.5) : 0);
  }

  undo() {
    if (this.stroke) return;
    if (this.history.undo()) this.afterChange();
    this.mergeKey = null;
  }
  redo() {
    if (this.stroke) return;
    if (this.history.redo()) this.afterChange();
    this.mergeKey = null;
  }
  /** Momentopname maken van de huidige toestand. */
  snapshot(name?: string) {
    const n = name?.trim() || `Momentopname ${this.history.snapshots.length + 1}`;
    this.history.snapshot(n);
    this.afterChange();
    return n;
  }
  /** Teruggaan naar een momentopname; dat wordt een nieuwe stap, dus ook weer ongedaan te maken. */
  restoreSnapshot(i: number) {
    const s = this.history.snapshots[i];
    if (!s || this.stroke) return;
    this.commit(s.state, `Momentopname "${s.label}"`, undefined, true);
  }
  deleteSnapshot(i: number) {
    this.history.deleteSnapshot(i);
    this.afterChange();
  }

  jump(i: number) {
    if (this.stroke) return;
    if (this.history.jumpTo(i)) this.afterChange();
    this.mergeKey = null;
  }

  // ---------- voorvertoning van een selectie (dialoogvensters) ----------

  private previewIds: string[] = [];

  /** Toont een voorlopige selectie zonder geschiedenisstap; undefined = voorvertoning stoppen. */
  previewSelection(sel: Selection | null | undefined) {
    if (this.stroke) return;
    const next = sel === undefined ? [] : Object.values(sel?.tiles ?? {}).filter((r): r is string => typeof r === 'string');
    this.dropPreviewTiles(new Set(next));
    this.previewIds = next;
    this.working = sel === undefined ? null : { ...this.history.current, selection: sel };
    this.emit();
  }

  /** Toont een laag met voorlopige tegels zonder geschiedenisstap; undefined = voorvertoning stoppen. */
  previewLayerTiles(layerId: string, tiles: Record<string, TileRef> | Record<string, MaskTileRef> | undefined, mask = false) {
    if (this.stroke) return;
    const next = tiles ? Object.values(tiles).filter((r): r is string => typeof r === 'string') : [];
    this.dropPreviewTiles(new Set(next));
    this.previewIds = next;
    const old = mask ? find(this.history.current.layers, layerId)?.layer.mask : null;
    this.working = tiles ? updateLayer(this.history.current, layerId, (old ? { mask: { ...old, tiles } } : { tiles }) as Partial<PixelLayer>) : null;
    this.emit();
  }

  /** Legt de voorvertoonde selectie vast als geschiedenisstap. */
  commitPreview(label: string) {
    const w = this.working;
    this.previewIds = [];
    this.working = null;
    if (!w) return;
    const cur = this.history.current;
    const sel = w.selection ?? null;
    if (sel === (cur.selection ?? null)) return this.emit();
    this.commit({ ...cur, selection: sel, lastSelection: cur.selection ?? cur.lastSelection ?? null }, label);
  }

  private dropPreviewTiles(keep: Set<string>) {
    if (!this.previewIds.length) return;
    const used = new Set<string>();
    for (const e of this.history.entries) for (const id of tileIds(e.state)) used.add(id);
    this.tiles.release(this.previewIds.filter((id) => !keep.has(id) && !used.has(id)));
  }

  // ---------- autosave ----------

  scheduleAutosave() {
    if (this.closed) return;
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => this.autosave(), this.autosaveSeconds * 1000);
  }

  /** Schrijft de huidige toestand en alle nieuwe tegels naar de sessiemap. */
  async autosave(): Promise<void> {
    if (this.closed) return;
    if (this.autosaving) return this.autosaving;
    this.autosaving = (async () => {
      const st = this.history.current;
      const keep = this.stored(st);
      await this.tiles.persist(keep.ids);
      if (this.closed) return;
      await this.api.sessionWriteState(this.id, keep.state, { title: st.title, width: st.width, height: st.height });
      this.lastAutosave = Date.now();
      this.trimMemory();
    })().finally(() => {
      this.autosaving = null;
    });
    return this.autosaving;
  }

  // ---------- opslaan / exporteren ----------

  async saveProject(path: string, onProgress?: (f: number) => void) {
    const st = this.history.current;
    const { state: full, ids } = this.stored(st);
    const snaps = this.snapKey();
    await this.tiles.persist(ids, (d, t) => onProgress?.((d / Math.max(1, t)) * 0.8));
    const named = { ...st, title: path.split(/[\\/]/).pop() ?? st.title };
    await this.api.projectSave(this.id, path, { ...full, title: named.title }, ids, null);
    onProgress?.(1);
    this.filePath = path;
    this.history.entries[this.history.index] = { ...this.history.entries[this.history.index], state: named };
    this.savedState = named;
    this.history.hold();
    this.savedSnaps = snaps;
    this.emit();
    await this.autosave();
  }

  /** Bewaart een kopie zonder momentopnames; dit document zelf blijft bij zijn eigen bestand. */
  async saveCopy(path: string, title: string) {
    const st = { ...this.history.current, title }, ids = [...tileIds(st)];
    await this.tiles.persist(ids);
    await this.api.projectSave(this.id, path, st, ids, null);
  }

  async compositePixels(onProgress?: (f: number) => void, signal?: AbortSignal, region?: { x: number; y: number; w: number; h: number }) {
    const st = this.history.current;
    await this.fx.ensure(st.layers);
    return this.compositor.readComposite(st, compile(st, { fx: this.fx }), onProgress, signal, region);
  }

  async close() {
    this.closed = true;
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.stroke?.cancel();
    try {
      await this.autosaving;
    } catch {
      /* negeren */
    }
    this.fx.dispose();
    this.compositor.destroy();
    this.tiles.destroyAll();
    await this.api.sessionClose(this.id);
  }

  // ---------- weergave ----------

  fit(w: number, h: number) {
    this.view = fitView(this.state.width, this.state.height, w, h, this.view.rotation);
    this.viewInitialized = true;
    this.emit();
  }

  setView(v: View) {
    this.view = v;
    this.emit();
  }

  // ---------- penseel ----------

  canPaint(erase = false): string | null {
    if (this.state.quickMask) return null;
    const l = this.activeLayer;
    if (!l) return 'Kies eerst een laag.';
    if (!l.visible) return 'De actieve laag is verborgen.';
    const lk = locksOf(this.state.layers, l.id);
    if (lk.all) return 'Deze laag is helemaal vergrendeld. Klik op het slotje in het lagenpaneel om verder te werken.';
    if (this.state.editMask) {
      if (!l.mask) return 'Deze laag heeft geen masker.';
      return null;
    }
    if (l.kind === 'group') return 'Op een groep kun je niet schilderen. Kies een laag of het groepsmasker.';
    if (l.kind === 'adjust' && isFill(l.adjust)) return 'Een vullaag heeft geen pixels. Klik op haar masker om te schilderen waar de vulling te zien is.';
    if (l.kind === 'adjust') return 'Een aanpassingslaag heeft geen pixels. Klik op haar masker om te schilderen waar de aanpassing werkt.';
    if (l.kind === 'pixel' && l.smart) return SMART_MSG;
    if (lk.pixels) return 'De pixels van deze laag zijn vergrendeld. Klik op het slotje in het lagenpaneel om verder te werken.';
    if (erase && lk.alpha) return ALPHA_MSG;
    return null;
  }

  /** meldt een afgewerkte streek (voor het opnemen van acties) */
  static onStroke: ((d: DocSession, s: StrokeRecord) => void) | null = null;
  private strokeRec: StrokeRecord | null = null;

  beginStroke(
    settings: BrushSettings,
    mode: 'paint' | 'erase',
    fgWorking: [number, number, number],
    extra: {
      /** kloonstempel/retoucheerpenseel; heal = retoucheren na de streek; docId = bron in een ander open document */
      clone?: CloneSpec & { sample: CloneSample; skipAdjust?: boolean; heal: boolean; docId?: string };
      /** snel retoucheerpenseel: geen bron, de beeldmotor zoekt zelf een passend stuk */
      spot?: { sample: CloneSample };
      /** verwijderpenseel: de streek is alleen een masker, zie takeStrokeMask */
      remove?: { sample: CloneSample };
      /** patroonstempel */
      pattern?: { pattern: PatternRef; scale: number; origin: [number, number] };
      tone?: { mode: 'dodge' | 'burn'; exposure: number; range: 0 | 1 | 2 };
      sponge?: { saturate: boolean; strength: number };
      replace?: { sample: [number, number, number]; tol: number; mode: 0 | 1 | 2 | 3 };
      bgErase?: { sample: [number, number, number]; tol: number; protect: [number, number, number] | null };
      /** vervagen/verscherpen: de laag zelf, gefilterd, wordt erover gekloond */
      filter?: { kind: 'blur' | 'sharpen'; amount: number };
      /** historiepenseel: de tegels van deze laag in een eerdere stap */
      history?: Record<string, TileRef>;
      /** natte vinger: kleur meeslepen (sterkte 0..1) */
      smudge?: { strength: number; sample?: CloneSample; finger?: boolean };
      /** mengpenseel */
      mixer?: MixerSettings;
      /** naam in de geschiedenis (anders afgeleid van het soort streek) */
      label?: string;
    } = {},
  ) {
    const l = this.activeLayer!;
    const st = this.history.current;
    this.strokeRec = DocSession.onStroke && !st.quickMask ? { settings, mode, color: fgWorking, extra, lines: [[]], label: '' } : null;
    if (st.quickMask) {
      const g = (fgWorking[0] + fgWorking[1] + fgWorking[2]) / 3;
      this.stroke = new Stroke(this.gpu, this.tiles, { kind: 'mask', tiles: st.quickMask.tiles, fill: 0, value: mode === 'erase' ? 1 - g : g, sel: st.selection?.tiles ?? null }, settings, st.width, st.height);
      this.strokeLabel = 'Snelmasker schilderen';
    } else if (st.editMask && l.mask) {
      const value = mode === 'erase' ? 1 - (fgWorking[0] + fgWorking[1] + fgWorking[2]) / 3 : (fgWorking[0] + fgWorking[1] + fgWorking[2]) / 3;
      this.stroke = new Stroke(this.gpu, this.tiles, { kind: 'mask', tiles: l.mask.tiles, fill: l.mask.fill, value, sel: st.selection?.tiles ?? null }, settings, st.width, st.height);
      this.strokeLabel = 'Masker schilderen';
    } else {
      const pl = l as PixelLayer;
      if (pl.smart) {
        this.onError?.(SMART_MSG);
        return;
      }
      const from = (smp: CloneSample, skip = false) => new CloneSource(this.gpu, this.tiles, this.compositor, samplingFor(this, smp, skip), st.width, st.height, [0, 0]);
      const wet = extra.smudge ?? extra.mixer;
      if (wet) {
        const smp = wet.sample ?? 'layer';
        this.stroke = new SmudgeStroke(this.gpu, this.tiles, pl.tiles, st.selection?.tiles ?? null, settings, extra.smudge?.strength ?? 0, st.width, st.height, {
          paint: extra.mixer || extra.smudge?.finger ? fgWorking : null,
          mixer: extra.mixer,
          under: smp === 'layer' ? null : from(smp),
          lockAlpha: !!locksOf(st.layers, pl.id).alpha,
        });
        this.strokeLabel = extra.label ?? (extra.mixer ? 'Mengpenseel' : 'Natte vinger');
        this.strokeHeal = false;
        this.strokeSpot = null;
        this.working = st;
        return;
      }
      let clone: StrokeSource | undefined;
      let under: StrokeSource | undefined;
      const spot = extra.spot ?? extra.remove;
      if (extra.filter) clone = new CloneSource(this.gpu, this.tiles, this.compositor, { kind: 'layer', tiles: pl.tiles }, st.width, st.height, [0, 0], extra.filter);
      else if (extra.clone) {
        const c = extra.clone;
        const other = c.docId && c.docId !== this.id ? DocSession.byId?.(c.docId) : this;
        if (!other) return void this.onError?.('Het document met de kloonbron is niet meer open. Kies een nieuwe bron met Alt+klik.');
        const o = other.history.current;
        if (o.space !== st.space) return void this.onError?.('De kloonbron staat in een document met een ander kleurprofiel. Zet beide documenten eerst in hetzelfde profiel.');
        const sampling = samplingFor(other, c.sample, c.skipAdjust);
        const shift = pureShift(c), m = shift ? null : cloneMatrix(c);
        if (shift) clone = new CloneSource(this.gpu, other.tiles, other.compositor, sampling, o.width, o.height, shift);
        else if (m) clone = new WarpSource(this.gpu, other.tiles, other.compositor, sampling, o.width, o.height, m, c.dst);
        else return void this.onError?.('Het vlak voor klonen in perspectief is platgedrukt. Teken het opnieuw.');
        // op een aparte laag: het retoucheren kijkt naar het beeld eronder
        if (c.heal && c.sample !== 'layer') under = from(c.sample, c.skipAdjust);
      } else if (extra.history) clone = new CloneSource(this.gpu, this.tiles, this.compositor, { kind: 'layer', tiles: extra.history }, st.width, st.height, [0, 0]);
      else if (extra.pattern) clone = new PatternSource(this.gpu, extra.pattern.pattern, st.space, extra.pattern.scale, extra.pattern.origin);
      else if (spot) clone = new CloneSource(this.gpu, this.tiles, this.compositor, { kind: 'layer', tiles: pl.tiles }, st.width, st.height, [0, 0]);
      this.stroke = new Stroke(this.gpu, this.tiles, { kind: 'pixel', tiles: pl.tiles, lockAlpha: !!locksOf(st.layers, pl.id).alpha, color: fgWorking, erase: mode === 'erase', clone, under, spot: !!spot, tone: extra.tone, sponge: extra.sponge, replace: extra.replace, bgErase: extra.bgErase, sel: st.selection?.tiles ?? null }, settings, st.width, st.height);
      this.strokeLabel = extra.label ? extra.label : extra.remove ? 'Verwijderpenseel' : extra.spot ? 'Snel retoucheren' : extra.clone ? (extra.clone.heal ? 'Retoucheerpenseel' : 'Kloonstempel') : extra.pattern ? 'Patroonstempel' : extra.tone ? (extra.tone.mode === 'dodge' ? 'Tegenhouden' : 'Doordrukken') : mode === 'erase' ? 'Gum' : 'Penseel';
      this.strokeHeal = !!extra.clone?.heal;
      this.strokeSpot = extra.spot ? extra.spot.sample : null;
    }
    this.working = st;
  }

  get painting() {
    return !!this.stroke;
  }

  private strokeChain: Promise<void> = Promise.resolve();

  /** Penseel optillen binnen dezelfde streek (bv. tussen subpaden bij Pad omlijnen). */
  liftStroke(): Promise<void> {
    if (this.strokeRec?.lines[this.strokeRec.lines.length - 1].length) this.strokeRec.lines.push([]);
    this.strokeChain = this.strokeChain.then(() => this.stroke?.lift());
    return this.strokeChain;
  }

  /** Voegt een punt toe aan de streek; punten worden strikt na elkaar verwerkt. */
  strokeTo(x: number, y: number): Promise<void> {
    this.strokeRec?.lines[this.strokeRec.lines.length - 1].push([x, y]);
    this.strokeChain = this.strokeChain.then(() => this.strokeStep(x, y)).catch((e) => console.error(e));
    return this.strokeChain;
  }

  private async strokeStep(x: number, y: number) {
    if (!this.stroke) return;
    if (this.stroke instanceof Stroke && !(await this.stroke.ready())) this.onError?.('Deze penseelpunt is niet meer te vinden; er wordt met een ronde punt geschilderd.');
    if (!this.stroke) return;
    const need = this.stroke.origIdsAround(x, y).filter((id) => !this.tiles.get(id));
    if (need.length) await this.tiles.ensure(need);
    if (this.stroke instanceof Stroke) await this.stroke.prepareSource();
    if (!this.stroke) return;
    if (this.stroke instanceof SmudgeStroke) {
      await this.stroke.prepare(x, y);
      if (!this.stroke) return;
    }
    const changed = this.stroke.addPoint(x, y);
    if (!changed.length) return;
    const rep = this.stroke.replaced;
    const st = this.history.current;
    if (st.quickMask) {
      this.working = { ...st, quickMask: { ...st.quickMask, tiles: { ...st.quickMask.tiles, ...rep } } };
      return this.emit();
    }
    const l = find(st.layers, st.activeLayerId)!.layer;
    let next: Layer;
    if (st.editMask && l.mask) next = { ...l, mask: { ...l.mask, tiles: { ...l.mask.tiles, ...rep } } };
    else next = { ...(l as PixelLayer), tiles: { ...(l as PixelLayer).tiles, ...rep } };
    this.working = { ...st, layers: mapLayer(st.layers, l.id, () => next) };
    this.emit();
  }

  endStroke(): Promise<void> {
    const rec = this.strokeRec;
    this.strokeRec = null;
    if (rec && this.stroke) DocSession.onStroke?.(this, { ...rec, label: this.strokeLabel });
    this.strokeChain = this.strokeChain.then(() => this.finishStroke());
    return this.strokeChain;
  }

  private strokeHeal = false;
  private strokeSpot: CloneSample | null = null;
  /** zoekt een ander open document (kloonbron uit een andere foto) */
  static byId: ((id: string) => DocSession | undefined) | null = null;
  /** meldt een fout aan de gebruiker (wordt door de app ingesteld) */
  onError: ((msg: string) => void) | null = null;

  /** Pixels (RGBA half floats) van de laag zelf, of van het beeld waaruit bemonsterd wordt. */
  async sampleRegion(sample: CloneSample, l: PixelLayer, R: { x: number; y: number; w: number; h: number }): Promise<Uint16Array> {
    if (sample === 'layer') return gatherColor(this, l.tiles, R);
    const st = this.history.current;
    await this.fx.ensure(st.layers);
    return new Uint16Array(await this.compositor.readComposite(st, compile(sampledState(st, sample, false), { fx: this.fx }), undefined, undefined, R));
  }

  /** Beëindigt de streek zonder iets te veranderen en geeft waar geschilderd is (verwijderpenseel). */
  takeStrokeMask(): Promise<{ mask: Uint16Array; R: { x: number; y: number; w: number; h: number } } | null> {
    const rec = this.strokeRec;
    this.strokeRec = null;
    if (rec && this.stroke) DocSession.onStroke?.(this, { ...rec, label: this.strokeLabel });
    const p = this.strokeChain.then(async () => {
      const s = this.stroke;
      if (!(s instanceof Stroke)) return null;
      const R = regionAround(this.history.current, s.keys, 0);
      const mask = R && (await s.coverage(R));
      s.cancel();
      this.stroke = null;
      this.working = null;
      this.emit();
      return R && mask ? { mask, R } : null;
    });
    this.strokeChain = p.then(() => undefined, (e) => console.error(e));
    return p;
  }

  private async finishStroke() {
    if (!this.stroke) return;
    const w = this.stroke instanceof Stroke ? this.stroke.settle() : null;
    if (w) await this.strokeStep(w[0], w[1]);
    if (this.strokeHeal) {
      this.strokeHeal = false;
      try {
        await (this.stroke as Stroke).heal(async (w, h, payload) => new Uint16Array(await this.api.engineOp('heal', { w, h }, payload.buffer as ArrayBuffer)));
      } catch (e: any) {
        // de streek blijft als gewone kloon staan
        this.onError?.(`Kleur aanpassen is niet gelukt: ${e?.message ?? e}`);
      }
    }
    if (this.strokeSpot) {
      const smp = this.strokeSpot;
      this.strokeSpot = null;
      try {
        const st = this.history.current;
        const pl = this.activeLayer as PixelLayer;
        const R = regionAround(st, this.stroke.keys, TILE)!;
        const mask = await (this.stroke as Stroke).coverage(R);
        const dest = await this.sampleRegion(smp, pl, R);
        const payload = new Uint16Array(mask.length + dest.length);
        payload.set(mask, 0);
        payload.set(dest, mask.length);
        (this.stroke as Stroke).applySource(R, new Uint16Array(await this.api.engineOp('spot_heal', { w: R.w, h: R.h }, payload.buffer as ArrayBuffer)));
      } catch (e: any) {
        this.stroke.cancel();
        this.stroke = null;
        this.working = null;
        this.emit();
        this.onError?.(`Snel retoucheren is niet gelukt: ${e?.message ?? e}`);
        return;
      }
    }
    const final = this.working;
    this.stroke.end();
    this.stroke = null;
    this.working = null;
    if (final && final !== this.history.current) this.commit(final, this.strokeLabel);
    else this.emit();
  }

  // ---------- laagbewerkingen ----------

  /** Waar een nieuwe laag komt: boven de actieve laag, of in het gekozen tekengebied (`beside`: er altijd naast). */
  activeContext(beside = false) {
    const f = find(this.state.layers, this.state.activeLayerId);
    if (!beside && f?.layer.kind === 'group' && f.layer.artboard) return { parentId: f.layer.id as string | null, index: 0 };
    return { parentId: f?.parent?.id ?? null, index: f ? f.index : 0 };
  }

  addLayer() {
    const l = newPixelLayer(this.nextName('Laag'));
    const { parentId, index } = this.activeContext();
    const st = this.state;
    this.commit({ ...st, layers: insertLayer(st.layers, parentId, index, l), activeLayerId: l.id, editMask: false }, 'Nieuwe laag');
  }

  /** Nieuwe aanpassingslaag boven de actieve laag; schilderen gaat daarna naar haar masker. */
  addAdjustment(adjust: Adjustment, name?: string) {
    const l = newAdjustLayer(name ?? this.nextName(ADJUST_INFO[adjust.type].nl.replace(/ \(.*\)$/, '')), adjust);
    const { parentId, index } = this.activeContext();
    const st = this.state;
    this.commit({ ...st, layers: insertLayer(st.layers, parentId, index, l), activeLayerId: l.id, editMask: true }, `${isFill(adjust) ? 'Vullaag' : 'Aanpassingslaag'}: ${ADJUST_INFO[adjust.type].nl}`);
    return l;
  }

  /** Wijzigt de instellingen van een aanpassingslaag; opeenvolgende wijzigingen worden één stap. */
  setAdjust(id: string, adjust: Adjustment, mergeKey: string | null = 'adjust:' + id) {
    this.commit(updateLayer(this.state, id, { adjust }), `${ADJUST_INFO[adjust.type].nl} wijzigen`, mergeKey ?? undefined);
  }

  nextName(base: string) {
    const names = new Set(flatList(this.state.layers).map((l) => l.name));
    for (let i = 1; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
  }

  private cloneLayer(l: Layer): Layer {
    if (l.link) l = { ...l, link: undefined };
    if (l.kind === 'pixel') return { ...l, id: newId('l'), name: l.name + ' kopie' };
    if (l.kind === 'adjust') return { ...l, id: newId('a'), name: l.name + ' kopie' };
    return { ...l, id: newId('g'), name: l.name + ' kopie', children: l.children.map((c) => ({ ...this.cloneLayer(c), name: c.name })) } as GroupLayer;
  }

  async duplicateLayer() {
    const l = this.activeLayer;
    if (!l) return;
    const sel = this.state.selection;
    if (sel && l.kind === 'pixel') {
      // staat de laag overal onder de selectie, dan kan het tegel per tegel; anders kan ze daar leeg zijn
      if (Object.keys(sel.tiles).every((k) => l.tiles[k] !== undefined)) await selectionToLayer(this, false);
      else await pasteClip(this, await copyPixels(this, false), 'place', undefined, undefined, 'Kopiëren naar nieuwe laag');
      return;
    }
    const c = this.cloneLayer(l);
    const { parentId, index } = this.activeContext(true);
    const st = this.state;
    this.commit({ ...st, layers: insertLayer(st.layers, parentId, index, c), activeLayerId: c.id }, 'Laag dupliceren');
  }

  /** De geselecteerde lagen (actieve laag + meerkeuze), van boven naar onder, zonder lagen binnen een geselecteerde groep. */
  selectedLayerIds(): string[] {
    const st = this.state;
    const set = new Set([...(st.selectedIds ?? []), ...(st.activeLayerId ? [st.activeLayerId] : [])]);
    const out: string[] = [];
    const walk = (ls: Layer[]) => {
      for (const l of ls) {
        if (set.has(l.id)) out.push(l.id);
        else if (l.kind === 'group') walk(l.children);
      }
    };
    walk(st.layers);
    return out;
  }

  /** De lagen die samen bewegen: de gekozen lagen en wat eraan gekoppeld is. */
  movingLayerIds(): string[] {
    return withLinked(this.state.layers, this.selectedLayerIds());
  }

  /** Verwijdert alle geselecteerde lagen in één stap. */
  deleteSelected() {
    const ids = this.selectedLayerIds();
    if (ids.length <= 1) return this.deleteLayer();
    const st = this.state;
    let layers = st.layers;
    for (const id of ids) layers = removeLayer(layers, id);
    this.commit({ ...st, layers, activeLayerId: flatList(layers)[0]?.id ?? null, selectedIds: undefined, editMask: false }, `${ids.length} lagen verwijderen`);
  }

  /** Zet alle geselecteerde lagen samen in een nieuwe groep, op de plaats van de bovenste. */
  groupSelected() {
    const ids = this.selectedLayerIds();
    if (ids.length <= 1) return this.groupActive();
    const st = this.state;
    const first = find(st.layers, ids[0]);
    if (!first) return;
    const members = ids.map((id) => find(st.layers, id)!.layer);
    let layers = st.layers;
    for (const id of ids) layers = removeLayer(layers, id);
    const parentId = first.parent && !ids.includes(first.parent.id) && find(layers, first.parent.id) ? first.parent.id : null;
    const pf = parentId ? find(layers, parentId)! : null;
    const sibs = pf ? (pf.layer as GroupLayer).children : layers;
    const g = newGroup(this.nextName('Groep'), members);
    this.commit({ ...st, layers: insertLayer(layers, parentId, Math.min(first.index, sibs.length), g), activeLayerId: g.id, selectedIds: undefined }, 'Lagen groeperen');
  }

  /** Kopieert alle geselecteerde lagen (elke kopie komt boven het origineel). */
  duplicateSelected() {
    const ids = this.selectedLayerIds();
    if (ids.length <= 1) return this.duplicateLayer();
    let st = this.state;
    const copies: string[] = [];
    for (const id of ids) {
      const f = find(st.layers, id);
      if (!f) continue;
      const c = this.cloneLayer(f.layer);
      copies.push(c.id);
      st = { ...st, layers: insertLayer(st.layers, f.parent?.id ?? null, f.index, c) };
    }
    this.commit({ ...st, activeLayerId: copies[0] ?? st.activeLayerId, selectedIds: copies.slice(1) }, `${copies.length} lagen dupliceren`);
  }

  /** Kopieën van lagen boven de actieve laag plakken (één stap). */
  pasteCopies(ids: string[]) {
    let st = this.state;
    const { parentId, index } = this.activeContext(ids.some((id) => find(this.state.layers, id)?.layer.kind === 'group'));
    const copies = ids.map((id) => this.cloneLayer(find(st.layers, id)!.layer));
    copies.forEach((c, i) => (st = { ...st, layers: insertLayer(st.layers, parentId, index + i, c) }));
    this.commit({ ...st, activeLayerId: copies[0].id, selectedIds: copies.length > 1 ? copies.slice(1).map((c) => c.id) : undefined, editMask: false }, copies.length > 1 ? `${copies.length} lagen plakken` : 'Plakken');
  }

  /** Alleen deze lagen, zoals ze er samen uitzien (over transparant). */
  async layersPixels(ids: string[], onProgress?: (f: number) => void, signal?: AbortSignal, region?: { x: number; y: number; w: number; h: number }) {
    const sub = this.onlyLayers(ids);
    await this.fx.ensure(sub.layers);
    return this.compositor.readComposite(sub, compile(sub, { fx: this.fx }), onProgress, signal, region);
  }

  /** Hetzelfde verkleind (langste zijde van het document hoogstens `max`), voor een voorbeeld op het scherm. */
  layersSmall(ids: string[], max: number) {
    const sub = this.onlyLayers(ids);
    return this.compositor.readSmall(compile(sub, { fx: this.fx }), max, 'verplaats');
  }

  private onlyLayers(ids: string[]): DocState {
    const st = this.history.current;
    const set = new Set(ids);
    const only = (ls: Layer[]): Layer[] =>
      ls.flatMap((l) => (set.has(l.id) ? [l] : l.kind === 'group' ? (() => { const c = only(l.children); return c.length ? [{ ...l, children: c } as Layer] : []; })() : []));
    return { ...st, layers: only(st.layers), selection: null };
  }

  /** Slim object uit pixels die (deels) buiten het document mogen vallen (nog niet vastgelegd). */
  async floatingLayer(name: string, px: Uint8Array, w: number, h: number, x: number, y: number, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<PixelLayer> {
    const src = this.importPixels(name, px, w, h, 0, 0, { width: w, height: h });
    const smart: SmartObject = { tiles: src.tiles, bounds: { x: 0, y: 0, w, h }, transform: { quad: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] }, filters: [] };
    return { ...src, smart, tiles: await renderSmart(this, smart, onProgress, signal) };
  }

  /**
   * Voegt lagen samen tot één pixellaag (zoals ze er samen uitzien, over transparant).
   * `ids` van boven naar onder; de nieuwe laag komt op de plaats van de onderste.
   */
  async mergeLayers(ids: string[], label: string, keep = false, onProgress?: (f: number) => void, signal?: AbortSignal) {
    const st = this.history.current;
    const px = await this.layersPixels(ids, onProgress, signal);
    const lowest = find(st.layers, ids[ids.length - 1]);
    if (!lowest) return;
    const name = keep ? this.nextName('Samengevoegd') : find(st.layers, ids[0])!.layer.name;
    const merged = this.importPixels(name, new Uint8Array(px), st.width, st.height, 0, 0);
    let layers = st.layers;
    if (keep) {
      // stempel: nieuwe laag bovenaan, de originelen blijven
      layers = insertLayer(layers, null, 0, merged);
    } else {
      // eerst de nieuwe laag naast de onderste zetten, dan de originelen weghalen
      layers = insertLayer(layers, lowest.parent?.id ?? null, lowest.index + 1, merged);
      for (const id of ids) layers = removeLayer(layers, id);
    }
    this.commit({ ...st, layers, activeLayerId: merged.id, selectedIds: undefined, editMask: false }, label);
  }

  /** Ctrl+E: geselecteerde lagen samenvoegen, of de actieve laag met die eronder. */
  async mergeDown(onProgress?: (f: number) => void, signal?: AbortSignal) {
    const ids = this.selectedLayerIds();
    if (ids.length > 1) return this.mergeLayers(ids, 'Lagen samenvoegen', false, onProgress, signal);
    const f = find(this.state.layers, this.state.activeLayerId);
    const below = f?.siblings[f.index + 1];
    if (!f || !below) throw new Error('Er staat geen laag onder deze laag om mee samen te voegen.');
    return this.mergeLayers([f.layer.id, below.id], 'Omlaag samenvoegen', false, onProgress, signal);
  }

  /** Zichtbare lagen samenvoegen (verborgen lagen blijven); met `keep` als nieuwe laag bovenaan (stempel). */
  async mergeVisible(keep: boolean, onProgress?: (f: number) => void, signal?: AbortSignal) {
    const ids = this.state.layers.filter((l) => l.visible).map((l) => l.id);
    if (!ids.length) throw new Error('Er zijn geen zichtbare lagen.');
    if (keep) return this.mergeLayers(ids, 'Zichtbare lagen stempelen', true, onProgress, signal);
    return this.mergeLayers(ids, 'Zichtbare lagen samenvoegen', false, onProgress, signal);
  }

  /** Afbeelding plat maken: alle zichtbare lagen worden één achtergrond; verborgen lagen vallen weg. */
  async flatten(onProgress?: (f: number) => void, signal?: AbortSignal) {
    const st = this.state;
    await this.fx.ensure(st.layers);
    const px = await this.compositor.readComposite({ ...st, selection: null }, compile({ ...st, selection: null }, { fx: this.fx }), onProgress, signal);
    const bg = this.importPixels('Achtergrond', new Uint8Array(px), st.width, st.height, 0, 0);
    this.commit({ ...st, layers: [bg], activeLayerId: bg.id, selectedIds: undefined, editMask: false }, 'Plat maken', undefined, true);
  }

  /** Zichtbaarheid van alle geselecteerde lagen tegelijk. */
  setSelectedVisible(visible: boolean) {
    let st = this.state;
    for (const id of this.selectedLayerIds()) st = updateLayer(st, id, { visible } as Partial<Layer>);
    this.commit(st, visible ? 'Lagen tonen' : 'Lagen verbergen');
  }

  deleteLayer(id = this.state.activeLayerId) {
    if (!id) return;
    const st = this.state;
    const f = find(st.layers, id);
    if (!f) return;
    const layers = removeLayer(st.layers, id);
    const sib = f.siblings.filter((l) => l.id !== id);
    const nextActive = sib[Math.min(f.index, sib.length - 1)]?.id ?? f.parent?.id ?? flatList(layers)[0]?.id ?? null;
    this.commit({ ...st, layers, activeLayerId: nextActive, editMask: false }, 'Laag verwijderen');
  }

  setLayerProps(id: string, patch: Partial<Layer>, label: string, merge?: string) {
    this.commit(updateLayer(this.state, id, patch as any), label, merge);
  }

  /** Vergrendeling van de gekozen lagen aan of uit (aan zodra er een nog los is). */
  toggleLock(kind: keyof Locks) {
    const st = this.state;
    const ids = this.selectedLayerIds();
    if (!ids.length) return;
    const on = ids.some((id) => !find(st.layers, id)!.layer.locks?.[kind]);
    let next = st;
    for (const id of ids) {
      const { [kind]: _, ...rest } = find(next.layers, id)!.layer.locks ?? {};
      const locks = on ? { ...rest, [kind]: true } : rest;
      next = updateLayer(next, id, { locks: Object.keys(locks).length ? locks : undefined });
    }
    this.commit(next, on ? 'Laag vergrendelen' : 'Laag ontgrendelen');
  }

  renameLayer(id: string, name: string) {
    if (!name.trim()) return;
    this.setLayerProps(id, { name: name.trim() }, 'Naam wijzigen');
  }

  moveLayerTo(id: string, parentId: string | null, index: number) {
    const next = moveLayer(this.state, id, parentId, index);
    if (next !== this.state) this.commit(next, 'Laag verplaatsen');
  }

  raiseLower(dir: -1 | 1) {
    const f = find(this.state.layers, this.state.activeLayerId);
    if (!f) return;
    const target = f.index + (dir < 0 ? -1 : 2);
    if (target < 0 || target > f.siblings.length) return;
    this.moveLayerTo(f.layer.id, f.parent?.id ?? null, target);
  }

  selectNeighbour(dir: -1 | 1) {
    const flat = flatList(this.state.layers);
    const i = flat.findIndex((l) => l.id === this.state.activeLayerId);
    const n = flat[i + dir];
    if (n) this.setUiState({ activeLayerId: n.id, editMask: false });
  }

  groupActive() {
    const f = find(this.state.layers, this.state.activeLayerId);
    if (!f) return;
    const g = newGroup(this.nextName('Groep'), [f.layer]);
    const st = this.state;
    const without = removeLayer(st.layers, f.layer.id);
    this.commit({ ...st, layers: insertLayer(without, f.parent?.id ?? null, f.index, g), activeLayerId: g.id }, 'Lagen groeperen');
  }

  ungroup() {
    const f = find(this.state.layers, this.state.activeLayerId);
    if (!f || f.layer.kind !== 'group') return;
    const g = f.layer;
    const st = this.state;
    let layers = removeLayer(st.layers, g.id);
    g.children.forEach((c, i) => {
      layers = insertLayer(layers, f.parent?.id ?? null, f.index + i, c);
    });
    this.commit({ ...st, layers, activeLayerId: g.children[0]?.id ?? null }, 'Groep opheffen');
  }

  toggleClip(id = this.state.activeLayerId) {
    const f = find(this.state.layers, id);
    if (!f) return;
    if (!f.layer.clipped && f.index === f.siblings.length - 1) return; // niets eronder
    this.setLayerProps(f.layer.id, { clipped: !f.layer.clipped }, f.layer.clipped ? 'Uitknipmasker opheffen' : 'Uitknipmasker maken');
  }

  async addMask(hideAll = false) {
    const l = this.activeLayer;
    if (!l || l.mask) return;
    if (this.state.selection) return maskFromSelection(this, hideAll);
    const st = this.state;
    const next = updateLayer(st, l.id, { mask: { tiles: {}, fill: hideAll ? 0 : 1, enabled: true } });
    this.commit({ ...next, editMask: true }, hideAll ? 'Masker toevoegen (alles verbergen)' : 'Masker toevoegen');
  }

  /** Vectormasker uit het actieve pad, of leeg om met de pen te tekenen. */
  addVectorMask(hide = false) {
    const l = this.activeLayer;
    if (!l || l.vectorMask) return;
    const p = this.activePath;
    this.commit({ ...updateLayer(this.state, l.id, { vectorMask: { subpaths: p?.subpaths ?? [], enabled: true, ...(hide ? { invert: true } : {}) } }), activePathId: VMASK + l.id }, 'Vectormasker toevoegen');
  }

  deleteVectorMask() {
    const l = this.activeLayer;
    if (l?.vectorMask) this.commit({ ...updateLayer(this.state, l.id, { vectorMask: undefined }), ...(this.state.activePathId === VMASK + l.id ? { activePathId: null } : {}) }, 'Vectormasker verwijderen');
  }

  /** Het vectormasker (samen met een bestaand laagmasker) omzetten in een gewoon laagmasker. */
  async rasterizeVectorMask() {
    const l = this.activeLayer;
    if (!l?.vectorMask) return;
    const st = this.history.current;
    const R = wholeDoc(st);
    const cov = await this.fx.masks.coverage({ ...l, vectorMask: { ...l.vectorMask, enabled: true } } as Layer, R, halfTable());
    if (!cov) throw new Error('Dit vectormasker heeft nog geen gesloten pad.');
    const tiles = scatterMask(this, toHalfArray(cov), R);
    this.commit({ ...updateLayer(st, l.id, { vectorMask: undefined, mask: { tiles, fill: 1, enabled: true } }), activePathId: null }, 'Vectormasker rasteren');
  }

  deleteMask() {
    const l = this.activeLayer;
    if (!l?.mask) return;
    this.commit({ ...updateLayer(this.state, l.id, { mask: null }), editMask: false }, 'Masker verwijderen');
  }

  toggleMaskEnabled() {
    const l = this.activeLayer;
    if (!l?.mask) return;
    this.setLayerProps(l.id, { mask: { ...l.mask, enabled: !l.mask.enabled } }, l.mask.enabled ? 'Masker uitschakelen' : 'Masker inschakelen');
  }

  async invertMask() {
    const l = this.activeLayer;
    if (!l?.mask) return;
    const ids = Object.values(l.mask.tiles).filter((t): t is string => typeof t === 'string');
    const map = await invertMaskTiles(this.gpu, this.tiles, ids);
    const tiles: typeof l.mask.tiles = {};
    for (const [k, t] of Object.entries(l.mask.tiles)) tiles[k] = typeof t === 'string' ? map.get(t)! : { solid: 1 - t.solid };
    this.setLayerProps(l.id, { mask: { ...l.mask, tiles, fill: 1 - l.mask.fill, outside: undefined } }, 'Masker omkeren');
  }

  async fill(color: [number, number, number], label: string) {
    const l = this.activeLayer;
    if (!l) return;
    const st = this.state;
    if (st.quickMask && !st.selection) {
      const v = (color[0] + color[1] + color[2]) / 3;
      this.commit({ ...st, quickMask: { ...st.quickMask, tiles: Object.fromEntries(allTileKeys(st).map((k) => [k, { solid: v }])) } }, label);
      return;
    }
    if (st.selection && (l.kind === 'pixel' || (st.editMask && l.mask))) return fillSelection(this, color, label);
    if (st.editMask && l.mask) {
      const v = (color[0] + color[1] + color[2]) / 3;
      this.setLayerProps(l.id, { mask: { ...l.mask, tiles: {}, fill: v } }, label);
      return;
    }
    if (l.kind !== 'pixel') return;
    if (l.smart) throw new Error(SMART_MSG);
    this.setLayerProps(l.id, { tiles: solidTiles(st, [color[0], color[1], color[2], 1]) }, label);
  }

  async clearLayer() {
    const l = this.activeLayer;
    if (!l) return;
    if (this.state.quickMask) {
      if (this.state.selection) return clearSelection(this);
      this.commit({ ...this.state, quickMask: { ...this.state.quickMask, tiles: Object.fromEntries(allTileKeys(this.state).map((k) => [k, { solid: 1 }])) } }, 'Snelmasker wissen');
      return;
    }
    if (this.state.selection && (l.kind === 'pixel' || (this.state.editMask && l.mask))) return clearSelection(this);
    if (this.state.editMask && l.mask) {
      this.setLayerProps(l.id, { mask: { ...l.mask, tiles: {}, fill: 1 } }, 'Masker wissen');
      return;
    }
    if (l.kind !== 'pixel') return;
    if (locksOf(this.state.layers, l.id).alpha) throw new Error(ALPHA_MSG);
    this.setLayerProps(l.id, { tiles: {} }, 'Laag wissen');
  }

  /** Gewone pixellaag uit pixels (rechte RGBA, f16) op plaats ox,oy (nog niet vastgelegd). */
  pixelLayerFrom(name: string, px: Uint8Array, w: number, h: number, ox: number, oy: number): PixelLayer {
    return this.importPixels(name, px, w, h, ox, oy);
  }

  /** Slim object uit pixels die helemaal binnen het document vallen (nog niet vastgelegd). */
  smartLayer(name: string, px: Uint8Array, w: number, h: number, ox: number, oy: number): PixelLayer {
    const l = this.importPixels(name, px, w, h, ox, oy);
    return { ...l, smart: { tiles: l.tiles, bounds: { x: ox, y: oy, w, h }, transform: null, filters: [] } };
  }

  /**
   * Plaatst een geopende afbeelding als nieuwe laag, gecentreerd. Een afbeelding die groter is dan het
   * document wordt passend gemaakt; het slim object houdt alle pixels van de afbeelding.
   */
  async placeImage(img: OpenedImage, onProgress?: (f: number) => void, signal?: AbortSignal) {
    const st = this.state;
    const { width: w, height: h } = img.info;
    const k = Math.min(st.width / w, st.height / h);
    if (k < 1) {
      await this.placePixels(img.name, img.pixels, w, h, undefined, onProgress, signal);
      return;
    }
    const ox = Math.round((st.width - img.info.width) / 2);
    const oy = Math.round((st.height - img.info.height) / 2);
    const imported = this.importPixels(img.name.replace(/\.[^.]+$/, ''), new Uint8Array(img.pixels), img.info.width, img.info.height, ox, oy);
    // geplaatste afbeeldingen worden een slim object: schalen en filters zonder kwaliteitsverlies
    const x0 = Math.max(0, ox), y0 = Math.max(0, oy);
    const x1 = Math.min(st.width, ox + img.info.width), y1 = Math.min(st.height, oy + img.info.height);
    const l = x1 > x0 && y1 > y0 ? { ...imported, smart: { tiles: imported.tiles, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, transform: null, filters: [] } } : imported;
    this.insertPlaced(l);
  }

  /** Zet pixels als slim object passend in het midden (het slim object houdt alle pixels, ook wat buiten beeld valt). */
  async placePixels(name: string, pixels: ArrayBuffer, w: number, h: number, linked?: SmartObject['linked'], onProgress?: (f: number) => void, signal?: AbortSignal) {
    const st = this.state;
    const k = Math.min(1, st.width / w, st.height / h);
    const src = this.importPixels(name.replace(/\.[^.]+$/, ''), new Uint8Array(pixels), w, h, 0, 0, { width: w, height: h });
    const x0 = Math.round((st.width - w * k) / 2), y0 = Math.round((st.height - h * k) / 2), x1 = x0 + w * k, y1 = y0 + h * k;
    const smart: SmartObject = { tiles: src.tiles, bounds: { x: 0, y: 0, w, h }, transform: { quad: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }, filters: [], ...(linked ? { linked } : {}) };
    this.insertPlaced({ ...src, smart, tiles: await renderSmart(this, smart, onProgress, signal) });
  }

  private insertPlaced(l: PixelLayer) {
    const { parentId, index } = this.activeContext();
    const cur = this.state;
    this.commit({ ...cur, layers: insertLayer(cur.layers, parentId, index, l), activeLayerId: l.id, editMask: false }, 'Afbeelding plaatsen');
  }

  /** Profiel toewijzen: alleen het label wijzigt, de getallen blijven (kleuren zien er anders uit). */
  assignSpace(space: SpaceId) {
    if (space === this.state.space) return;
    this.commit({ ...this.state, space }, 'Profiel toewijzen');
  }

  /** Omzetten naar een andere werkruimte: de kleuren blijven gelijk, de getallen veranderen. */
  async convertSpace(space: SpaceId, onProgress: (f: number) => void, signal: AbortSignal) {
    const st = this.history.current;
    if (space === st.space) return;
    const from = st.space;
    const ids = [...tileIds(st)].filter((t) => this.tiles.kind(t) === 'color');
    const map = new Map<string, string>();
    for (let i = 0; i < ids.length; i++) {
      if (signal.aborted) {
        this.tiles.release([...map.values()]);
        throw new DOMException('Geannuleerd', 'AbortError');
      }
      const data = await this.tiles.readback(ids[i]);
      const conv = await this.api.convertPixels(from, space, data);
      map.set(ids[i], this.tiles.upload('color', conv, 0, TILE * 8, TILE, TILE));
      onProgress((i + 1) / ids.length);
    }
    this.tiles.flushMips();
    const conv = (layers: Layer[]): Layer[] =>
      layers.map((l) => {
        if (l.kind === 'group') return { ...l, children: conv(l.children) };
        if (l.kind === 'adjust') return l;
        const remap = (rec: Record<string, TileRef>) => {
          const tiles: Record<string, TileRef> = {};
          for (const [k, t] of Object.entries(rec)) {
            if (typeof t === 'string') tiles[k] = map.get(t)!;
            else {
              const c = convertColor([t.solid[0], t.solid[1], t.solid[2]], from, space);
              tiles[k] = { solid: [c[0], c[1], c[2], t.solid[3]] };
            }
          }
          return tiles;
        };
        return { ...l, tiles: remap(l.tiles), ...(l.smart ? { smart: { ...l.smart, tiles: remap(l.smart.tiles) } } : {}), ...(l.slot?.kind === 'photo' && l.slot.src ? { slot: { ...l.slot, src: { ...l.slot.src, tiles: remap(l.slot.src.tiles) } } } : {}) };
      });
    this.commit({ ...st, space, layers: conv(st.layers) }, 'Profiel omzetten');
  }

  // ---------- hulplijnen ----------

  setGuides(h: number[], v: number[], label: string, merge?: string) {
    this.commit({ ...this.state, guides: { h, v } }, label, merge);
  }
}

/** id van de bovenste pixellaag (ook in groepen), om als actieve laag te kiezen */
function firstPixel(layers: Layer[]): string | null {
  for (const l of layers) {
    if (l.kind === 'pixel') return l.id;
    if (l.kind === 'group') {
      const f = firstPixel(l.children);
      if (f) return f;
    }
  }
  return null;
}
