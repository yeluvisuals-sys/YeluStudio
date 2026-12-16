// Bewerkingen per tegel op de videokaart voor selecties en maskers: combineren, omkeren,
// vullen/wissen binnen een selectie, en de "marcherende mieren" rond een selectie tekenen.
import { Gpu, COLOR_FORMAT, MASK_FORMAT, TILE } from './gpu';
import { FULLSCREEN_VS as FULLSCREEN_VS_CODE } from './shaders';
import type { TileStore } from './tiles';
import type { MaskTileRef, TileRef } from '../../core/document';

export const MASKOP_WGSL = /* wgsl */ `
struct U { mode: u32, hasA: u32, hasB: u32, _p: u32, aSolid: vec4f, bSolid: vec4f, color: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var tb: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var a = u.aSolid;
  if (u.hasA == 1u) { a = textureLoad(ta, p, 0); }
  var b = u.bSolid.r;
  if (u.hasB == 1u) { b = textureLoad(tb, p, 0).r; }
  switch (u.mode) {
    // maskeruitvoer (alleen .r telt)
    case 0u: { return vec4f(b, 0.0, 0.0, 1.0); }
    case 1u: { return vec4f(max(a.r, b), 0.0, 0.0, 1.0); }
    case 2u: { return vec4f(a.r * (1.0 - b), 0.0, 0.0, 1.0); }
    case 3u: { return vec4f(min(a.r, b), 0.0, 0.0, 1.0); }
    case 4u: { return vec4f(1.0 - a.r, 0.0, 0.0, 1.0); }
    case 5u: { return vec4f(mix(a.r, u.color.r, b), 0.0, 0.0, 1.0); }
    // kleuruitvoer
    case 10u: { // vullen met kleur binnen de selectie (b), "normaal" erover
      let k = clamp(b * u.color.a, 0.0, 1.0);
      let ao = k + a.a * (1.0 - k);
      if (ao <= 0.0) { return vec4f(0.0); }
      return vec4f((u.color.rgb * k + a.rgb * a.a * (1.0 - k)) / ao, ao);
    }
    case 11u: { return vec4f(a.rgb, a.a * (1.0 - clamp(b, 0.0, 1.0))); } // wissen binnen de selectie
    case 12u: { return vec4f(a.rgb, a.a * clamp(b, 0.0, 1.0)); }         // alleen de selectie houden
    default: { return a; }
  }
}
`;

/** Selectiemasker op schermgrootte tekenen (één tegel per keer, zelfde transformatie als de weergave). */
export const SELSCREEN_WGSL = /* wgsl */ `
struct V { m0: vec4f, m1: vec4f };
struct T { rect: vec4f, info: vec4f }; // info.x = heeft textuur, y = effen waarde, z = mipniveau
@group(0) @binding(0) var<uniform> v: V;
@group(0) @binding(1) var samp: sampler;
@group(1) @binding(0) var<uniform> t: T;
@group(1) @binding(1) var tex: texture_2d<f32>;
struct O { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  let c = array<vec2f, 6>(vec2f(0,0), vec2f(1,0), vec2f(0,1), vec2f(0,1), vec2f(1,0), vec2f(1,1));
  let q = c[i];
  let d = t.rect.xy + q * t.rect.zw;
  var o: O;
  o.pos = vec4f(v.m0.x * d.x + v.m0.y * d.y + v.m0.z, v.m1.x * d.x + v.m1.y * d.y + v.m1.z, 0.0, 1.0);
  o.uv = q * t.rect.zw / 512.0;
  return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  var m = t.info.y;
  if (t.info.x > 0.5) { m = textureSampleLevel(tex, samp, i.uv, t.info.z).r; }
  return vec4f(m, 0.0, 0.0, 1.0);
}
`;

/** Mieren: rand van het selectiemasker als zwart-wit gestreepte lijn, die langzaam verschuift. */
export const ANTS_WGSL = /* wgsl */ `
struct A { phase: f32, period: f32, _a: f32, _b: f32 };
@group(0) @binding(0) var sel: texture_2d<f32>;
@group(0) @binding(1) var<uniform> a: A;
fn inside(p: vec2i, size: vec2i) -> bool {
  if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) { return false; }
  return textureLoad(sel, p, 0).r >= 0.5;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let size = vec2i(textureDimensions(sel));
  let c = inside(p, size);
  if (!c) { discard; }
  let edge = !inside(p + vec2i(1, 0), size) || !inside(p - vec2i(1, 0), size) || !inside(p + vec2i(0, 1), size) || !inside(p - vec2i(0, 1), size);
  if (!edge) { discard; }
  let s = fract((pos.x + pos.y) / (2.0 * a.period) + a.phase);
  if (s < 0.5) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  return vec4f(1.0, 1.0, 1.0, 1.0);
}
`;

export type MaskMode = 'copy' | 'max' | 'subtract' | 'min' | 'invert' | 'paint';
export type ColorMode = 'fill' | 'clear' | 'keep';
const MODE: Record<MaskMode | ColorMode, number> = { copy: 0, max: 1, subtract: 2, min: 3, invert: 4, paint: 5, fill: 10, clear: 11, keep: 12 };

type Ref = TileRef | MaskTileRef | undefined;

const helpers = new WeakMap<Gpu, MaskOps>();

export class MaskOps {
  private maskPipe: GPURenderPipeline;
  private colorPipe: GPURenderPipeline;
  private selScreenPipe: GPURenderPipeline;
  private antsPipes = new Map<GPUTextureFormat, GPURenderPipeline>();
  private antsLayout: GPUBindGroupLayout;
  private antsModule: GPUShaderModule;

  static for(gpu: Gpu): MaskOps {
    let h = helpers.get(gpu);
    if (!h) helpers.set(gpu, (h = new MaskOps(gpu)));
    return h;
  }

  private constructor(private gpu: Gpu) {
    const d = gpu.device;
    const vs = d.createShaderModule({ code: FULLSCREEN_VS_CODE });
    const fsm = d.createShaderModule({ code: MASKOP_WGSL });
    const layout = d.createPipelineLayout({
      bindGroupLayouts: [
        d.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
          ],
        }),
      ],
    });
    const mk = (format: GPUTextureFormat) =>
      d.createRenderPipeline({ layout, vertex: { module: vs, entryPoint: 'vs' }, fragment: { module: fsm, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
    this.maskPipe = mk(MASK_FORMAT);
    this.colorPipe = mk(COLOR_FORMAT);
    const sm = d.createShaderModule({ code: SELSCREEN_WGSL });
    this.selScreenPipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: sm, entryPoint: 'vs' }, fragment: { module: sm, entryPoint: 'fs', targets: [{ format: MASK_FORMAT }] }, primitive: { topology: 'triangle-list' } });
    this.antsModule = d.createShaderModule({ code: ANTS_WGSL });
    this.antsLayout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
  }

  /**
   * Voert één bewerking uit voor een reeks tegels en geeft de nieuwe tegel-id's terug.
   * a: de tegel die bewerkt wordt (masker of kleur), b: het masker/de selectie (alleen .r).
   */
  run(
    store: TileStore,
    jobs: { a: Ref; aFill?: number[]; b: Ref; bFill?: number }[],
    mode: MaskMode | ColorMode,
    color: number[] = [0, 0, 0, 0],
  ): string[] {
    const d = this.gpu.device;
    const isColor = MODE[mode] >= 10;
    const pipe = isColor ? this.colorPipe : this.maskPipe;
    const out: string[] = [];
    const ubuf = d.createBuffer({ size: Math.max(1, jobs.length) * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const data = new ArrayBuffer(Math.max(1, jobs.length) * 256);
    const enc = d.createCommandEncoder();
    jobs.forEach((j, i) => {
      const f = new Float32Array(data, i * 256, 64);
      const u = new Uint32Array(data, i * 256, 64);
      u[0] = MODE[mode];
      let aView: GPUTextureView = (isColor ? this.gpu.dummyColor : this.gpu.dummyMask).createView();
      if (typeof j.a === 'string') {
        const t = store.get(j.a);
        if (!t) throw new Error('tegel niet geladen');
        aView = t.createView({ baseMipLevel: 0, mipLevelCount: 1 });
        u[1] = 1;
      } else {
        const solid = j.a === undefined ? (j.aFill ?? [0, 0, 0, 0]) : Array.isArray((j.a as { solid: unknown }).solid) ? ((j.a as { solid: number[] }).solid) : [(j.a as { solid: number }).solid, 0, 0, 1];
        f.set(solid, 4);
      }
      let bView: GPUTextureView = this.gpu.dummyMask.createView();
      if (typeof j.b === 'string') {
        const t = store.get(j.b);
        if (!t) throw new Error('tegel niet geladen');
        bView = t.createView({ baseMipLevel: 0, mipLevelCount: 1 });
        u[2] = 1;
      } else {
        const v = j.b === undefined ? (j.bFill ?? 0) : (j.b as { solid: number }).solid;
        f.set([v, 0, 0, 1], 8);
      }
      f.set(color, 12);
      const { id, tex } = store.create(isColor ? 'color' : 'mask');
      out.push(id);
      const bg = d.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: ubuf, offset: i * 256, size: 64 } },
          { binding: 1, resource: aView },
          { binding: 2, resource: bView },
        ],
      });
      const rp = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      rp.setPipeline(pipe);
      rp.setBindGroup(0, bg);
      rp.draw(3);
      rp.end();
      this.gpu.genMips(enc, tex, !isColor);
    });
    d.queue.writeBuffer(ubuf, 0, data);
    d.queue.submit([enc.finish()]);
    d.queue.onSubmittedWorkDone().then(() => ubuf.destroy());
    return out;
  }

  /** Dekking (0..1 per pixel, 512x512) als nieuwe maskertegel. */
  uploadCoverage(store: TileStore, data: Float32Array): string {
    const F16 = (globalThis as { Float16Array?: new (a: ArrayLike<number>) => ArrayBufferView }).Float16Array;
    const half = F16 ? new F16(data) : toHalfArray(data);
    return store.upload('mask', half, 0, TILE * 2, TILE, TILE);
  }

  /**
   * Tekent mieren rond de selectie over een al getekend beeld.
   * tiles: zichtbare tegels met hun selectiewaarde (textuur of effen), rect in documentpixels.
   */
  drawAnts(
    enc: GPUCommandEncoder,
    target: GPUTexture,
    scratch: GPUTexture,
    matrix: number[],
    tiles: { rect: number[]; tex: GPUTexture | null; solid: number; level: number }[],
    phase: number,
    period: number,
  ) {
    const d = this.gpu.device;
    const vu = d.createBuffer({ size: 256 + tiles.length * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const data = new Float32Array((256 + tiles.length * 256) / 4);
    data.set([matrix[0], matrix[1], matrix[2], 0, matrix[3], matrix[4], matrix[5], 0], 0);
    tiles.forEach((t, i) => data.set([...t.rect, t.tex ? 1 : 0, t.solid, t.level, 0], (256 + i * 256) / 4));
    d.queue.writeBuffer(vu, 0, data);
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: scratch.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(this.selScreenPipe);
    rp.setBindGroup(0, d.createBindGroup({ layout: this.selScreenPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: vu, offset: 0, size: 32 } }, { binding: 1, resource: this.gpu.nearestSampler }] }));
    tiles.forEach((t, i) => {
      rp.setBindGroup(1, d.createBindGroup({ layout: this.selScreenPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: vu, offset: 256 + i * 256, size: 32 } }, { binding: 1, resource: (t.tex ?? this.gpu.dummyMask).createView() }] }));
      rp.draw(6);
    });
    rp.end();
    const au = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(au, 0, new Float32Array([phase, period, 0, 0]));
    const pipe = this.antsPipe(target.format);
    const rp2 = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'load', storeOp: 'store' }] });
    rp2.setPipeline(pipe);
    rp2.setBindGroup(0, d.createBindGroup({ layout: this.antsLayout, entries: [{ binding: 0, resource: scratch.createView() }, { binding: 1, resource: { buffer: au } }] }));
    rp2.draw(3);
    rp2.end();
    d.queue.onSubmittedWorkDone().then(() => {
      vu.destroy();
      au.destroy();
    });
  }

  private antsPipe(format: GPUTextureFormat) {
    let p = this.antsPipes.get(format);
    if (!p) {
      const d = this.gpu.device;
      p = d.createRenderPipeline({
        layout: d.createPipelineLayout({ bindGroupLayouts: [this.antsLayout] }),
        vertex: { module: d.createShaderModule({ code: FULLSCREEN_VS_CODE }), entryPoint: 'vs' },
        fragment: { module: this.antsModule, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      this.antsPipes.set(format, p);
    }
    return p;
  }
}

function toHalfArray(src: Float32Array): Uint16Array {
  const out = new Uint16Array(src.length);
  const f = new Float32Array(1);
  const i32 = new Uint32Array(f.buffer);
  for (let k = 0; k < src.length; k++) {
    f[0] = src[k];
    const i = i32[0];
    const s = (i >> 16) & 0x8000;
    let e = ((i >> 23) & 0xff) - 127 + 15;
    let m = i & 0x7fffff;
    if (e <= 0) { out[k] = s; continue; }
    if (e >= 31) { out[k] = s | 0x7c00; continue; }
    m += 0x1000;
    if (m & 0x800000) { m = 0; e++; }
    out[k] = s | (e << 10) | (m >> 13);
  }
  return out;
}
