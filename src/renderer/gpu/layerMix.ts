// Een kleur, patroon of vorige toestand met een overvloeimodus over tegels leggen (Vullen, Omlijnen, Afzwakken).
import { COLOR_FORMAT, Gpu, MASK_FORMAT } from './gpu';
import { BLEND_WGSL, FULLSCREEN_VS } from './shaders';
import type { TileStore } from './tiles';
import { BLEND_BY_ID, type BlendMode } from '../../core/blend';
import type { MaskTileRef, TileRef } from '../../core/document';

const MIX_WGSL = /* wgsl */ `
struct U { op: u32, blend: u32, lock: u32, mask: u32, hasA: u32, hasS: u32, hasSel: u32, opacity: f32, a: vec4f, s: vec4f, sel: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var ts: texture_2d<f32>;
@group(0) @binding(3) var tm: texture_2d<f32>;
${BLEND_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var a = u.a; if (u.hasA == 1u) { a = textureLoad(ta, p, 0); }
  var s = u.s; if (u.hasS == 1u) { s = textureLoad(ts, p, 0); }
  var m = u.sel.r; if (u.hasSel == 1u) { m = textureLoad(tm, p, 0).r; }
  var k = clamp(m, 0.0, 1.0) * u.opacity;
  if (u.op == 1u) { // afzwakken: tussen de oude (a) en de nieuwe toestand (s)
    if (u.mask == 1u) { return vec4f(mix(a.r, blendColor(u.blend, vec3f(a.r), vec3f(s.r)).r, k), 0.0, 0.0, 1.0); }
    let c = mix(s.rgb, blendColor(u.blend, a.rgb, s.rgb), clamp(a.a, 0.0, 1.0));
    let ao = mix(a.a, s.a, k);
    if (ao <= 0.0) { return vec4f(0.0); }
    return vec4f((a.rgb * a.a * (1.0 - k) + c * s.a * k) / ao, ao);
  }
  k = k * s.a;
  if (u.blend == 1u) { k = select(0.0, 1.0, hash2(vec2u(p)) < k); }
  if (u.mask == 1u) {
    let v = dot(s.rgb, vec3f(1.0 / 3.0));
    return vec4f(mix(a.r, blendColor(u.blend, vec3f(a.r), vec3f(v)).r, k), 0.0, 0.0, 1.0);
  }
  if (u.lock == 1u) { return vec4f(mix(a.rgb, blendColor(u.blend, a.rgb, s.rgb), k), a.a); }
  return compositeOver(u.blend, a.rgb, a.a, s.rgb, k);
}
`;

/** Gewoon erover leggen, zonder selectie of overvloeimodus: een kort programma, veel sneller. */
const OVER_WGSL = /* wgsl */ `
struct U { op: u32, blend: u32, lock: u32, mask: u32, hasA: u32, hasS: u32, hasSel: u32, opacity: f32, a: vec4f, s: vec4f, sel: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var ts: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var a = u.a; if (u.hasA == 1u) { a = textureLoad(ta, p, 0); }
  var s = u.s; if (u.hasS == 1u) { s = textureLoad(ts, p, 0); }
  let k = s.a * u.opacity;
  let ao = k + a.a * (1.0 - k);
  if (ao <= 0.0) { return vec4f(0.0); }
  return vec4f((k * s.rgb + a.a * a.rgb * (1.0 - k)) / ao, ao);
}
`;

type Ref = TileRef | MaskTileRef;
/** a = wat er al staat, s = wat erover komt, sel = hoe sterk (leeg = overal) */
export interface MixJob {
  a: Ref | undefined;
  aFill?: number;
  s: Ref | GPUTexture | undefined;
  sFill?: number;
  sel?: MaskTileRef;
}

const made = new WeakMap<Gpu, [GPURenderPipeline, GPURenderPipeline, GPURenderPipeline]>();

function pipes(gpu: Gpu) {
  let p = made.get(gpu);
  if (p) return p;
  const d = gpu.device;
  const tex = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } });
  const layout = d.createPipelineLayout({ bindGroupLayouts: [d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }, tex(1), tex(2), tex(3)] })] });
  const vs = d.createShaderModule({ code: FULLSCREEN_VS }), fs = d.createShaderModule({ code: MIX_WGSL }), over = d.createShaderModule({ code: OVER_WGSL });
  const mk = (format: GPUTextureFormat, module = fs) => d.createRenderPipeline({ layout, vertex: { module: vs, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
  made.set(gpu, (p = [mk(COLOR_FORMAT), mk(MASK_FORMAT), mk(COLOR_FORMAT, over)]));
  return p;
}

/** Nieuwe tegels; alle tegels die als id meekomen moeten geladen zijn. */
export function mixTiles(gpu: Gpu, store: TileStore, jobs: MixJob[], o: { op: 'over' | 'fade'; blend: BlendMode; opacity: number; mask?: boolean; lockAlpha?: boolean }): string[] {
  if (!jobs.length) return [];
  const d = gpu.device, simple = o.op === 'over' && o.blend === 'normal' && !o.mask && !o.lockAlpha && jobs.every((j) => !j.sel);
  const pipe = pipes(gpu)[o.mask ? 1 : simple ? 2 : 0];
  const STEP = 256;
  const buf = d.createBuffer({ size: jobs.length * STEP, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new ArrayBuffer(jobs.length * STEP);
  const enc = d.createCommandEncoder();
  const out = jobs.map((j, i) => {
    const f = new Float32Array(data, i * STEP, 20), u = new Uint32Array(data, i * STEP, 20);
    u.set([o.op === 'fade' ? 1 : 0, BLEND_BY_ID[o.blend].code, o.lockAlpha ? 1 : 0, o.mask ? 1 : 0]);
    f[7] = o.opacity;
    const view = (r: MixJob['s'], fill: number | undefined, flag: number, at: number) => {
      if (typeof r === 'string') {
        const t = store.get(r);
        if (!t) throw new Error('tegel niet geladen');
        u[flag] = 1;
        return t.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      }
      if (r && !('solid' in r)) {
        u[flag] = 1;
        return r.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      }
      const s = r?.solid;
      f.set(s === undefined ? [fill ?? 0, 0, 0, fill === undefined ? 0 : 1] : Array.isArray(s) ? s : [s, 0, 0, 1], at);
      return gpu.dummyColor.createView();
    };
    const views = [view(j.a, j.aFill, 4, 8), view(j.s, j.sFill, 5, 12), view(j.sel ?? { solid: 1 }, undefined, 6, 16)];
    const { id, tex } = store.create(o.mask ? 'mask' : 'color');
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf, offset: i * STEP, size: 80 } }, ...views.map((resource, k) => ({ binding: k + 1, resource }))] }));
    rp.draw(3);
    rp.end();
    gpu.genMips(enc, tex, !!o.mask);
    return id;
  });
  d.queue.writeBuffer(buf, 0, data);
  d.queue.submit([enc.finish()]);
  d.queue.onSubmittedWorkDone().then(() => buf.destroy());
  return out;
}
