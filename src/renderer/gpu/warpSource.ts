// Kloonbron met schaal, draaiing of perspectief: elke doeltegel wordt met een projectieve afbeelding
// uit de brontegels gehaald (bicubisch, en uit een verkleind niveau als de bron veel groter is).
import { COLOR_FORMAT, Gpu, TILE } from './gpu';
import type { TileStore } from './tiles';
import { tilesNeeded, type Compositor } from './compositor';
import type { CloneSampling, StrokeSource } from './clone';
import { applyH } from '../../core/homography';
import { parseKey, tileKey } from '../../core/document';

const LEVELS = 5;

export class WarpSource implements StrokeSource {
  private src = new Map<string, GPUTexture | null>();
  private owned: GPUTexture[] = [];

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private compositor: Compositor,
    private sampling: CloneSampling,
    /** afmetingen van het document waar de bron in ligt */
    private docW: number,
    private docH: number,
    /** doelpixel -> bronpixel */
    private m: number[],
    /** punt waar de afbeelding zeker klopt (bepaalt de kant van de horizon) */
    private ref: [number, number],
  ) {}

  /** Het brongebied (tegels) en het verkleinde niveau voor een doeltegel. */
  private area(key: string): { x0: number; y0: number; x1: number; y1: number; lod: number } | null {
    const [tx, ty] = parseKey(key);
    const m = this.m;
    const side = Math.sign(m[6] * this.ref[0] + m[7] * this.ref[1] + m[8]) || 1;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, scale = Infinity;
    const N = 8;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = (tx + i / N) * TILE, y = (ty + j / N) * TILE;
      if ((m[6] * x + m[7] * y + m[8]) * side <= 1e-9) continue;
      const p = applyH(m, [x, y]);
      if (p[0] < -TILE || p[1] < -TILE || p[0] > this.docW + TILE || p[1] > this.docH + TILE) {
        x0 = Math.min(x0, Math.max(0, Math.min(this.docW, p[0])));
        x1 = Math.max(x1, Math.max(0, Math.min(this.docW, p[0])));
        y0 = Math.min(y0, Math.max(0, Math.min(this.docH, p[1])));
        y1 = Math.max(y1, Math.max(0, Math.min(this.docH, p[1])));
        continue;
      }
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
      const a = applyH(m, [x + 1, y]), b = applyH(m, [x, y + 1]);
      scale = Math.min(scale, Math.max(Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(b[0] - p[0], b[1] - p[1])));
    }
    if (x0 === Infinity) return null;
    let lod = scale === Infinity ? 0 : Math.max(0, Math.min(LEVELS - 1, Math.round(Math.log2(Math.max(1, scale)))));
    const pad = 4 << lod;
    const nx = Math.ceil(this.docW / TILE), ny = Math.ceil(this.docH / TILE);
    const r = { x0: Math.max(0, Math.floor((x0 - pad) / TILE)), y0: Math.max(0, Math.floor((y0 - pad) / TILE)), x1: Math.min(nx - 1, Math.floor((x1 + pad) / TILE)), y1: Math.min(ny - 1, Math.floor((y1 + pad) / TILE)) };
    if (r.x1 < r.x0 || r.y1 < r.y0) return null;
    // vlak bij de horizon kan het brongebied reusachtig worden: dan grover lezen
    while (Math.max(r.x1 - r.x0, r.y1 - r.y0) + 1 > 8 << lod && lod < LEVELS - 1) lod++;
    return { ...r, lod };
  }

  private keys(a: { x0: number; y0: number; x1: number; y1: number }): string[] {
    const out: string[] = [];
    for (let y = a.y0; y <= a.y1; y++) for (let x = a.x0; x <= a.x1; x++) out.push(tileKey(x, y));
    return out;
  }

  async prepare(destKeys: string[]) {
    if (this.sampling.kind === 'all') await this.compositor.prepareGuides(this.sampling.program);
    const ids = new Set<string>();
    for (const d of destKeys) {
      const a = this.area(d);
      if (!a) continue;
      for (const k of this.keys(a)) {
        if (this.src.has(k)) continue;
        if (this.sampling.kind === 'layer') {
          const r = this.sampling.tiles[k];
          if (typeof r === 'string') ids.add(r);
        } else for (const id of tilesNeeded(this.sampling.program, k)) ids.add(id);
      }
    }
    const need = [...ids].filter((id) => !this.store.get(id));
    if (need.length) await this.store.ensure(need);
  }

  private tile(k: string): GPUTexture | null | undefined {
    if (this.src.has(k)) return this.src.get(k)!;
    const d = this.gpu.device;
    let t: GPUTexture | null = null;
    if (this.sampling.kind === 'layer') {
      const r = this.sampling.tiles[k];
      if (typeof r === 'string') {
        t = this.store.level(r, 1) && this.store.get(r); // ook de verkleinde versies
        if (!t) return undefined;
      } else if (r) {
        t = this.gpu.tex(COLOR_FORMAT, TILE, TILE, LEVELS);
        this.owned.push(t);
        const [r0, g0, b0, a0] = r.solid;
        const enc = d.createCommandEncoder();
        enc.beginRenderPass({ colorAttachments: [{ view: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: { r: r0, g: g0, b: b0, a: a0 } }] }).end();
        this.gpu.genMips(enc, t, false);
        d.queue.submit([enc.finish()]);
      }
    } else {
      const flat = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
      if (!this.compositor.composeInto(this.sampling.program, k, flat)) {
        flat.destroy();
        return undefined;
      }
      t = this.gpu.tex(COLOR_FORMAT, TILE, TILE, LEVELS);
      this.owned.push(t);
      const enc = d.createCommandEncoder();
      enc.copyTextureToTexture({ texture: flat }, { texture: t }, [TILE, TILE]);
      this.gpu.genMips(enc, t, false);
      d.queue.submit([enc.finish()]);
      void d.queue.onSubmittedWorkDone().then(() => flat.destroy());
    }
    this.src.set(k, t);
    return t;
  }

  shifted(destKey: string): GPUTexture | null {
    const d = this.gpu.device;
    const out = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
    const enc = d.createCommandEncoder();
    const a = this.area(destKey);
    if (!a) {
      enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
      d.queue.submit([enc.finish()]);
      this.owned.push(out);
      return out;
    }
    const parts: [number, number, GPUTexture][] = [];
    for (const k of this.keys(a)) {
      const t = this.tile(k);
      if (t === undefined) {
        out.destroy();
        return null;
      }
      const [x, y] = parseKey(k);
      if (t) parts.push([x, y, t]);
    }
    const T = TILE >> a.lod;
    const W = (a.x1 - a.x0 + 1) * T, H = (a.y1 - a.y0 + 1) * T;
    const atlas = this.gpu.tex(COLOR_FORMAT, W, H);
    enc.beginRenderPass({ colorAttachments: [{ view: atlas.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
    for (const [x, y, t] of parts) enc.copyTextureToTexture(this.gpu.level(t, a.lod), { texture: atlas, origin: [(x - a.x0) * T, (y - a.y0) * T] }, [T, T]);
    // de matrix rekent met de pixel binnen de doeltegel
    const [tx, ty] = parseKey(destKey);
    const ox = tx * TILE, oy = ty * TILE, m = this.m;
    const side = Math.sign(m[6] * this.ref[0] + m[7] * this.ref[1] + m[8]) || 1;
    const row = (i: number) => [m[i], m[i + 1], m[i] * ox + m[i + 1] * oy + m[i + 2]];
    const u = d.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(u, 0, new Float32Array([...row(0), 0, ...row(3), 0, ...row(6), side, a.x0 * TILE, a.y0 * TILE, 1 / (1 << a.lod), 0, W, H, this.docW, this.docH]));
    const pipe = this.gpu.warpPipeline;
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: atlas.createView() }] }));
    rp.draw(3);
    rp.end();
    d.queue.submit([enc.finish()]);
    void d.queue.onSubmittedWorkDone().then(() => { atlas.destroy(); u.destroy(); });
    this.owned.push(out);
    return out;
  }

  destroy() {
    for (const t of this.owned) t.destroy();
    this.owned = [];
    this.src.clear();
  }
}
