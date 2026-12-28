// Gaussiaans en gemiddeld vervagen op de videokaart, van tegels naar tegels. De pixels hoeven
// de videokaart niet te verlaten: geen terughalen, geen beeldmotor en geen nieuwe upload.
//
// De beeldmotor zegt welke gemiddelden of gewichten erbij horen (filter_halo), dus de uitkomst is
// die van het gewone filter: voorvermenigvuldigd met de alfa, en randpixels van het canvas herhaald.
// Er wordt gewerkt in kolommen van enkele tegels breed. Per kolom blijven alleen de rijen in het
// geheugen die nog nodig zijn (een ring), dus het tijdelijke geheugen is klein.
import { TILE, type Gpu } from './gpu';
import type { TileStore } from './tiles';
import type { BlurSpec, SharpenMix } from './filterSpec';
import { parseKey, tileKey, type TileRef } from '../../core/document';

export type { BlurSpec } from './filterSpec';

/** kolombreedte in tegels */
const COLS = 2;
const BW = COLS * TILE;
/** grootste tijdelijke buffer; daarboven rekent de beeldmotor */
const MAX_BUFFER = 120 * 1024 * 1024;
const SLOT = 256;

const align = (v: number, n: number) => Math.ceil(v / n) * n;

export const blurRadii = (b: BlurSpec) => ('boxes' in b ? b.boxes.map((w) => w >> 1) : [b.kernel.length >> 1]);
export const blurReach = (b: BlurSpec) => blurRadii(b).reduce((s, r) => s + r, 0);

/** Past het tijdelijke geheugen op de videokaart? */
export const blurFits = (b: BlurSpec) => (TILE + 2 * blurReach(b)) * BW * 16 <= MAX_BUFFER;

type Axis = 'h' | 'v';

/** Vervaagde kleur `b` met het origineel `o` mengen, per filter. */
const MIX: Record<SharpenMix['op'], string> = {
  unsharp: 'select(o.rgb, o.rgb + p.amount * d, abs(d) + vec3f(1e-6) >= vec3f(p.t))',
  smart: 'o.rgb + p.amount * d * (vec3f(1.0) - p.t * exp(-abs(d) * 40.0))',
  highPass: 'vec3f(0.5) + d',
};

function shader(axis: Axis, first: boolean, last: boolean, kernel: boolean, mix?: SharpenMix['op']) {
  const halfIn = axis === 'h' && first, halfOut = axis === 'v' && last;
  const ringIn = axis === 'v' && first, ringOut = axis === 'h' && last;
  return /* wgsl */ `
struct P { len: u32, lines: u32, r: u32, seg: u32, inStride: u32, outStride: u32, at: i32, limit: i32, ring: u32, row: u32, norm: f32, amount: f32, t: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> src: array<${halfIn ? 'vec2u' : 'vec4f'}>;
@group(0) @binding(2) var<storage, read_write> dst: array<${halfOut ? 'vec2u' : 'vec4f'}>;
${kernel ? '@group(0) @binding(3) var<storage, read> weights: array<f32>;' : ''}
${halfOut && mix ? '@group(0) @binding(4) var<storage, read> orig: array<vec2u>;' : ''}

fn load(line: u32, i: u32) -> vec4f {
${
  halfIn
    ? `  let b = src[line * p.inStride + u32(clamp(p.at + i32(i), 0, p.limit))];
  let c = vec4f(unpack2x16float(b.x), unpack2x16float(b.y));
  return vec4f(c.rgb * c.a, c.a);`
    : ringIn
      ? '  return src[(u32(clamp(p.at + i32(i), 0, p.limit)) % p.ring) * p.inStride + line];'
      : axis === 'h'
        ? '  return src[line * p.inStride + i];'
        : '  return src[i * p.inStride + line];'
}
}
${
  halfOut
    ? `// zelf afronden naar 11 bits: hoe pack2x16float afrondt, verschilt per videokaart
fn round11(v: vec4f) -> vec4f { return bitcast<vec4f>((bitcast<vec4u>(v) + vec4u(0x1000u)) & vec4u(0xffffe000u)); }`
    : ''
}
fn store(line: u32, i: u32, v: vec4f) {
${
  halfOut
    ? `  var c = vec4f(0.0, 0.0, 0.0, v.a);
  if (v.a > 1e-7) { c = vec4f(v.rgb / v.a, v.a); }
${mix ? `  let b = orig[i * p.outStride + line];
  let o = vec4f(unpack2x16float(b.x), unpack2x16float(b.y));
  let d = o.rgb - c.rgb;
  c = o;
  if (o.a > 0.0) { c = vec4f(${MIX[mix]}, o.a); }` : ''}
  let q = round11(c);
  dst[i * p.outStride + line] = vec2u(pack2x16float(q.xy), pack2x16float(q.zw));`
    : ringOut
      ? '  dst[((p.row + line) % p.ring) * p.outStride + i] = v;'
      : axis === 'h'
        ? '  dst[line * p.outStride + i] = v;'
        : '  dst[i * p.outStride + line] = v;'
}
}

// elke aanroep doet een stuk van een lijn: één keer optellen, daarna lopend bijwerken
@compute @workgroup_size(1, 64)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let line = g.y;
  let a = g.x * p.seg;
  if (line >= p.lines || a >= p.len) { return; }
  let b = min(a + p.seg, p.len);
  let n = 2u * p.r + 1u;
${
  kernel
    ? `  for (var i = a; i < b; i++) {
    var acc = vec4f(0.0);
    for (var j = 0u; j < n; j++) { acc += load(line, i + j) * weights[j]; }
    store(line, i, acc);
  }`
    : `  var acc = vec4f(0.0);
  for (var j = 0u; j < n; j++) { acc += load(line, a + j); }
  for (var i = a; i < b; i++) {
    store(line, i, acc * p.norm);
    if (i + 1u < b) { acc += load(line, i + n) - load(line, i); }
  }`
}
}`;
}

export class GpuBlur {
  private pipes = new Map<string, GPUComputePipeline>();
  constructor(private gpu: Gpu, private tiles: TileStore) {}

  private pipe(axis: Axis, first: boolean, last: boolean, kernel: boolean, mix?: SharpenMix['op']) {
    const key = `${axis}${+first}${+last}${+kernel}${mix ?? ''}`;
    let p = this.pipes.get(key);
    if (!p) {
      const d = this.gpu.device;
      p = d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code: shader(axis, first, last, kernel, mix) }), entryPoint: 'main' } });
      this.pipes.set(key, p);
    }
    return p;
  }

  /**
   * Vervaagt tegels van een beeld van `width` x `height`. Geeft de nieuwe tegels terug; wat buiten het
   * bereik van de laag ligt, ontbreekt. Bij afbreken worden de nieuwe tegels weer vrijgegeven.
   */
  async run(input: Record<string, TileRef>, size: { width: number; height: number }, spec: BlurSpec, onProgress?: (f: number) => void, signal?: AbortSignal, only?: Set<string>): Promise<Record<string, TileRef>> {
    const { width, height } = size;
    const dev = this.gpu.device;
    const kernel = 'kernel' in spec ? spec.kernel : null;
    const mix = spec.mix;
    const radii = blurRadii(spec);
    const R = blurReach(spec);
    const nx = Math.ceil(width / TILE), ny = Math.ceil(height / TILE);
    const pad = Math.ceil(R / TILE);
    const out: Record<string, TileRef> = {};
    const made: string[] = [];

    // per tegel: niets in de buurt = leeg, overal dezelfde effen kleur = die kleur, anders rekenen
    const need = new Set<string>();
    for (let ty = 0; ty < ny; ty++)
      for (let tx = 0; tx < nx; tx++) {
        const own = input[tileKey(tx, ty)];
        // verscherpen houdt de vorm van de laag: waar niets was, komt niets
        if ((only && !only.has(tileKey(tx, ty))) || (mix && own === undefined)) continue;
        let any = false, solid: string | null = null, same = true;
        for (let y = Math.max(0, ty - pad); y <= Math.min(ny - 1, ty + pad); y++)
          for (let x = Math.max(0, tx - pad); x <= Math.min(nx - 1, tx + pad); x++) {
            const r = input[tileKey(x, y)];
            const s = r === undefined ? '' : typeof r === 'string' ? null : (r.solid as number[]).join();
            if (r !== undefined) any = true;
            if (s === null || (solid !== null && s !== solid)) same = false;
            solid = s;
          }
        if (!any) continue;
        if (same) out[tileKey(tx, ty)] = mix?.op === 'highPass' ? { solid: [0.5, 0.5, 0.5, (own as { solid: number[] }).solid[3]] } : own;
        else need.add(tileKey(tx, ty));
      }
    if (!need.size) return out;

    const ringRows = TILE + 2 * R;
    const inStride = align(BW + 2 * R, 32); // 256 bytes per rij
    const last = radii.length - 1;
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const bufs: GPUBuffer[] = [];
    const buf = (size: number, usage = S) => {
      const b = dev.createBuffer({ size, usage });
      bufs.push(b);
      return b;
    };
    const source = buf(inStride * TILE * 8);
    const ring = buf(BW * ringRows * 16);
    const result = buf(BW * TILE * 8);
    // tussenresultaten; alleen nodig bij meer dan één doorgang
    const tmpSize = Math.max((BW + 2 * R) * TILE, BW * ringRows) * 16;
    const tmp = radii.length > 1 ? [buf(tmpSize), buf(radii.length > 2 ? tmpSize : 16)] : [];
    const weights = kernel && buf(kernel.length * 4);
    if (weights) dev.queue.writeBuffer(weights, 0, new Float32Array(kernel!));
    const orig = mix && buf(BW * TILE * 8);
    const uniform = buf(SLOT * 64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const solids = new Map<string, GPUTexture>();

    let slots: ArrayBuffer[] = [];
    const pass = (enc: GPUCommandEncoder, axis: Axis, k: number, from: GPUBuffer, to: GPUBuffer, o: { len: number; lines: number; inStride: number; outStride: number; at: number; limit: number; row: number }) => {
      const mixing = axis === 'v' && k === last ? mix?.op : undefined;
      const pipe = this.pipe(axis, k === 0, k === last, !!kernel, mixing);
      const r = radii[k];
      const seg = kernel ? 16 : Math.min(512, Math.max(64, 2 ** Math.ceil(Math.log2(4 * r + 1))));
      const u = new ArrayBuffer(64);
      new Uint32Array(u).set([o.len, o.lines, r, seg, o.inStride, o.outStride, 0, 0, ringRows, o.row]);
      new Int32Array(u).set([o.at, o.limit], 6);
      new Float32Array(u).set([1 / (2 * r + 1), mix?.amount ?? 0, mix?.t ?? 0], 10);
      const offset = slots.length * SLOT;
      slots.push(u);
      const entries: GPUBindGroupEntry[] = [
        { binding: 0, resource: { buffer: uniform, offset, size: 64 } },
        { binding: 1, resource: { buffer: from } },
        { binding: 2, resource: { buffer: to } },
      ];
      if (weights) entries.push({ binding: 3, resource: { buffer: weights } });
      if (mixing) entries.push({ binding: 4, resource: { buffer: orig! } });
      const cp = enc.beginComputePass();
      cp.setPipeline(pipe);
      cp.setBindGroup(0, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
      cp.dispatchWorkgroups(Math.ceil(o.len / seg), Math.ceil(o.lines / 64));
      cp.end();
    };

    const solidTex = (enc: GPUCommandEncoder, c: number[]) => {
      const key = c.join();
      let t = solids.get(key);
      if (!t) {
        t = this.gpu.tex('rgba16float', TILE, TILE);
        enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: c }] }).end();
        solids.set(key, t);
      }
      return t;
    };

    /** Rijen y0..y1 (hoogstens TILE) van kolom `bx` horizontaal vervagen, naar de ring. */
    const across = async (bx: number, bw: number, y0: number, y1: number) => {
      const ax0 = Math.max(0, bx - R), ax1 = Math.min(width, bx + bw + R);
      const parts: { ref: TileRef; tx: number; ty: number }[] = [];
      let missing = false;
      for (let ty = Math.floor(y0 / TILE); ty * TILE < y1; ty++)
        for (let tx = Math.floor(ax0 / TILE); tx * TILE < ax1; tx++) {
          const ref = input[tileKey(tx, ty)];
          if (ref === undefined) missing = true;
          else parts.push({ ref, tx, ty });
        }
      await this.tiles.ensure(parts.filter((q) => typeof q.ref === 'string').map((q) => q.ref as string));
      return (enc: GPUCommandEncoder) => {
        if (missing) enc.clearBuffer(source);
        for (const { ref, tx, ty } of parts) {
          const t = typeof ref === 'string' ? this.tiles.get(ref) : solidTex(enc, ref.solid as number[]);
          if (!t) throw new Error('tegel bestaat niet');
          const x0 = Math.max(ax0, tx * TILE), x1 = Math.min(ax1, (tx + 1) * TILE);
          const v0 = Math.max(y0, ty * TILE), v1 = Math.min(y1, (ty + 1) * TILE);
          enc.copyTextureToBuffer(this.gpu.at(t, x0 - tx * TILE, v0 - ty * TILE), { buffer: source, offset: ((v0 - y0) * inStride + (x0 - ax0)) * 8, bytesPerRow: inStride * 8 }, [x1 - x0, v1 - v0]);
        }
        let left = R;
        for (let k = 0; k < radii.length; k++) {
          left -= radii[k];
          const len = bw + 2 * left;
          pass(enc, 'h', k, k === 0 ? source : tmp[(k - 1) % 2], k === last ? ring : tmp[k % 2], {
            len, lines: y1 - y0, inStride: k === 0 ? inStride : BW + 2 * R, outStride: k === last ? BW : BW + 2 * R, at: bx - R - ax0, limit: ax1 - ax0 - 1, row: y0,
          });
        }
      };
    };

    const total = need.size;
    let done = 0;
    let before: Promise<unknown> = Promise.resolve();
    try {
      for (let col = 0; col < nx; col += COLS) {
        const bx = col * TILE, bw = Math.min(BW, width - bx);
        let hi = 0; // rijen tot hier staan in de ring
        for (let ty = 0; ty < ny; ty++) {
          const keys = Array.from({ length: COLS }, (_, i) => tileKey(col + i, ty)).filter((k) => need.has(k));
          if (!keys.length) continue;
          const y = ty * TILE, h = Math.min(TILE, height - y);
          const to = Math.min(height, y + h + R);
          const steps: ((enc: GPUCommandEncoder) => void)[] = [];
          const flush = async () => {
            if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
            const enc = dev.createCommandEncoder();
            slots = [];
            for (const s of steps.splice(0)) s(enc);
            const u = new Uint8Array(slots.length * SLOT);
            slots.forEach((s, i) => u.set(new Uint8Array(s), i * SLOT));
            dev.queue.writeBuffer(uniform, 0, u);
            dev.queue.submit([enc.finish()]);
            // hoogstens twee opdrachten vooruit: het scherm blijft vlot en afbreken werkt meteen
            const prev = before;
            before = dev.queue.onSubmittedWorkDone();
            await prev;
          };
          for (let a = Math.max(hi, y - R, 0); a < to; a += TILE) {
            steps.push(await across(bx, bw, a, Math.min(to, a + TILE)));
            await flush();
          }
          hi = to;
          if (orig) await this.tiles.ensure(keys.flatMap((k) => (typeof input[k] === 'string' ? [input[k] as string] : [])));
          steps.push((enc) => {
            for (const k of orig ? keys : []) {
              const ref = input[k], x = parseKey(k)[0] * TILE - bx;
              const t = typeof ref === 'string' ? this.tiles.get(ref) : solidTex(enc, ref.solid as number[]);
              if (!t) throw new Error('tegel bestaat niet');
              enc.copyTextureToBuffer(this.gpu.at(t), { buffer: orig!, offset: x * 8, bytesPerRow: BW * 8 }, [Math.min(TILE, bw - x), h]);
            }
            let left = R;
            for (let k = 0; k < radii.length; k++) {
              left -= radii[k];
              pass(enc, 'v', k, k === 0 ? ring : tmp[(k - 1) % 2], k === last ? result : tmp[k % 2], { len: h + 2 * left, lines: bw, inStride: BW, outStride: BW, at: y - R, limit: height - 1, row: 0 });
            }
            for (const k of keys) {
              const [tx] = parseKey(k);
              const { id, tex } = this.tiles.create('color');
              made.push(id);
              out[k] = id;
              const x = tx * TILE - bx;
              enc.copyBufferToTexture({ buffer: result, offset: x * 8, bytesPerRow: BW * 8 }, this.gpu.at(tex), [Math.min(TILE, bw - x), h]);
              this.gpu.genMips(enc, tex, false);
            }
          });
          await flush();
          done += keys.length;
          onProgress?.(done / total);
        }
      }
      await before;
      return out;
    } catch (e) {
      this.tiles.release(made);
      throw e;
    } finally {
      for (const b of bufs) b.destroy();
      for (const t of solids.values()) t.destroy();
    }
  }
}
