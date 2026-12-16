// Penseel en gum. Elke streek schildert eerst in een streekbuffer per tegel; die wordt
// samen met de originele tegel in een NIEUWE tegel verwerkt. Het origineel blijft dus
// ongewijzigd bestaan voor ongedaan maken.
import { Gpu, MASK_FORMAT, TILE } from './gpu';
import type { TileStore } from './tiles';
import type { CloneSource } from './clone';
import { toHalf } from '../../core/half';
import { TILE as DOC_TILE, tileKey, type MaskTileRef, type TileRef } from '../../core/document';

export interface BrushSettings {
  size: number; // diameter in documentpixels
  hardness: number; // 0..1
  opacity: number; // 0..1, maximum voor de hele streek
  flow: number; // 0..1 per stempel
  spacing: number; // fractie van de diameter
  /** vloeiing 0..1 (touwtje, alleen in de interface gebruikt) */
  smoothing?: number;
}

export type StrokeTarget = (
  | {
      kind: 'pixel';
      tiles: Record<string, TileRef>;
      color: [number, number, number];
      erase: boolean;
      /** kloonstempel / retoucheerpenseel: pixels uit deze bron */
      clone?: CloneSource;
      /** tegenhouden / doordrukken; range 0 = schaduwen, 1 = middentonen, 2 = hooglichten */
      tone?: { mode: 'dodge' | 'burn'; exposure: number; range: 0 | 1 | 2 };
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
  newTex: GPUTexture;
  /** verschoven kloonbron voor deze tegel */
  src?: GPUTexture;
}

export class Stroke {
  private tiles = new Map<string, StrokeTile>();
  private last: [number, number] | null = null;
  private leftover = 0;
  private dabBuf: GPUBuffer | null = null;
  private applyBase: ArrayBuffer;

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private target: StrokeTarget,
    private settings: BrushSettings,
    private docW: number,
    private docH: number,
  ) {
    const a = new ArrayBuffer(64);
    this.applyBase = a;
    const f = new Float32Array(a);
    const u = new Uint32Array(a);
    if (target.kind === 'pixel') {
      f.set([...target.color, 1], 0);
      u[4] = target.erase ? 1 : target.clone ? 4 : target.tone ? (target.tone.mode === 'dodge' ? 5 : 6) : 0;
      if (target.tone) {
        f[13] = target.tone.exposure;
        f[14] = target.tone.range;
      }
    } else {
      f.set([target.value, 0, 0, 1], 0);
      u[4] = 2;
    }
    f[6] = settings.opacity;
  }

  /** De tegels die door deze streek vervangen zijn: sleutel -> nieuw tegel-id. */
  get replaced(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, t] of this.tiles) out[k] = t.newId;
    return out;
  }

  /** Tegel-id's die tijdens de streek nodig zijn (originelen moeten geladen zijn). */
  origIdsAround(x: number, y: number): string[] {
    const r = this.settings.size / 2 + 2;
    const ids: string[] = [];
    const keys = this.keysIn(x - r, y - r, x + r, y + r);
    for (const k of keys) {
      const o = this.target.tiles[k];
      if (typeof o === 'string') ids.push(o);
      const sr = this.target.sel?.[k];
      if (typeof sr === 'string') ids.push(sr);
    }
    if (this.target.kind === 'pixel' && this.target.clone) ids.push(...this.target.clone.neededIds(keys));
    return ids;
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

  /** Voegt een stuk streek toe; geeft de gewijzigde tegelsleutels terug. */
  addPoint(x: number, y: number): string[] {
    const st = this.settings;
    const step = Math.max(0.5, st.size * st.spacing);
    const dabs: [number, number][] = [];
    if (!this.last) {
      dabs.push([x, y]);
      this.last = [x, y];
    } else {
      const [lx, ly] = this.last;
      const dist = Math.hypot(x - lx, y - ly);
      let t = step - this.leftover;
      while (t <= dist) {
        dabs.push([lx + ((x - lx) * t) / dist, ly + ((y - ly) * t) / dist]);
        t += step;
      }
      this.leftover = dist - (t - step);
      this.last = [x, y];
    }
    if (!dabs.length) return [];
    return this.paint(dabs);
  }

  private paint(dabs: [number, number][]): string[] {
    const st = this.settings;
    const r = st.size / 2;
    const d = this.gpu.device;
    const byTile = new Map<string, number[]>();
    for (const [x, y] of dabs) {
      for (const k of this.keysIn(x - r - 1, y - r - 1, x + r + 1, y + r + 1)) {
        const [tx, ty] = k.split(',').map(Number);
        let list = byTile.get(k);
        if (!list) byTile.set(k, (list = []));
        list.push(x - tx * DOC_TILE, y - ty * DOC_TILE, r, st.hardness, st.flow);
      }
    }
    const total = [...byTile.values()].reduce((s, l) => s + l.length, 0);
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
      ranges.push([k, off / 5, list.length / 5]);
      off += list.length;
    }
    d.queue.writeBuffer(this.dabBuf, 0, all);
    const sizeU = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(sizeU, 0, new Float32Array([TILE, TILE, 0, 0]));
    const enc = d.createCommandEncoder();
    const changed: string[] = [];
    for (const [k, first, count] of ranges) {
      const t = this.tileFor(k);
      if (!t) continue;
      const rp = enc.beginRenderPass({ colorAttachments: [{ view: t.stroke.createView(), loadOp: 'load', storeOp: 'store' }] });
      rp.setPipeline(this.gpu.dabPipeline);
      rp.setBindGroup(0, d.createBindGroup({ layout: this.gpu.dabPipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: sizeU } }] }));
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
    const u = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(u, 0, data);
    const bg = d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: u } },
        { binding: 1, resource: origView },
        { binding: 2, resource: t.stroke.createView() },
        { binding: 3, resource: selView },
        { binding: 4, resource: (t.src ?? this.gpu.dummyColor).createView() },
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

  /**
   * Retoucheerpenseel: na de streek de gekloonde pixels aanpassen aan de omgeving.
   * `solve` rekent (in de beeldmotor) met masker + bestemming + bron en geeft de nieuwe bron terug.
   */
  async heal(solve: (w: number, h: number, payload: Uint16Array) => Promise<Uint16Array>) {
    if (this.target.kind !== 'pixel' || !this.target.clone) return;
    const tiles = [...this.tiles.values()];
    if (!tiles.length) return;
    const pos = tiles.map((t) => t.key.split(',').map(Number) as [number, number]);
    const tx0 = Math.min(...pos.map((p) => p[0])), ty0 = Math.min(...pos.map((p) => p[1]));
    const tx1 = Math.max(...pos.map((p) => p[0])), ty1 = Math.max(...pos.map((p) => p[1]));
    const X = tx0 * DOC_TILE, Y = ty0 * DOC_TILE;
    const W = Math.min(this.docW, (tx1 + 1) * DOC_TILE) - X, H = Math.min(this.docH, (ty1 + 1) * DOC_TILE) - Y;
    const n = W * H;
    const buf = new Uint16Array(n * 9); // masker, bestemming (4), bron (4)
    const dest = buf.subarray(n, n * 5), src = buf.subarray(n * 5);
    await Promise.all(
      tiles.map(async (t, i) => {
        const x0 = pos[i][0] * DOC_TILE - X, y0 = pos[i][1] * DOC_TILE - Y;
        const w = Math.min(DOC_TILE, W - x0), h = Math.min(DOC_TILE, H - y0);
        const m = new Uint16Array(await this.gpu.readTexture(t.stroke, 2, w, h));
        const s = new Uint16Array(await this.gpu.readTexture(t.src!, 8, w, h));
        let o: Uint16Array | null = null;
        if (typeof t.orig === 'string') o = new Uint16Array(await this.gpu.readTexture(this.store.get(t.orig)!, 8, w, h));
        for (let y = 0; y < h; y++) {
          const row = (y0 + y) * W + x0;
          buf.set(m.subarray(y * w, (y + 1) * w), row);
          src.set(s.subarray(y * w * 4, (y + 1) * w * 4), row * 4);
          if (o) dest.set(o.subarray(y * w * 4, (y + 1) * w * 4), row * 4);
          else if (t.orig && typeof t.orig === 'object') {
            const c = (t.orig.solid as number[]).map(halfBits);
            for (let x = 0; x < w; x++) dest.set(c, (row + x) * 4);
          }
        }
      }),
    );
    const healed = await solve(W, H, buf);
    const d = this.gpu.device;
    const enc = d.createCommandEncoder();
    tiles.forEach((t, i) => {
      const x0 = pos[i][0] * DOC_TILE - X, y0 = pos[i][1] * DOC_TILE - Y;
      const w = Math.min(DOC_TILE, W - x0), h = Math.min(DOC_TILE, H - y0);
      const part = new Uint16Array(w * h * 4);
      for (let y = 0; y < h; y++) part.set(healed.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
      d.queue.writeTexture({ texture: t.src! }, part, { bytesPerRow: w * 8 }, [w, h]);
      this.apply(enc, t);
    });
    d.queue.submit([enc.finish()]);
  }

  end() {
    for (const t of this.tiles.values()) t.stroke.destroy();
    this.dabBuf?.destroy();
    if (this.target.kind === 'pixel') this.target.clone?.destroy();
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
  const data = new ArrayBuffer(64);
  new Uint32Array(data)[4] = 3;
  new Uint32Array(data)[5] = 1;
  new Float32Array(data)[6] = 1;
  new Float32Array(data)[12] = 1;
  const u = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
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
