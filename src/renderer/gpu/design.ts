// Rekent een designstijl uit op de videokaart: eerst kleine hulpbeelden (afstand tot de rand, vervaging,
// bolling), dan het beeld zelf in stroken, zodat ook een grote foto de videokaart niet te lang bezet houdt.
import { designMargin, designNumbers, styleOf, type DesignParams } from '../../core/design';
import { convertColor, hexToRgb } from '../../core/color';
import { fromHalf } from '../../core/half';
import type { SpaceId } from '../../shared/api';
import { BLUR_WGSL, DESIGN_WGSL, DIST_WGSL, HALF_WGSL, JUMP_WGSL, LOW_WGSL, PACK_WGSL, PUFF_WGSL, SEED_WGSL, SMOOTH_WGSL, THICK_WGSL } from './designShaders';
import { FULLSCREEN_VS } from './shaders';
import type { Gpu } from './gpu';

export interface Box { x: number; y: number; w: number; h: number }
export interface DesignInput {
  /** beeld (RGBA half floats) en waar het in het document ligt */
  rect: Box;
  px: Uint16Array;
  size: { width: number; height: number };
  space: SpaceId;
  /** begrenzing van de inhoud als die buiten het document doorloopt */
  frame?: Box | null;
  /** het resultaat begint en eindigt op een veelvoud hiervan */
  tile?: number;
  /** punten per pixel in elke richting bij 3D; bij een groot beeld zijn de randen met één punt al glad */
  aa?: number;
}

const SDF_MAX = 2048, SOFT_MAX = 640, LOW_MAX = 1536, PUFF_MAX = 512;
/** alfa vanaf hier telt mee als inhoud (ongeveer 2 %) */
const SEEN = 0x2500;

type Kind = 'float' | 'raw';
interface Tools {
  sampler: GPUSampler;
  layouts: Map<string, GPUBindGroupLayout>;
  pipes: Map<string, Promise<GPURenderPipeline>>;
  main: GPUBindGroupLayout;
}
const tools = new WeakMap<GPUDevice, Tools>();

function toolsOf(d: GPUDevice): Tools {
  let t = tools.get(d);
  if (!t) {
    const F = GPUShaderStage.FRAGMENT;
    const tex = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: F, texture: { sampleType: 'float' } });
    t = {
      sampler: d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' }),
      layouts: new Map(), pipes: new Map(),
      main: d.createBindGroupLayout({ entries: [{ binding: 0, visibility: F, buffer: {} }, tex(1), { binding: 2, visibility: F, sampler: {} }, tex(3), tex(4), tex(5)] }),
    };
    tools.set(d, t);
  }
  return t;
}

function pipeline(d: GPUDevice, key: string, code: string, format: GPUTextureFormat, layout: GPUBindGroupLayout, entry = 'fs'): Promise<GPURenderPipeline> {
  const t = toolsOf(d);
  let p = t.pipes.get(key);
  if (!p) {
    p = d.createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module: d.createShaderModule({ code: FULLSCREEN_VS }), entryPoint: 'vs' },
      fragment: { module: d.createShaderModule({ code }), entryPoint: entry, targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    t.pipes.set(key, p);
    p.catch(() => t.pipes.delete(key));
  }
  return p;
}

function stepLayout(d: GPUDevice, a: Kind, b: Kind): GPUBindGroupLayout {
  const t = toolsOf(d), k = a + b, F = GPUShaderStage.FRAGMENT;
  let l = t.layouts.get(k);
  if (!l) {
    const tex = (binding: number, kind: Kind): GPUBindGroupLayoutEntry => ({ binding, visibility: F, texture: { sampleType: kind === 'float' ? 'float' : 'unfilterable-float' } });
    l = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: F, buffer: {} }, tex(1, a), tex(2, b), { binding: 3, visibility: F, sampler: {} }] });
    t.layouts.set(k, l);
  }
  return l;
}

/** Begrenzing van wat te zien is, en het hoogste punt ervan (daar komt het plakband). */
function contentOf(px: Uint16Array, R: Box): { box: Box; top: [number, number] } | null {
  let x0 = R.w, x1 = -1, y0 = -1, y1 = -1;
  const seen = (x: number, y: number) => { const v = px[(y * R.w + x) * 4 + 3]; return v > SEEN && v < 0x8000; };
  for (let y = 0; y < R.h; y++) {
    let a = 0;
    while (a < R.w && !seen(a, y)) a++;
    if (a === R.w) continue;
    let b = R.w - 1;
    while (!seen(b, y)) b--;
    if (y0 < 0) y0 = y;
    y1 = y;
    if (a < x0) x0 = a;
    if (b > x1) x1 = b;
  }
  if (y1 < 0) return null;
  const ty = Math.min(y1, y0 + Math.floor((y1 - y0) * 0.03));
  let s = 0, n = 0;
  for (let x = x0; x <= x1; x++) if (seen(x, ty)) { s += x; n++; }
  return { box: { x: R.x + x0, y: R.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, top: [R.x + (n ? s / n : (x0 + x1) / 2), R.y + y0] };
}

/** Eén kleur (tekst, vorm)? Dan heeft het beeld zelf geen licht en donker om te drukken. */
function isFlat(px: Uint16Array): boolean {
  const n = px.length / 4, step = Math.max(1, Math.floor(n / 60000)) * 4;
  let c = 0;
  const s = [0, 0, 0], q = [0, 0, 0];
  for (let i = 0; i < px.length; i += step) {
    if (px[i + 3] < 0x3b00 || px[i + 3] >= 0x8000) continue;
    c++;
    for (let k = 0; k < 3; k++) { const v = fromHalf(px[i + k]); s[k] += v; q[k] += v * v; }
  }
  return c > 0 && s.every((v, k) => q[k] / c - (v / c) ** 2 < 0.0009);
}

const stop = (s?: AbortSignal) => { if (s?.aborted) throw new DOMException('Geannuleerd', 'AbortError'); };

/** Het resultaat, uitgelijnd op tegels en binnen het document; null als er niets te zien is. */
export async function renderDesign(gpu: Gpu, src: DesignInput, params: DesignParams, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<{ rect: Box; px: Uint16Array } | null> {
  const d = gpu.device, { rect: R, px, size } = src, T = toolsOf(d);
  const found = contentOf(px, R);
  if (!found) return null;
  const c = found.box;
  const hit = [c.x <= 0, c.y <= 0, c.x + c.w >= size.width, c.y + c.h >= size.height];
  let box = c;
  if (src.frame && hit.some(Boolean)) {
    const f = src.frame, x = Math.min(c.x, f.x), y = Math.min(c.y, f.y);
    box = { x, y, w: Math.max(c.x + c.w, f.x + f.w) - x, h: Math.max(c.y + c.h, f.y + f.h) - y };
  }
  const full = hit.every(Boolean) && box.w * box.h <= size.width * size.height * 1.02;
  const long = Math.max(box.w, box.h), ref = Math.max(8, Math.min(box.w, box.h), long * 0.08);
  const mg = designMargin(params), m = Math.ceil(ref * mg.ref + long * mg.long);
  // werkgebied: de inhoud met ruimte eromheen, hoogstens een stukje buiten het document
  const pad = Math.ceil(Math.min(m, ref * 0.3));
  const x0 = Math.max(-pad, c.x - m), y0 = Math.max(-pad, c.y - m);
  const x1 = Math.min(size.width + pad, c.x + c.w + m), y1 = Math.min(size.height + pad, c.y + c.h + m);
  const W = x1 - x0, H = y1 - y0;
  const max = d.limits.maxTextureDimension2D;
  if (Math.max(W, H, c.w, c.h) > max) throw new Error(`Deze laag is te groot voor een designstijl (hoogstens ${max} pixels breed en hoog). Maak ze eerst kleiner.`);

  const made: { destroy(): void }[] = [];
  const keep = <X extends { destroy(): void }>(x: X) => (made.push(x), x);
  const tex = (format: GPUTextureFormat, w: number, h: number, mips = 1) => keep(gpu.tex(format, w, h, mips));
  const fit = (n: number) => { const k = Math.max(1, Math.max(W, H) / n); return { k, w: Math.max(1, Math.ceil(W / k)), h: Math.max(1, Math.ceil(H / k)) }; };
  const uni = new Float32Array(56);
  const N = styleOf(params.family, params.style);
  uni.set([0, 0, W, H, 0, 0, box.w, box.h, c.x - box.x, c.y - box.y, c.w, c.h, ...hit.map(Number)], 0);
  uni.set([ref / 100, N.n, params.seed % 9973, isFlat(px) ? 1 : 0, (x1 - x0) * (y1 - y0) > 3e6 ? 1 : (src.aa ?? 2), full ? 1 : 0, found.top[0] - box.x, found.top[1] - box.y], 16);
  uni.set(designNumbers(params), 24);
  for (let i = 0; i < 4; i++) uni.set([...convertColor(hexToRgb(params.colors[i] ?? N.colors[i]?.hex ?? '#ffffff'), 'srgb', src.space).map((v) => Math.min(1, Math.max(0, v))), 1], 36 + i * 4);
  uni.set([x0 - box.x, y0 - box.y], 52);

  const buffer = (data: Float32Array) => {
    const b = keep(d.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    d.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>);
    return b;
  };
  let enc = d.createCommandEncoder();
  const draw = (pipe: GPURenderPipeline, view: GPUTextureView, group: GPUBindGroup, area?: [number, number]) => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, group);
    if (area) p.setScissorRect(0, 0, area[0], area[1]);
    p.draw(3);
    p.end();
  };
  const step = async (key: string, code: string, format: GPUTextureFormat, out: GPUTexture | GPUTextureView, a: GPUTexture | GPUTextureView, b: GPUTexture, v: number[], kinds: [Kind, Kind] = ['float', 'float'], entry = 'fs') => {
    const layout = stepLayout(d, ...kinds), pipe = await pipeline(d, key, code, format, layout, entry);
    const data = new Float32Array(8);
    data.set(v);
    const view = (t: GPUTexture | GPUTextureView) => ('createView' in t ? t.createView() : t);
    draw(pipe, view(out), d.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: buffer(data) } }, { binding: 1, resource: view(a) }, { binding: 2, resource: b.createView() }, { binding: 3, resource: T.sampler }] }));
  };
  const group = (u: GPUBuffer, s: GPUTexture, sdf: GPUTexture, soft: GPUTexture, low: GPUTexture) =>
    d.createBindGroup({ layout: T.main, entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: s.createView() }, { binding: 2, resource: T.sampler }, { binding: 3, resource: sdf.createView() }, { binding: 4, resource: soft.createView() }, { binding: 5, resource: low.createView() }] });

  try {
    const srcTex = tex('rgba16float', c.w, c.h);
    d.queue.writeTexture({ texture: srcTex }, px as Uint16Array<ArrayBuffer>, { offset: ((c.y - R.y) * R.w + c.x - R.x) * 8, bytesPerRow: R.w * 8 }, [c.w, c.h]);
    const none = gpu.dummyColor;
    const small = async (n: number, mips: boolean) => {
      const f = fit(n), levels = mips ? Math.max(1, Math.floor(Math.log2(Math.max(f.w, f.h)))) : 1;
      const t = tex('rgba16float', f.w, f.h, levels), data = uni.slice();
      data[24] = f.k;
      draw(await pipeline(d, 'low', LOW_WGSL, 'rgba16float', T.main, 'small'), t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), group(buffer(data), srcTex, none, none, none));
      for (let i = 1; i < levels; i++) await step('half', HALF_WGSL, 'rgba16float', t.createView({ baseMipLevel: i, mipLevelCount: 1 }), t.createView({ baseMipLevel: i - 1, mipLevelCount: 1 }), none, []);
      return { ...f, t };
    };
    // afstand tot de rand
    const a = await small(SDF_MAX, false);
    let p = tex('rg32float', a.w, a.h), q = tex('rg32float', a.w, a.h);
    const jump = async (k: number) => { await step('jump', JUMP_WGSL, 'rg32float', q, p, none, [k], ['raw', 'float']); [p, q] = [q, p]; };
    const distances = async (alpha: GPUTexture, add: number) => {
      await step('seed', SEED_WGSL, 'rg32float', p, alpha, none, []);
      await jump(1);
      for (let k = 2 ** Math.floor(Math.log2(Math.max(2, Math.max(a.w, a.h) - 1))); k >= 1; k /= 2) await jump(k);
      await jump(1);
      const t = tex('r16float', a.w, a.h);
      await step('dist', DIST_WGSL, 'r16float', t, p, alpha, [a.k, add], ['raw', 'float']);
      return t;
    };
    let sdf = await distances(a.t, 0);
    if (params.family === 'solid') {
      const s = tex('r16float', a.w, a.h);
      await step('smooth', SMOOTH_WGSL, 'r16float', s, sdf, none, []);
      sdf = s;
    }
    // vervagingen, met eventueel de bolling
    const low = await small(LOW_MAX, true);
    const n = designNumbers(params), sm = await small(SOFT_MAX, false);
    const u = ref / 100 / sm.k;
    const near = params.family === 'liquid' ? 0.6 + n[2] * 0.055 : 2, reach = 1 + n[2] * 0.16;
    const blurs = [near * u, reach * u * 0.6, reach * u * 1.7];
    const b1 = tex('rgba16float', sm.w, sm.h), b2 = tex('rgba16float', sm.w, sm.h);
    await step('blur', BLUR_WGSL, 'rgba16float', b1, sm.t, none, [1, 0, 1, 0, ...blurs]);
    await step('blur', BLUR_WGSL, 'rgba16float', b2, b1, none, [0, 1, 0, 0, ...blurs]);
    let soft = b2;
    if (params.family === 'paper') {
      // papier volgt niet elk gaatje: eerst dikker, dan weer even veel dunner
      const grow = (ref / 100) * (params.style === 'sticker' ? 5 : params.style === 'scissors' || params.style === 'kraft' ? 20 : 11), t = tex('rgba16float', a.w, a.h);
      await step('thick', THICK_WGSL, 'rgba16float', t, sdf, none, [a.k, grow]);
      soft = await distances(t, grow);
    }
    if (params.family === 'solid' && n[4] > 0) {
      const g = fit(PUFF_MAX), sizes: [number, number, number][] = [];
      for (let k = g.k; Math.max(W, H) / k >= 12; k *= 2) sizes.unshift([Math.max(1, Math.round(W / k)), Math.max(1, Math.round(H / k)), k]);
      let cur: GPUTexture = tex('r32float', 1, 1);
      for (const [w, h, k] of sizes) {
        let x = tex('r32float', w, h), y = tex('r32float', w, h);
        await step('grow', PUFF_WGSL, 'r32float', x, cur, sdf, [k, 0, 0, 0, w, h], ['raw', 'float'], 'grow');
        for (let i = 0; i < 48; i++) {
          await step('relax', PUFF_WGSL, 'r32float', y, x, sdf, [k, 0, 0, 0, w, h], ['raw', 'float'], 'relax');
          [x, y] = [y, x];
        }
        cur = x;
      }
      soft = tex('rgba16float', sm.w, sm.h);
      await step('pack', PACK_WGSL, 'rgba16float', soft, b2, cur, [1 / ref ** 2], ['float', 'raw']);
    }
    d.queue.submit([enc.finish()]);
    stop(signal);

    // het beeld zelf, in stroken
    const ts = src.tile ?? 512, dn = (v: number) => Math.floor(v / ts) * ts, up = (v: number) => Math.ceil(v / ts) * ts;
    const X0 = Math.max(0, x0), Y0 = Math.max(0, y0), X1 = Math.min(size.width, x1), Y1 = Math.min(size.height, y1);
    const rect = { x: dn(X0), y: dn(Y0), w: Math.min(size.width, up(X1)) - dn(X0), h: Math.min(size.height, up(Y1)) - dn(Y0) };
    const out = new Uint16Array(rect.w * rect.h * 4);
    const w = X1 - X0, budget = params.family === 'solid' ? 0.5e6 : 2e6, rows = Math.max(16, Math.min(Y1 - Y0, Math.floor(budget / w)));
    const pipe = await pipeline(d, params.family, DESIGN_WGSL[params.family], 'rgba16float', T.main);
    const target = tex('rgba16float', w, rows);
    const strip = (y: number, h: number) => {
      const data = uni.slice();
      data[0] = X0 - box.x;
      data[1] = y - box.y;
      enc = d.createCommandEncoder();
      draw(pipe, target.createView(), group(buffer(data), srcTex, sdf, soft, low.t), [w, h]);
      d.queue.submit([enc.finish()]);
      return gpu.readTexture(target, 8, w, h);
    };
    for (let y = Y0; y < Y1; y += rows) {
      const h = Math.min(rows, Y1 - y), got = new Uint16Array(await strip(y, h));
      stop(signal);
      for (let j = 0; j < h; j++) out.set(got.subarray(j * w * 4, (j + 1) * w * 4), ((y + j - rect.y) * rect.w + X0 - rect.x) * 4);
      onProgress?.((y + h - Y0) / (Y1 - Y0));
    }
    return { rect, px: out };
  } finally {
    for (const x of made) x.destroy();
  }
}
