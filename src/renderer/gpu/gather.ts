// Radiaal vervagen, Bewegingsonscherpte en Oppervlak vervagen op de videokaart. De bron komt per blok
// (met de rand die het filter nodig heeft) in één textuur; elke doeltegel is daar een gemiddelde van.
import { COLOR_FORMAT, MIP_LEVELS, TILE, type Gpu } from './gpu';
import { FULLSCREEN_VS } from './shaders';
import type { TileStore } from './tiles';
import type { GatherSpec } from './filterSpec';
import { parseKey, tileKey, type TileRef } from '../../core/document';

const SLOT = 256;
/** tegels per blok (een kant) */
const BLOCK = 4;
/** Zoveel punten per opdracht: kort genoeg om het scherm vlot te houden en op tijd te kunnen stoppen. */
const WORK = 1.5e9;

const FILL_WGSL = /* wgsl */ `
struct U { off: vec2i, tex: u32, premul: u32, solid: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var t: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var c = u.solid;
  if (u.tex == 1u) { c = textureLoad(t, vec2i(pos.xy) - u.off, 0); }
  if (u.premul == 1u) { c = vec4f(c.rgb * c.a, c.a); }
  return c;
}`;

const HEAD = /* wgsl */ `
struct U { tile: vec2i, origin: vec2i, size: vec2i, n: i32, spin: u32, a: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
fn at(p: vec2f) -> vec4f { return textureSampleLevel(t, s, (p - vec2f(u.origin)) / vec2f(textureDimensions(t)), 0.0); }
fn straight(c: vec4f) -> vec4f { if (c.a > 1e-7) { return vec4f(c.rgb / c.a, c.a); } return vec4f(0.0, 0.0, 0.0, c.a); }
`;
const BODY: Record<GatherSpec['kind'], string> = {
  radial: /* wgsl */ `
  let c = u.a.xy;
  let d = p - c;
  let n = i32(clamp(ceil(u.a.z * length(d)), 1.0, f32(u.n)));
  var acc = vec4f(0.0);
  for (var i = 0; i <= n; i++) {
    let k = f32(i) / f32(n);
    if (u.spin == 1u) {
      let w = (k - 0.5) * u.a.z;
      // reeks in plaats van sin/cos: die van de videokaart zijn te grof (tienden van pixels aan de rand); |w| < 0.9
      let q = w * w;
      let sn = w * (1.0 - q / 6.0 * (1.0 - q / 20.0 * (1.0 - q / 42.0 * (1.0 - q / 72.0))));
      let cs = 1.0 - q / 2.0 * (1.0 - q / 12.0 * (1.0 - q / 30.0 * (1.0 - q / 56.0 * (1.0 - q / 90.0))));
      acc += at(c + vec2f(d.x * cs - d.y * sn, d.x * sn + d.y * cs));
    } else { acc += at(c + d * (1.0 - u.a.z * k)); }
  }
  return straight(acc / f32(n + 1));`,
  motion: /* wgsl */ `
  var acc = vec4f(0.0);
  for (var i = 0; i <= u.n; i++) { acc += at(p + u.a.xy * (f32(i) / f32(u.n) - 0.5)); }
  return straight(acc / f32(u.n + 1));`,
  surface: /* wgsl */ `
  let q = vec2i(floor(p));
  let v0 = textureLoad(t, q - u.origin, 0);
  let lo = vec2i(0); let hi = u.size - 1;
  var acc = vec3f(0.0); var sum = vec3f(0.0);
  for (var y = -u.n; y <= u.n; y++) {
    for (var x = -u.n; x <= u.n; x++) {
      let v = textureLoad(t, clamp(q + vec2i(x, y), lo, hi) - u.origin, 0);
      if (v.a <= 0.0) { continue; }
      let w = max(vec3f(1.0) - abs(v.rgb - v0.rgb) * u.a.x, vec3f(0.0));
      acc += v.rgb * w; sum += w;
    }
  }
  return vec4f(select(v0.rgb, acc / sum, sum > vec3f(0.0)), v0.a);`,
};
const shader = (k: GatherSpec['kind']) => `${HEAD}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let g = vec2i(pos.xy) + u.tile;
  if (any(g >= u.size)) { return vec4f(0.0); }
  let p = vec2f(g) + 0.5;
${BODY[k]}
}`;

/** Zoveel pixels rond een stuk zijn nodig; null = het hele beeld. */
const reach = (s: GatherSpec) => (s.kind === 'radial' ? null : s.kind === 'surface' ? s.r : Math.ceil(Math.max(Math.abs(s.dx), Math.abs(s.dy)) / 2) + 2);

export class GpuGather {
  private fill: GPURenderPipeline | null = null;
  private pipes = new Map<string, GPURenderPipeline>();
  constructor(private gpu: Gpu, private tiles: TileStore) {}

  /** Past het beeld in één textuur? (alleen nodig als het filter overal naar kijkt) */
  fits(s: GatherSpec, size: { width: number; height: number }) {
    return reach(s) !== null || Math.max(size.width, size.height) <= this.gpu.device.limits.maxTextureDimension2D;
  }

  private mk(code: string, sampler: boolean) {
    const d = this.gpu.device, F = GPUShaderStage.FRAGMENT;
    const layout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, texture: { sampleType: 'float' } },
        ...(sampler ? [{ binding: 2, visibility: F, sampler: { type: 'filtering' as const } }] : []),
      ],
    });
    return d.createRenderPipeline({
      layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module: d.createShaderModule({ code: FULLSCREEN_VS }), entryPoint: 'vs' },
      fragment: { module: d.createShaderModule({ code }), entryPoint: 'fs', targets: [{ format: COLOR_FORMAT }] },
      primitive: { topology: 'triangle-list' },
    });
  }

  /**
   * Rekent de tegels van een beeld van `size` (op detailniveau `lod`, dus tegels van TILE >> lod). `only`: alleen
   * deze doeltegels. Lege tegels ontbreken in het resultaat; bij afbreken worden nieuwe tegels vrijgegeven.
   */
  async run(input: Record<string, TileRef>, size: { width: number; height: number }, spec: GatherSpec, o: { only?: Set<string>; lod?: number; onProgress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<Record<string, TileRef>> {
    const dev = this.gpu.device, lod = o.lod ?? 0, TS = TILE >> lod;
    const { width, height } = size;
    const nx = Math.ceil(width / TS), ny = Math.ceil(height / TS);
    const R = reach(spec);
    const fill = (this.fill ??= this.mk(FILL_WGSL, false));
    let pipe = this.pipes.get(spec.kind);
    if (!pipe) this.pipes.set(spec.kind, (pipe = this.mk(shader(spec.kind), true)));
    const sampler = dev.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    // welke tegels hebben een uitkomst?
    const keys = Object.keys(input).map(parseKey).filter(([x, y]) => x >= 0 && y >= 0 && x < nx && y < ny);
    const want = new Set<string>();
    if (!keys.length) return {};
    const pad = R === null ? 0 : Math.ceil(R / TS);
    if (spec.kind === 'surface') for (const [x, y] of keys) want.add(tileKey(x, y));
    else if (R === null) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) want.add(tileKey(x, y));
    else for (const [x, y] of keys) for (let j = Math.max(0, y - pad); j <= Math.min(ny - 1, y + pad); j++) for (let i = Math.max(0, x - pad); i <= Math.min(nx - 1, x + pad); i++) want.add(tileKey(i, j));
    if (o.only) for (const k of [...want]) if (!o.only.has(k)) want.delete(k);

    const step = R === null ? Math.max(nx, ny) : BLOCK * (1 << lod);
    const blocks: string[][] = [];
    for (let y = 0; y < ny; y += step) for (let x = 0; x < nx; x += step) {
      const b = [...want].filter((k) => { const [i, j] = parseKey(k); return i >= x && i < x + step && j >= y && j < y + step; });
      if (b.length) blocks.push(b);
    }
    const taps = spec.kind === 'surface' ? (2 * spec.r + 1) ** 2 : spec.kind === 'motion' ? spec.steps + 1 : Math.min(spec.max, Math.ceil(spec.extent * Math.hypot(width, height))) + 1;
    const rows = Math.max(8, Math.min(TS, Math.floor(WORK / (taps * TS))));

    const out: Record<string, TileRef> = {};
    const made: string[] = [];
    let before: Promise<unknown> = Promise.resolve();
    let done = 0;
    const uniform = (list: ArrayBuffer[]) => {
      const b = dev.createBuffer({ size: list.length * SLOT, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const all = new Uint8Array(list.length * SLOT);
      list.forEach((u, i) => all.set(new Uint8Array(u), i * SLOT));
      dev.queue.writeBuffer(b, 0, all);
      return b;
    };
    try {
      for (const block of blocks) {
        const at = block.map(parseKey);
        const lim = (v: number, n: number) => Math.max(0, Math.min(n, v));
        const e = R ?? 0;
        const whole = R === null;
        const x0 = whole ? 0 : lim(Math.min(...at.map((p) => p[0])) * TS - e, width), y0 = whole ? 0 : lim(Math.min(...at.map((p) => p[1])) * TS - e, height);
        const x1 = whole ? width : lim((Math.max(...at.map((p) => p[0])) + 1) * TS + e, width), y1 = whole ? height : lim((Math.max(...at.map((p) => p[1])) + 1) * TS + e, height);
        const src = this.gpu.tex(COLOR_FORMAT, x1 - x0, y1 - y0);
        try {
          const parts: { ref: TileRef; tx: number; ty: number }[] = [];
          for (let ty = Math.floor(y0 / TS); ty * TS < y1; ty++) for (let tx = Math.floor(x0 / TS); tx * TS < x1; tx++) {
            const ref = input[tileKey(tx, ty)];
            if (ref !== undefined) parts.push({ ref, tx, ty });
          }
          // bron vullen, in groepjes zodat tegels van de schijf niet allemaal tegelijk nodig zijn
          for (let i = 0; i < parts.length || i === 0; i += 32) {
            const group = parts.slice(i, i + 32);
            await this.tiles.ensure(group.flatMap((p) => (typeof p.ref === 'string' ? [p.ref] : [])));
            if (o.signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
            const views = group.map(({ ref }) => {
              if (typeof ref !== 'string') return this.gpu.dummyColor.createView();
              const l = this.tiles.level(ref, Math.max(0, lod - this.tiles.base(ref)));
              if (!l) throw new Error('tegel bestaat niet');
              return l.tex.createView({ baseMipLevel: l.mipLevel, mipLevelCount: 1 });
            });
            const u = group.length ? uniform(group.map(({ ref, tx, ty }) => {
              const b = new ArrayBuffer(32);
              new Int32Array(b).set([tx * TS - x0, ty * TS - y0, typeof ref === 'string' ? 1 : 0, spec.kind === 'surface' ? 0 : 1]);
              if (typeof ref !== 'string') new Float32Array(b).set(ref.solid as number[], 4);
              return b;
            })) : null;
            const enc = dev.createCommandEncoder();
            const rp = enc.beginRenderPass({ colorAttachments: [{ view: src.createView(), loadOp: i ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
            rp.setPipeline(fill);
            group.forEach(({ tx, ty }, k) => {
              const l = Math.max(0, tx * TS - x0), t = Math.max(0, ty * TS - y0), r = Math.min(x1 - x0, (tx + 1) * TS - x0), b = Math.min(y1 - y0, (ty + 1) * TS - y0);
              rp.setBindGroup(0, dev.createBindGroup({ layout: fill.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u!, offset: k * SLOT, size: 32 } }, { binding: 1, resource: views[k] }] }));
              rp.setScissorRect(l, t, r - l, b - t);
              rp.draw(3);
            });
            rp.end();
            dev.queue.submit([enc.finish()]);
            u?.destroy();
          }
          const view = src.createView();
          for (const k of block) {
            const [tx, ty] = parseKey(k);
            const { id, tex } = this.tiles.create('color', lod);
            made.push(id);
            out[k] = id;
            const b = new ArrayBuffer(48);
            const n = spec.kind === 'surface' ? spec.r : spec.kind === 'motion' ? spec.steps : spec.max;
            new Int32Array(b).set([tx * TS, ty * TS, x0, y0, width, height, n, spec.kind === 'radial' && spec.spin ? 1 : 0]);
            new Float32Array(b).set(spec.kind === 'surface' ? [1 / spec.t] : spec.kind === 'motion' ? [spec.dx, spec.dy] : [width * spec.cx, height * spec.cy, spec.extent], 8);
            const u = uniform([b]);
            const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u, size: 48 } }, { binding: 1, resource: view }, { binding: 2, resource: sampler }] });
            const th = Math.min(TS, height - ty * TS);
            for (let y = 0; y < th; y += rows) {
              if (o.signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
              const enc = dev.createCommandEncoder();
              const rp = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: y ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
              rp.setPipeline(pipe);
              rp.setBindGroup(0, bg);
              rp.setScissorRect(0, y, TS, Math.min(rows, th - y));
              rp.draw(3);
              rp.end();
              if (y + rows >= th) this.gpu.genMips(enc, tex, false);
              dev.queue.submit([enc.finish()]);
              const prev = before;
              before = dev.queue.onSubmittedWorkDone();
              await prev;
            }
            u.destroy();
            o.onProgress?.(++done / (want.size + 1));
          }
          await before;
        } finally {
          src.destroy();
        }
      }
      // tegels waar niets in terechtkwam niet bewaren
      const list = spec.kind === 'surface' || keys.length === nx * ny ? [] : Object.entries(out) as [string, string][];
      if (list.length) {
        const empty: string[] = [];
        await this.tiles.readRects('color', list.map(([, id]) => ({ id, x: 0, y: 0, w: 1, h: 1 })), MIP_LEVELS - 1, (i, px) => { if (!(px[3] & 0x7fff)) empty.push(list[i][0]); });
        for (const k of empty) {
          this.tiles.release([out[k] as string]);
          delete out[k];
        }
      }
      return out;
    } catch (err) {
      this.tiles.release(made);
      throw err;
    }
  }
}
