// Bron voor de kloonstempel en het retoucheerpenseel: levert per doeltegel een textuur met
// de bronpixels die bij die tegel horen (bron = doel + verschuiving). De bron is de toestand
// van vóór de streek (tegels veranderen nooit), dus er ontstaat geen herhaling in de streek zelf.
import { COLOR_FORMAT, Gpu, TILE } from './gpu';
import type { TileStore } from './tiles';
import { tilesNeeded, type Compositor, type Program } from './compositor';
import { parseKey, tileKey, type TileRef } from '../../core/document';

/** Wat een streek nodig heeft van een bron: kloonbron, gefilterde laag, patroon ... */
export interface StrokeSource {
  /** Laadt alles wat voor deze doeltegels nodig is. */
  prepare(destKeys: string[]): Promise<void>;
  /** De bronpixels van een doeltegel, of null als nog niet alles geladen is. */
  shifted(destKey: string): GPUTexture | null;
  destroy(): void;
}

export type CloneSampling = { kind: 'layer'; tiles: Record<string, TileRef> } | { kind: 'all'; program: Program };

export class CloneSource implements StrokeSource {
  /** brontegels (sleutel -> textuur, of null = transparant) */
  private srcTiles = new Map<string, GPUTexture | null>();
  private owned: GPUTexture[] = [];
  readonly offset: [number, number];
  /** rand rond elke tegel die een filter nodig heeft */
  private apron: number;

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private compositor: Compositor,
    private sampling: CloneSampling,
    private docW: number,
    private docH: number,
    offset: [number, number],
    /** vervagen/verscherpen: de bron is de gefilterde laag zelf (offset 0) */
    private filter?: { kind: 'blur' | 'sharpen'; amount: number },
  ) {
    this.offset = [Math.round(offset[0]), Math.round(offset[1])];
    this.apron = filter ? 8 : 0;
  }

  /** Sleutels van de brontegels die een doeltegel nodig heeft. */
  sourceKeys(destKey: string): string[] {
    const [tx, ty] = parseKey(destKey);
    const A = this.apron;
    const x0 = tx * TILE + this.offset[0] - A, y0 = ty * TILE + this.offset[1] - A;
    const out: string[] = [];
    const nx = Math.ceil(this.docW / TILE), ny = Math.ceil(this.docH / TILE);
    for (let sy = Math.floor(y0 / TILE); sy * TILE < y0 + TILE + 2 * A; sy++)
      for (let sx = Math.floor(x0 / TILE); sx * TILE < x0 + TILE + 2 * A; sx++) if (sx >= 0 && sy >= 0 && sx < nx && sy < ny) out.push(tileKey(sx, sy));
    return out;
  }

  async prepare(destKeys: string[]) {
    if (this.sampling.kind === 'all') await this.compositor.prepareGuides(this.sampling.program);
    const need = this.neededIds(destKeys).filter((id) => !this.store.get(id));
    if (need.length) await this.store.ensure(need);
  }

  /** Tegel-id's die geladen moeten zijn voor deze doeltegels. */
  private neededIds(destKeys: string[]): string[] {
    const ids = new Set<string>();
    for (const dk of destKeys)
      for (const k of this.sourceKeys(dk)) {
        if (this.sampling.kind === 'layer') {
          const r = this.sampling.tiles[k];
          if (typeof r === 'string') ids.add(r);
        } else for (const id of tilesNeeded(this.sampling.program, k)) ids.add(id);
      }
    return [...ids];
  }

  /** Brontegel als textuur; undefined als die nog niet geladen is. */
  private sourceTile(k: string): GPUTexture | null | undefined {
    if (this.srcTiles.has(k)) return this.srcTiles.get(k)!;
    let t: GPUTexture | null;
    if (this.sampling.kind === 'layer') {
      const r = this.sampling.tiles[k];
      if (r === undefined) t = null;
      else if (typeof r === 'string') {
        const tex = this.store.get(r);
        if (!tex) return undefined;
        t = tex;
      } else {
        // effen tegel: een textuur vullen met die kleur
        t = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
        this.owned.push(t);
        const enc = this.gpu.device.createCommandEncoder();
        const [r0, g0, b0, a0] = r.solid;
        enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: r0, g: g0, b: b0, a: a0 } }] }).end();
        this.gpu.device.queue.submit([enc.finish()]);
      }
    } else {
      t = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
      if (!this.compositor.composeInto(this.sampling.program, k, t)) {
        t.destroy();
        return undefined;
      }
      this.owned.push(t);
    }
    this.srcTiles.set(k, t);
    return t;
  }

  /** Verschoven bron voor een doeltegel, of null als nog niet alles geladen is. */
  shifted(destKey: string): GPUTexture | null {
    const keys = this.sourceKeys(destKey);
    const tiles: [string, GPUTexture | null][] = [];
    for (const k of keys) {
      const t = this.sourceTile(k);
      if (t === undefined) return null;
      tiles.push([k, t]);
    }
    const [tx, ty] = parseKey(destKey);
    const A = this.apron;
    const W = TILE + 2 * A;
    const ox = tx * TILE + this.offset[0] - A, oy = ty * TILE + this.offset[1] - A;
    const out = this.gpu.tex(COLOR_FORMAT, W, W);
    if (A) this.temp.push(out);
    else this.owned.push(out);
    const enc = this.gpu.device.createCommandEncoder();
    enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
    for (const [k, t] of tiles) {
      if (!t) continue;
      const [sx, sy] = parseKey(k);
      // overlap van brontegel en het gebied [ox, ox+TILE) x [oy, oy+TILE), binnen het document
      const x0 = Math.max(sx * TILE, ox, 0), y0 = Math.max(sy * TILE, oy, 0);
      const x1 = Math.min((sx + 1) * TILE, ox + W, this.docW), y1 = Math.min((sy + 1) * TILE, oy + W, this.docH);
      if (x1 <= x0 || y1 <= y0) continue;
      enc.copyTextureToTexture(
        { texture: t, mipLevel: 0, origin: [x0 - sx * TILE, y0 - sy * TILE] },
        { texture: out, mipLevel: 0, origin: [x0 - ox, y0 - oy] },
        [x1 - x0, y1 - y0],
      );
    }
    if (!this.filter) {
      this.gpu.device.queue.submit([enc.finish()]);
      return out;
    }
    // gefilterde tegel uit het venster met rand; buiten het document wordt de rand herhaald
    const res = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
    this.owned.push(res);
    const u = this.gpu.device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.temp.push(u);
    const vx0 = Math.max(0, -ox), vy0 = Math.max(0, -oy);
    const vx1 = Math.min(W, this.docW - ox), vy1 = Math.min(W, this.docH - oy);
    this.gpu.device.queue.writeBuffer(u, 0, new Float32Array([A, this.filter.kind === 'sharpen' ? 1 : 0, this.filter.amount, 0, vx0, vy0, vx1, vy1]));
    const pipe = this.gpu.filterColor;
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: res.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, this.gpu.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: out.createView() }, { binding: 1, resource: { buffer: u } }] }));
    rp.draw(3);
    rp.end();
    this.gpu.device.queue.submit([enc.finish()]);
    const temp = this.temp.splice(0);
    this.gpu.device.queue.onSubmittedWorkDone().then(() => temp.forEach((t) => t.destroy()));
    return res;
  }

  private temp: (GPUTexture | GPUBuffer)[] = [];

  destroy() {
    for (const t of this.owned) t.destroy();
    this.owned = [];
    this.srcTiles.clear();
  }
}
