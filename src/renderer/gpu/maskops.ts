// Bewerkingen per tegel op de videokaart voor selecties en maskers: combineren, omkeren,
// vullen/wissen binnen een selectie, en de "marcherende mieren" rond een selectie tekenen.
import { toHalfArray } from '../../core/half';
import { type Tex, Gpu, COLOR_FORMAT, MASK_FORMAT, TILE } from './gpu';
import { BLEND_BY_ID, type BlendMode } from '../../core/blend';
import { BLEND_WGSL, FULLSCREEN_VS as FULLSCREEN_VS_CODE } from './shaders';
import type { TileStore } from './tiles';
import type { MaskTileRef, TileRef } from '../../core/document';

export const MASKOP_WGSL = /* wgsl */ `
struct U {
  mode: u32, hasA: u32, hasB: u32, _p: u32, aSolid: vec4f, bSolid: vec4f, color: vec4f,
  // verloop: tweede kleur, begin- en eindpunt, tegeloorsprong + soort + dekking, omkeren + dithering
  color2: vec4f, line: vec4f, info: vec4f, info2: vec4f,
  // meerdere kleurpunten (max 8): aantal, posities, kleuren
  nstops: vec4f, spos: array<vec4f, 2>, scol: array<vec4f, 8>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var tb: texture_2d<f32>;
${BLEND_WGSL}
fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453);
}

// verloopkleur (rechte alfa) op documentpunt q
fn gradient(q: vec2f) -> vec4f {
  let p0 = u.line.xy;
  let d = u.line.zw - p0;
  let len2 = max(dot(d, d), 1e-6);
  let len = sqrt(len2);
  let r = q - p0;
  var t = 0.0;
  switch (u32(u.info.z)) {
    case 0u: { t = dot(r, d) / len2; }                      // lineair
    case 1u: { t = length(r) / len; }                        // radiaal
    case 2u: {                                               // hoek
      let a = atan2(r.y, r.x) - atan2(d.y, d.x);
      t = fract(a / 6.2831853 + 1.0);
    }
    case 3u: { t = abs(dot(r, d) / len2); }                  // gespiegeld
    default: {                                               // ruit
      let dn = d / len;
      t = (abs(dot(r, dn)) + abs(dot(r, vec2f(-dn.y, dn.x)))) / len;
    }
  }
  t = clamp(t, 0.0, 1.0);
  if (u.info2.x > 0.5) { t = 1.0 - t; }
  // voorvermenigvuldigd mengen: geen donkere randen naar transparant
  var m: vec4f;
  let n = u32(u.nstops.x);
  if (n >= 2u) {
    var lo = 0u;
    for (var i = 1u; i < n - 1u; i++) {
      if (t >= u.spos[i / 4u][i % 4u]) { lo = i; }
    }
    let p0 = u.spos[lo / 4u][lo % 4u];
    let p1 = u.spos[(lo + 1u) / 4u][(lo + 1u) % 4u];
    let k = clamp((t - p0) / max(p1 - p0, 1e-6), 0.0, 1.0);
    let a0 = u.scol[lo];
    let a1 = u.scol[lo + 1u];
    m = mix(vec4f(a0.rgb * a0.a, a0.a), vec4f(a1.rgb * a1.a, a1.a), k);
  } else {
    let c0 = vec4f(u.color.rgb * u.color.a, u.color.a);
    let c1 = vec4f(u.color2.rgb * u.color2.a, u.color2.a);
    m = mix(c0, c1, t);
  }
  var rgb = vec3f(0.0);
  if (m.a > 0.0) { rgb = m.rgb / m.a; }
  if (u.info2.y > 0.5) { rgb += (hash(q) - 0.5) / 255.0; }
  return vec4f(rgb, m.a);
}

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
    case 5u: { return vec4f(mix(a.r, u.color.r, clamp(b * u.color.a, 0.0, 1.0)), 0.0, 0.0, 1.0); }
    case 6u: { // verloop op een masker: grijswaarde van de verloopkleur
      let g = gradient(u.info.xy + pos.xy);
      let v = dot(g.rgb, vec3f(0.2126, 0.7152, 0.0722));
      return vec4f(mix(a.r, v, clamp(b * u.info.w * g.a, 0.0, 1.0)), 0.0, 0.0, 1.0);
    }
    // kleuruitvoer
    case 10u: { // vullen met kleur binnen de selectie (b), "normaal" erover
      let k = clamp(b * u.color.a, 0.0, 1.0);
      if (u._p == 1u) { return vec4f(mix(a.rgb, u.color.rgb, k), a.a); }
      let ao = k + a.a * (1.0 - k);
      if (ao <= 0.0) { return vec4f(0.0); }
      return vec4f((u.color.rgb * k + a.rgb * a.a * (1.0 - k)) / ao, ao);
    }
    case 13u: { // verloop, "normaal" erover, binnen de selectie
      let g = gradient(u.info.xy + pos.xy);
      var k = clamp(b * u.info.w * g.a, 0.0, 1.0);
      let bm = u32(u.info2.z);
      if (bm == 1u) { k = select(0.0, 1.0, hash2(vec2u(p)) < k); }
      if (bm > 0u) {
        if (u._p == 1u) { return vec4f(mix(a.rgb, blendColor(bm, a.rgb, g.rgb), k), a.a); }
        return compositeOver(bm, a.rgb, a.a, g.rgb, k);
      }
      if (u._p == 1u) { return vec4f(mix(a.rgb, g.rgb, k), a.a); }
      let ao = k + a.a * (1.0 - k);
      if (ao <= 0.0) { return vec4f(0.0); }
      return vec4f((g.rgb * k + a.rgb * a.a * (1.0 - k)) / ao, ao);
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
struct A { phase: f32, period: f32, quick: f32, _b: f32 };
@group(0) @binding(0) var sel: texture_2d<f32>;
@group(0) @binding(1) var<uniform> a: A;
fn inside(p: vec2i, size: vec2i) -> bool {
  if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) { return false; }
  return textureLoad(sel, p, 0).r >= 0.5;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let size = vec2i(textureDimensions(sel));
  if (a.quick > 0.5) { // snelmasker: rood waar niets geselecteerd is
    return vec4f(1.0, 0.0, 0.0, 0.5 * (1.0 - clamp(textureLoad(sel, p, 0).r, 0.0, 1.0)));
  }
  let c = inside(p, size);
  if (!c) { discard; }
  let edge = !inside(p + vec2i(1, 0), size) || !inside(p - vec2i(1, 0), size) || !inside(p + vec2i(0, 1), size) || !inside(p - vec2i(0, 1), size);
  if (!edge) { discard; }
  let s = fract((pos.x + pos.y) / (2.0 * a.period) + a.phase);
  if (s < 0.5) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  return vec4f(1.0, 1.0, 1.0, 1.0);
}
`;

export type MaskMode = 'copy' | 'max' | 'subtract' | 'min' | 'invert' | 'paint' | 'gradientMask';
export type ColorMode = 'fill' | 'clear' | 'keep' | 'gradient';

export type GradientType = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
export const GRADIENT_TYPES: GradientType[] = ['linear', 'radial', 'angle', 'reflected', 'diamond'];

/** Verloop in documentpixels; kleuren in de werkruimte met rechte alfa. */
export interface GradientSpec {
  type: GradientType;
  from: [number, number];
  to: [number, number];
  c0: number[];
  c1: number[];
  /** meerdere kleurpunten (pos 0..1, kleur rgba rechte alfa); overschrijft c0/c1 als er 2 of meer zijn */
  stops?: { pos: number; color: number[] }[];
  opacity: number;
  reverse: boolean;
  dither: boolean;
  blend?: BlendMode;
}
const MODE: Record<MaskMode | ColorMode, number> = { copy: 0, max: 1, subtract: 2, min: 3, invert: 4, paint: 5, gradientMask: 6, fill: 10, clear: 11, keep: 12, gradient: 13 };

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
    jobs: { a: Ref; aFill?: number[]; b: Ref; bFill?: number; origin?: [number, number] }[],
    mode: MaskMode | ColorMode,
    color: number[] = [0, 0, 0, 0],
    grad?: GradientSpec,
    /** transparante pixels vergrendeld: de dekking blijft zoals ze is */
    lockAlpha = false,
  ): string[] {
    const d = this.gpu.device;
    const isColor = MODE[mode] >= 10;
    const pipe = isColor ? this.colorPipe : this.maskPipe;
    const out: string[] = [];
    const ubuf = d.createBuffer({ size: Math.max(1, jobs.length) * 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const data = new ArrayBuffer(Math.max(1, jobs.length) * 512);
    const enc = d.createCommandEncoder();
    jobs.forEach((j, i) => {
      const f = new Float32Array(data, i * 512, 128);
      const u = new Uint32Array(data, i * 512, 128);
      u[0] = MODE[mode];
      u[3] = lockAlpha ? 1 : 0;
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
      if (grad) {
        f.set(grad.c0, 12);
        f.set(grad.c1, 16);
        f.set([grad.from[0], grad.from[1], grad.to[0], grad.to[1]], 20);
        f.set([j.origin?.[0] ?? 0, j.origin?.[1] ?? 0, GRADIENT_TYPES.indexOf(grad.type), grad.opacity], 24);
        f.set([grad.reverse ? 1 : 0, grad.dither ? 1 : 0, grad.blend ? BLEND_BY_ID[grad.blend].code : 0, 0], 28);
        const st = (grad.stops ?? []).slice(0, 8).sort((a, b) => a.pos - b.pos);
        f[32] = st.length >= 2 ? st.length : 0;
        st.forEach((s, k) => { f[36 + k] = s.pos; f.set(s.color, 44 + k * 4); });
      }
      const { id, tex } = store.create(isColor ? 'color' : 'mask');
      out.push(id);
      const bg = d.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: ubuf, offset: i * 512, size: 304 } },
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
    tiles: { rect: number[]; tex: Tex | null; solid: number; level: number }[],
    phase: number,
    period: number,
    quick = false,
  ) {
    const d = this.gpu.device;
    const vu = d.createBuffer({ size: 256 + tiles.length * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const data = new Float32Array((256 + tiles.length * 256) / 4);
    data.set([matrix[0], matrix[1], matrix[2], 0, matrix[3], matrix[4], matrix[5], 0], 0);
    tiles.forEach((t, i) => data.set([...t.rect, t.tex ? 1 : 0, t.solid, t.level, 0], (256 + i * 256) / 4));
    d.queue.writeBuffer(vu, 0, data);
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: scratch.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [quick ? 1 : 0, 0, 0, 0] }] });
    rp.setPipeline(this.selScreenPipe);
    rp.setBindGroup(0, d.createBindGroup({ layout: this.selScreenPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: vu, offset: 0, size: 32 } }, { binding: 1, resource: this.gpu.nearestSampler }] }));
    tiles.forEach((t, i) => {
      rp.setBindGroup(1, d.createBindGroup({ layout: this.selScreenPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: vu, offset: 256 + i * 256, size: 32 } }, { binding: 1, resource: (t.tex ?? this.gpu.dummyMask).createView() }] }));
      rp.draw(6);
    });
    rp.end();
    const au = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(au, 0, new Float32Array([phase, period, quick ? 1 : 0, 0]));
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
        fragment: { module: this.antsModule, entryPoint: 'fs', targets: [{ format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }] },
        primitive: { topology: 'triangle-list' },
      });
      this.antsPipes.set(format, p);
    }
    return p;
  }
}
