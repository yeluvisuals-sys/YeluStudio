// Penseel en gum. Elke streek schildert eerst in een streekbuffer per tegel; die wordt
// samen met de originele tegel in een NIEUWE tegel verwerkt. Het origineel blijft dus
// ongewijzigd bestaan voor ongedaan maken.
import { type Tex, Gpu, MASK_FORMAT, TILE } from './gpu';
import type { TileStore } from './tiles';
import type { StrokeSource } from './clone';
import { BLEND_BY_ID, type BlendMode } from '../../core/blend';
import { toHalf } from '../../core/half';
import { NO_DYN, applySymmetry, dabsAt, rng, type BrushDyn, type Dab, type Symmetry, type TipRef } from '../../core/brushDabs';
import { TILE as DOC_TILE, tileKey, type MaskTileRef, type TileRef } from '../../core/document';

/** grootte van de instellingen voor het toepassen van een streek (struct A in APPLY_WGSL) */
const APPLY_BYTES = 128;

export interface BrushSettings {
  size: number; // diameter in documentpixels
  hardness: number; // 0..1
  opacity: number; // 0..1, maximum voor de hele streek
  flow: number; // 0..1 per stempel
  spacing: number; // fractie van de diameter
  /** vloeiing 0..1 (touwtje, alleen in de interface gebruikt) */
  smoothing?: number;
  /** overvloeimodus van de streek (penseel, potlood, kloon- en patroonstempel) */
  blend?: BlendMode;
  /** potlood: harde rand zonder vloeiende overgang */
  aliased?: boolean;
  /** eigen vorm van de penseelpunt (anders rond) */
  tip?: TipRef | null;
  /** hoek, variatie, spreiding, textuur ... */
  dyn?: Partial<BrushDyn>;
  /** gespiegeld schilderen */
  sym?: Symmetry | null;
}

export type StrokeTarget = (
  | {
      kind: 'pixel';
      tiles: Record<string, TileRef>;
      /** transparante pixels vergrendeld: de dekking blijft zoals ze is */
      lockAlpha?: boolean;
      color: [number, number, number];
      erase: boolean;
      /** kloonstempel / retoucheerpenseel: pixels uit deze bron */
      clone?: StrokeSource;
      /** beeld waarin geretoucheerd wordt als dat niet (alleen) de laag zelf is */
      under?: StrokeSource;
      /** snel retoucheren: tijdens de streek een grijze voorvertoning, daarna het resultaat */
      spot?: boolean;
      /** tegenhouden / doordrukken; range 0 = schaduwen, 1 = middentonen, 2 = hooglichten */
      tone?: { mode: 'dodge' | 'burn'; exposure: number; range: 0 | 1 | 2 };
      /** spons: verzadiging erbij of eraf */
      sponge?: { saturate: boolean; strength: number };
      /** kleur vervangen: alleen pixels die lijken op `sample` (binnen `tol`, 0..1) */
      replace?: { sample: [number, number, number]; tol: number; mode: 0 | 1 | 2 | 3 };
      /** achtergrondgum: pixels die lijken op `sample` wegvegen, `protect` (voorgrondkleur) sparen */
      bgErase?: { sample: [number, number, number]; tol: number; protect: [number, number, number] | null };
    }
  | { kind: 'mask'; tiles: Record<string, MaskTileRef>; fill: number; value: number }
) & {
  /** alleen binnen deze selectie schilderen (null = overal) */
  sel?: Record<string, MaskTileRef> | null;
};

interface StrokeTile {
  key: string;
  stroke: GPUTexture;
  orig: TileRef | MaskTileRef | undefined;
  newId: string;
  newTex: Tex;
  /** verschoven kloonbron voor deze tegel */
  src?: GPUTexture;
}

export class Stroke {
  private tiles = new Map<string, StrokeTile>();
  private last: [number, number] | null = null;
  private leftover = 0;
  private dabBuf: GPUBuffer | null = null;
  private applyBase: ArrayBuffer;
  private dyn: BrushDyn;
  private rnd = rng(20261222);
  private dir = 0;
  /** eerste punt dat nog wacht op een richting (punt die de streek volgt) */
  private waiting: [number, number] | null = null;
  /** berekende stempels van het volgende punt, zodat eerst de juiste tegels geladen worden */
  private planned: Dab[] | null = null;
  private grain: GPUTexture | null = null;

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private target: StrokeTarget,
    private settings: BrushSettings,
    private docW: number,
    private docH: number,
  ) {
    this.dyn = { ...NO_DYN, ...settings.dyn };
    const a = new ArrayBuffer(APPLY_BYTES);
    this.applyBase = a;
    const f = new Float32Array(a);
    const u = new Uint32Array(a);
    if (target.kind === 'pixel') {
      f.set([...target.color, 1], 0);
      if (target.lockAlpha) f[24] = 1;
      u[4] = target.erase ? 1 : target.spot ? 0 : target.clone ? 4 : target.tone ? (target.tone.mode === 'dodge' ? 5 : 6) : target.sponge ? 7 : target.replace ? 8 : target.bgErase ? 9 : 0;
      if (target.sponge) {
        f[13] = target.sponge.strength;
        f[14] = target.sponge.saturate ? 1 : 0;
      }
      if (target.replace) {
        f.set([...target.replace.sample, 1], 16);
        f[15] = target.replace.tol;
        f[14] = target.replace.mode;
      }
      if (target.bgErase) {
        f.set([...target.bgErase.sample, 1], 16);
        f[15] = target.bgErase.tol;
        if (target.bgErase.protect) f.set([...target.bgErase.protect, 1], 20);
      }
      if (settings.blend && !target.spot && (u[4] === 0 || u[4] === 4)) f[14] = BLEND_BY_ID[settings.blend]?.code ?? 0;
      if (target.spot) f.set([0.45, 0.45, 0.45, 1], 0);
      if (target.tone) {
        f[13] = target.tone.exposure;
        f[14] = target.tone.range;
      }
    } else {
      f.set([target.value, 0, 0, 1], 0);
      u[4] = 2;
    }
    if (this.dyn.wetEdges) f[25] = 1;
    const tx = this.dyn.texture;
    if (tx) {
      this.grain = gpu.tips.pattern(tx.pattern);
      f[26] = 1 / Math.max(0.01, tx.scale);
      f[27] = tx.depth;
      f[30] = (tx.mode === 'multiply' ? 1 : 2) + (tx.invert ? 2 : 0);
      f[31] = Math.max(0, Math.log2(1 / Math.max(0.01, tx.scale)));
    }
    f[6] = target.kind === 'pixel' && target.spot ? settings.opacity * 0.5 : settings.opacity;
  }

  /** De tegels die door deze streek vervangen zijn: sleutel -> nieuw tegel-id. */
  get replaced(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, t] of this.tiles) out[k] = t.newId;
    return out;
  }

  /** Laadt de penseelpunt; geeft false als die niet (meer) bestaat, dan wordt er rond geschilderd. */
  async ready(): Promise<boolean> {
    const t = this.settings.tip;
    return !t || this.gpu.tips.ensure(t);
  }

  /** Tegel-id's die voor de stempels tot aan (x, y) nodig zijn (originelen moeten geladen zijn). */
  origIdsAround(x: number, y: number): string[] {
    this.planned = this.dabsTo(x, y);
    const ids = new Set<string>();
    const keys = new Set<string>();
    for (const d of this.planned) for (const k of this.keysOf(d)) keys.add(k);
    for (const k of keys) {
      if (this.tiles.has(k)) continue;
      const o = this.target.tiles[k];
      if (typeof o === 'string') ids.add(o);
      const sr = this.target.sel?.[k];
      if (typeof sr === 'string') ids.add(sr);
    }
    this.fresh = [...keys].filter((k) => !this.tiles.has(k));
    return [...ids];
  }

  private fresh: string[] = [];
  /** Laadt de bronpixels voor de tegels die er bij dit punt bijkomen. */
  async prepareSource() {
    if (this.target.kind !== 'pixel' || !this.fresh.length) return;
    await this.target.clone?.prepare(this.fresh);
    await this.target.under?.prepare(this.fresh);
  }

  private keysOf(d: Dab): string[] {
    // een gedraaide vierkante punt steekt tot in de hoeken uit
    const r = (this.settings.tip ? d.r * 1.42 : d.r) + 1.5;
    return this.keysIn(d.x - r, d.y - r, d.x + r, d.y + r);
  }

  private keysIn(x0: number, y0: number, x1: number, y1: number): string[] {
    const out: string[] = [];
    const tx0 = Math.max(0, Math.floor(x0 / DOC_TILE));
    const ty0 = Math.max(0, Math.floor(y0 / DOC_TILE));
    const tx1 = Math.min(Math.ceil(this.docW / DOC_TILE) - 1, Math.floor(x1 / DOC_TILE));
    const ty1 = Math.min(Math.ceil(this.docH / DOC_TILE) - 1, Math.floor(y1 / DOC_TILE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push(tileKey(tx, ty));
    return out;
  }

  /** Penseel optillen: het volgende punt begint een nieuw stuk zonder verbindingslijn. */
  lift() {
    this.last = null;
    this.leftover = 0;
    this.waiting = null;
  }

  /** Eén klik met een punt die de streek volgt: er kwam geen richting meer. Geeft het punt dat nog gezet moet worden. */
  settle(): [number, number] | null {
    const w = this.waiting;
    if (!w) return null;
    this.waiting = null;
    this.last = null;
    this.dyn = { ...this.dyn, followDirection: false };
    return w;
  }

  /** De stempels tussen het vorige punt en (x, y), met variatie en symmetrie. */
  private dabsTo(x: number, y: number): Dab[] {
    const st = this.settings;
    const step = Math.max(0.5, st.size * st.spacing);
    const dabs: Dab[] = [];
    const put = (px: number, py: number) => dabsAt(px, py, this.dir, st.size, st.flow, this.dyn, this.rnd, dabs);
    if (!this.last) {
      if (this.dyn.followDirection) this.waiting = [x, y];
      else put(x, y);
      this.last = [x, y];
    } else {
      const [lx, ly] = this.last;
      const dist = Math.hypot(x - lx, y - ly);
      if (dist > 0) this.dir = Math.atan2(y - ly, x - lx);
      if (this.waiting) {
        if (dist < 1) return [];
        put(...this.waiting);
        this.waiting = null;
      }
      let t = step - this.leftover;
      while (t <= dist) {
        put(lx + ((x - lx) * t) / dist, ly + ((y - ly) * t) / dist);
        t += step;
      }
      this.leftover = dist - (t - step);
      this.last = [x, y];
    }
    return applySymmetry(dabs, st.sym);
  }

  /** Voegt een stuk streek toe; geeft de gewijzigde tegelsleutels terug. */
  addPoint(x: number, y: number): string[] {
    const dabs = this.planned ?? this.dabsTo(x, y);
    this.planned = null;
    return dabs.length ? this.paint(dabs) : [];
  }

  private paint(dabs: Dab[]): string[] {
    const st = this.settings;
    const d = this.gpu.device;
    const N = 8;
    const byTile = new Map<string, number[]>();
    for (const b of dabs) {
      for (const k of this.keysOf(b)) {
        const [tx, ty] = k.split(',').map(Number);
        let list = byTile.get(k);
        if (!list) byTile.set(k, (list = []));
        list.push(b.x - tx * DOC_TILE, b.y - ty * DOC_TILE, b.r, st.aliased ? 2 : st.hardness, b.flow, b.angle, b.round, (b.fx ? 1 : 0) + (b.fy ? 2 : 0));
      }
    }
    const total = [...byTile.values()].reduce((s, l) => s + l.length, 0);
    if (!total) return [];
    const bytes = total * 4;
    if (!this.dabBuf || this.dabBuf.size < bytes) {
      this.dabBuf?.destroy();
      this.dabBuf = d.createBuffer({ size: Math.max(bytes, 4096) * 2, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    }
    const all = new Float32Array(total);
    let off = 0;
    const ranges: [string, number, number][] = [];
    for (const [k, list] of byTile) {
      all.set(list, off);
      ranges.push([k, off / N, list.length / N]);
      off += list.length;
    }
    d.queue.writeBuffer(this.dabBuf, 0, all);
    const sizeU = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const tip = st.tip ? this.gpu.tips.get(st.tip.id) : undefined;
    d.queue.writeBuffer(sizeU, 0, new Float32Array([TILE, TILE, tip ? tip.width : 0, tip ? tip.height : 0]));
    const enc = d.createCommandEncoder();
    const changed: string[] = [];
    const bind = d.createBindGroup({
      layout: this.gpu.dabPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sizeU } },
        { binding: 1, resource: (tip ?? this.gpu.dummyMask).createView() },
        { binding: 2, resource: this.gpu.tipSampler },
      ],
    });
    for (const [k, first, count] of ranges) {
      const t = this.tileFor(k);
      if (!t) continue;
      const rp = enc.beginRenderPass({ colorAttachments: [{ view: t.stroke.createView(), loadOp: 'load', storeOp: 'store' }] });
      rp.setPipeline(this.gpu.dabPipeline);
      rp.setBindGroup(0, bind);
      rp.setVertexBuffer(0, this.dabBuf);
      rp.draw(6, count, 0, first);
      rp.end();
      this.apply(enc, t);
      changed.push(k);
    }
    d.queue.submit([enc.finish()]);
    sizeU.destroy();
    return changed;
  }

  private tileFor(k: string): StrokeTile | null {
    let t = this.tiles.get(k);
    if (t) return t;
    const orig = this.target.tiles[k];
    if (typeof orig === 'string' && !this.store.get(orig)) return null; // origineel nog niet geladen
    const sr = this.target.sel?.[k];
    if (typeof sr === 'string' && !this.store.get(sr)) return null; // selectie nog niet geladen
    let src: GPUTexture | undefined;
    if (this.target.kind === 'pixel' && this.target.clone) {
      const s = this.target.clone.shifted(k);
      if (!s) return null; // bron nog niet geladen
      src = s;
    }
    const stroke = this.gpu.tex(MASK_FORMAT, TILE, TILE);
    const kind = this.target.kind === 'pixel' ? 'color' : 'mask';
    const { id, tex } = this.store.create(kind);
    t = { key: k, stroke, orig, newId: id, newTex: tex, src };
    this.tiles.set(k, t);
    return t;
  }

  private apply(enc: GPUCommandEncoder, t: StrokeTile) {
    const d = this.gpu.device;
    const isMask = this.target.kind === 'mask';
    const pipe = isMask ? this.gpu.applyMask : this.gpu.applyColor;
    let solid: number[];
    let origView: GPUTextureView;
    let hasOrig = 0;
    if (typeof t.orig === 'string') {
      origView = this.store.get(t.orig)!.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      hasOrig = 1;
      solid = [0, 0, 0, 0];
    } else {
      origView = (isMask ? this.gpu.dummyMask : this.gpu.dummyColor).createView();
      if (t.orig === undefined) solid = isMask ? [(this.target as { fill: number }).fill, 0, 0, 1] : [0, 0, 0, 0];
      else if (typeof t.orig === 'object' && 'solid' in t.orig) solid = Array.isArray(t.orig.solid) ? [...t.orig.solid] : [t.orig.solid as number, 0, 0, 1];
      else solid = [0, 0, 0, 0];
    }
    const data = this.applyBase.slice(0);
    new Uint32Array(data)[5] = hasOrig;
    new Float32Array(data).set(solid, 8);
    if (this.grain) {
      const [tx, ty] = t.key.split(',').map(Number);
      new Float32Array(data).set([tx * DOC_TILE, ty * DOC_TILE], 28);
    }
    // selectie: zonder selectie overal 1, anders de waarde van de selectietegel (ontbreekt = 0)
    let selView = this.gpu.dummyMask.createView();
    const sel = this.target.sel;
    if (!sel) new Float32Array(data)[12] = 1;
    else {
      const r = sel[t.key];
      if (typeof r === 'string') {
        selView = this.store.get(r)!.createView({ baseMipLevel: 0, mipLevelCount: 1 });
        new Uint32Array(data)[7] = 1;
      } else new Float32Array(data)[12] = r ? r.solid : 0;
    }
    const u = d.createBuffer({ size: APPLY_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(u, 0, data);
    const bg = d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: u } },
        { binding: 1, resource: origView },
        { binding: 2, resource: t.stroke.createView() },
        { binding: 3, resource: selView },
        { binding: 4, resource: (t.src ?? this.gpu.dummyColor).createView() },
        { binding: 5, resource: (this.grain ?? this.gpu.dummyMask).createView() },
        { binding: 6, resource: this.gpu.repeatSampler },
      ],
    });
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: t.newTex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, bg);
    rp.draw(3);
    rp.end();
    this.gpu.genMips(enc, t.newTex, isMask);
    this.store.touch(t.newId);
    // de buffer wordt na deze opdrachten niet meer gebruikt
    queueMicrotask(() => this.gpu.device.queue.onSubmittedWorkDone().then(() => u.destroy()));
  }

  /** Gebied (in documentpixels, tegels van de streek) en de dekking van de streek daarin. */
  private strokeRegion() {
    const tiles = [...this.tiles.values()];
    const pos = tiles.map((t) => t.key.split(',').map(Number) as [number, number]);
    const tx0 = Math.min(...pos.map((p) => p[0])), ty0 = Math.min(...pos.map((p) => p[1]));
    const tx1 = Math.max(...pos.map((p) => p[0])), ty1 = Math.max(...pos.map((p) => p[1]));
    const x = tx0 * DOC_TILE, y = ty0 * DOC_TILE;
    return { tiles, pos, x, y, w: Math.min(this.docW, (tx1 + 1) * DOC_TILE) - x, h: Math.min(this.docH, (ty1 + 1) * DOC_TILE) - y };
  }

  /** Sleutels van de tegels die deze streek raakt. */
  get keys(): string[] {
    return [...this.tiles.keys()];
  }

  /** Dekking van de streek (half floats, 1 kanaal) in gebied R (x/y op tegelgrens). */
  async coverage(R: { x: number; y: number; w: number; h: number }): Promise<Uint16Array> {
    const out = new Uint16Array(R.w * R.h);
    await Promise.all(
      [...this.tiles.values()].map(async (t) => {
        const [tx, ty] = t.key.split(',').map(Number);
        const x0 = tx * DOC_TILE - R.x, y0 = ty * DOC_TILE - R.y;
        if (x0 < 0 || y0 < 0 || x0 >= R.w || y0 >= R.h) return;
        const w = Math.min(DOC_TILE, R.w - x0), h = Math.min(DOC_TILE, R.h - y0);
        const m = new Uint16Array(await this.gpu.readTexture(t.stroke, 2, w, h));
        for (let y = 0; y < h; y++) out.set(m.subarray(y * w, (y + 1) * w), (y0 + y) * R.w + x0);
      }),
    );
    return out;
  }

  /** Zet nieuwe bronpixels (RGBA half floats in gebied R) en past de streek opnieuw toe als klonen. */
  applySource(R: { x: number; y: number; w: number; h: number }, rgba: Uint16Array) {
    const d = this.gpu.device;
    const f = new Float32Array(this.applyBase);
    new Uint32Array(this.applyBase)[4] = 4;
    f[6] = this.settings.opacity;
    const enc = d.createCommandEncoder();
    for (const t of this.tiles.values()) {
      if (!t.src) continue;
      const [tx, ty] = t.key.split(',').map(Number);
      const x0 = tx * DOC_TILE - R.x, y0 = ty * DOC_TILE - R.y;
      const w = Math.min(DOC_TILE, R.w - x0), h = Math.min(DOC_TILE, R.h - y0);
      const part = new Uint16Array(w * h * 4);
      for (let y = 0; y < h; y++) part.set(rgba.subarray(((y0 + y) * R.w + x0) * 4, ((y0 + y) * R.w + x0 + w) * 4), y * w * 4);
      d.queue.writeTexture({ texture: t.src }, part, { bytesPerRow: w * 8 }, [w, h]);
      this.apply(enc, t);
    }
    d.queue.submit([enc.finish()]);
  }

  /**
   * Retoucheerpenseel: na de streek de gekloonde pixels aanpassen aan de omgeving.
   * `solve` rekent (in de beeldmotor) met masker + bestemming + bron en geeft de nieuwe bron terug.
   */
  async heal(solve: (w: number, h: number, payload: Uint16Array) => Promise<Uint16Array>) {
    if (this.target.kind !== 'pixel' || !this.target.clone || !this.tiles.size) return;
    const R = this.strokeRegion();
    const { tiles, pos, x: X, y: Y, w: W, h: H } = R;
    const n = W * H;
    const buf = new Uint16Array(n * 9); // masker, bestemming (4), bron (4)
    buf.set(await this.coverage(R), 0);
    const dest = buf.subarray(n, n * 5), src = buf.subarray(n * 5);
    await Promise.all(
      tiles.map(async (t, i) => {
        const x0 = pos[i][0] * DOC_TILE - X, y0 = pos[i][1] * DOC_TILE - Y;
        const w = Math.min(DOC_TILE, W - x0), h = Math.min(DOC_TILE, H - y0);
        const s = new Uint16Array(await this.gpu.readTexture(t.src!, 8, w, h));
        let o: Uint16Array | null = null;
        const under = this.target.kind === 'pixel' ? this.target.under?.shifted(t.key) : null;
        if (under) o = new Uint16Array(await this.gpu.readTexture(under, 8, w, h));
        else if (typeof t.orig === 'string') o = new Uint16Array(await this.gpu.readTexture(this.store.get(t.orig)!, 8, w, h));
        for (let y = 0; y < h; y++) {
          const row = (y0 + y) * W + x0;
          src.set(s.subarray(y * w * 4, (y + 1) * w * 4), row * 4);
          if (o) dest.set(o.subarray(y * w * 4, (y + 1) * w * 4), row * 4);
          else if (t.orig && typeof t.orig === 'object') {
            const c = (t.orig.solid as number[]).map(halfBits);
            for (let x = 0; x < w; x++) dest.set(c, (row + x) * 4);
          }
        }
      }),
    );
    this.applySource(R, await solve(W, H, buf));
  }

  end() {
    for (const t of this.tiles.values()) t.stroke.destroy();
    this.dabBuf?.destroy();
    if (this.target.kind === 'pixel') {
      this.target.clone?.destroy();
      this.target.under?.destroy();
    }
  }

  /** Streek afbreken: nieuwe tegels weggooien. */
  cancel() {
    this.store.release([...this.tiles.values()].map((t) => t.newId));
    this.end();
  }
}

function halfBits(v: number): number {
  return toHalf(v);
}

/** Keert maskertegels om (wit wordt zwart). Geeft per oud id het nieuwe id. */
export async function invertMaskTiles(gpu: Gpu, store: TileStore, ids: string[]): Promise<Map<string, string>> {
  await store.ensure(ids);
  const d = gpu.device;
  const out = new Map<string, string>();
  const data = new ArrayBuffer(APPLY_BYTES);
  new Uint32Array(data)[4] = 3;
  new Uint32Array(data)[5] = 1;
  new Float32Array(data)[6] = 1;
  new Float32Array(data)[12] = 1;
  const u = d.createBuffer({ size: APPLY_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(u, 0, data);
  const enc = d.createCommandEncoder();
  for (const id of ids) {
    const src = store.get(id);
    if (!src) throw new Error('maskertegel niet beschikbaar');
    const { id: nid, tex } = store.create('mask');
    const bg = d.createBindGroup({
      layout: gpu.applyMask.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: u } },
        { binding: 1, resource: src.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 2, resource: gpu.dummyMask.createView() },
        { binding: 3, resource: gpu.dummyMask.createView() },
        { binding: 4, resource: gpu.dummyColor.createView() },
        { binding: 5, resource: gpu.dummyMask.createView() },
        { binding: 6, resource: gpu.repeatSampler },
      ],
    });
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(gpu.applyMask);
    rp.setBindGroup(0, bg);
    rp.draw(3);
    rp.end();
    gpu.genMips(enc, tex, true);
    out.set(id, nid);
  }
  d.queue.submit([enc.finish()]);
  await d.queue.onSubmittedWorkDone();
  u.destroy();
  return out;
}
