// Videokaart: apparaat, pijplijnen en hulpfuncties.
import { TipCache } from './tips';
import { WARP_WGSL, COMPOSITE_WGSL, COPY_WGSL, DAB_WGSL, DISPLAY_WGSL, FULLSCREEN_VS, MIP_WGSL, APPLY_WGSL, ADJUST_LUT_WGSL, ADJUST_WGSL, FILTER_WGSL } from './shaders';
import { ART_WGSL } from './art';

export const TILE = 512;
export const MIP_LEVELS = 10; // 512 .. 1
export const COLOR_FORMAT: GPUTextureFormat = 'rgba16float';
export const MASK_FORMAT: GPUTextureFormat = 'r16float';
export const ACC_FORMAT: GPUTextureFormat = 'rgba32float';
export const UNIFORM_SLOT = 256;

/** Eén laag van een gedeelde textuur; te gebruiken als een gewone 2D-textuur (kopiëren via `Gpu.at`). */
export class Slot {
  private gone = false;
  constructor(readonly texture: GPUTexture, readonly layer: number, private onFree: () => void) {}
  get width() {
    return this.texture.width;
  }
  get height() {
    return this.texture.height;
  }
  get format() {
    return this.texture.format;
  }
  get mipLevelCount() {
    return this.texture.mipLevelCount;
  }
  createView(o: GPUTextureViewDescriptor = {}) {
    return this.texture.createView({ ...o, dimension: '2d', baseArrayLayer: this.layer, arrayLayerCount: 1 });
  }
  destroy() {
    if (this.gone) return;
    this.gone = true;
    this.onFree();
  }
}
export type Tex = GPUTexture | Slot;

interface Block {
  texture: GPUTexture;
  layers: number;
  free: number[];
  used: Set<number>;
}

export class Gpu {
  readonly device: GPUDevice;
  readonly adapterInfo: string;
  readonly compositePipeline: GPURenderPipeline;
  readonly adjustPipeline: GPURenderPipeline;
  readonly adjustLutPipeline: GPURenderPipeline;
  readonly lutSampler: GPUSampler;
  /** voor patronen: herhalend, met mipmaps */
  readonly repeatSampler: GPUSampler;
  readonly tipSampler: GPUSampler;
  readonly copyToCache: GPURenderPipeline;
  readonly copyToAcc: GPURenderPipeline;
  readonly mipColor: GPURenderPipeline;
  readonly mipMask: GPURenderPipeline;
  readonly dabPipeline: GPURenderPipeline;
  /** penseelpunten en penseeltexturen */
  readonly tips: TipCache;
  /** kloonbron met schaal, draaiing of perspectief */
  readonly warpPipeline: GPURenderPipeline;
  readonly applyColor: GPURenderPipeline;
  readonly applyMask: GPURenderPipeline;
  /** vervagen/verscherpen voor de penselen */
  readonly filterColor: GPURenderPipeline;
  readonly displayPipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  readonly linearSampler: GPUSampler;
  readonly nearestSampler: GPUSampler;
  readonly dummyColor: GPUTexture;
  readonly dummyMask: GPUTexture;
  readonly dummyAcc: GPUTexture;
  readonly dummyLut: GPUTexture;
  readonly mipUniformPremul: GPUBuffer;
  readonly mipUniformPlain: GPUBuffer;
  lost: Promise<GPUDeviceLostInfo>;

  static async create(): Promise<Gpu> {
    if (!navigator.gpu) throw new Error('WebGPU is niet beschikbaar op deze computer.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('Geen geschikte videokaart gevonden.');
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxBufferSize: Math.min(adapter.limits.maxBufferSize, 1024 * 1024 * 1024),
        maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 1024 * 1024 * 1024),
      },
    });
    const info = adapter.info;
    return new Gpu(device, [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'onbekende videokaart');
  }

  private makeArt: () => GPURenderPipeline;
  private art?: GPURenderPipeline;
  /** Kleurverlopen met vorm: pas gemaakt bij het eerste gebruik, zodat opstarten even snel blijft. */
  get artPipeline(): GPURenderPipeline {
    return (this.art ??= this.makeArt());
  }

  private constructor(device: GPUDevice, adapterInfo: string) {
    this.device = device;
    this.adapterInfo = adapterInfo;
    this.lost = device.lost;
    const d = device;
    const vs = d.createShaderModule({ code: FULLSCREEN_VS });
    const T = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } });
    const B = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } });
    const layout = (...entries: GPUBindGroupLayoutEntry[]) =>
      d.createPipelineLayout({ bindGroupLayouts: [d.createBindGroupLayout({ entries })] });
    const layouts = {
      composite: layout(B(0), T(1), T(2), T(3), T(4), T(5)),
      copy: layout(T(0)),
      mip: layout(T(0), B(1)),
      apply: layout(
        B(0),
        T(1),
        T(2),
        T(3),
        T(4),
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ),
      adjust: layout(
        B(0),
        T(1),
        T(2),
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '3d' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        T(6),
      ),
    };
    const frag = (code: string, format: GPUTextureFormat, kind: keyof typeof layouts) =>
      d.createRenderPipeline({
        layout: layouts[kind],
        vertex: { module: vs, entryPoint: 'vs' },
        fragment: { module: d.createShaderModule({ code }), entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
    this.compositePipeline = frag(COMPOSITE_WGSL, ACC_FORMAT, 'composite');
    this.adjustPipeline = frag(ADJUST_WGSL, ACC_FORMAT, 'adjust');
    this.makeArt = () => frag(ART_WGSL, ACC_FORMAT, 'adjust');
    this.adjustLutPipeline = frag(ADJUST_LUT_WGSL, ACC_FORMAT, 'adjust');
    this.lutSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
    this.tipSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.repeatSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.copyToCache = frag(COPY_WGSL, COLOR_FORMAT, 'copy');
    this.copyToAcc = frag(COPY_WGSL, ACC_FORMAT, 'copy');
    this.mipColor = frag(MIP_WGSL, COLOR_FORMAT, 'mip');
    this.mipMask = frag(MIP_WGSL, MASK_FORMAT, 'mip');
    this.applyColor = frag(APPLY_WGSL, COLOR_FORMAT, 'apply');
    this.applyMask = frag(APPLY_WGSL, MASK_FORMAT, 'apply');
    this.filterColor = frag(FILTER_WGSL, COLOR_FORMAT, 'mip');
    this.tips = new TipCache(d);
    this.warpPipeline = d.createRenderPipeline({ layout: 'auto', vertex: { module: vs, entryPoint: 'vs' }, fragment: { module: d.createShaderModule({ code: WARP_WGSL }), entryPoint: 'fs', targets: [{ format: COLOR_FORMAT }] }, primitive: { topology: 'triangle-list' } });
    const dabModule = d.createShaderModule({ code: DAB_WGSL });
    this.dabPipeline = d.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: dabModule,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 32,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x2' },
              { shaderLocation: 1, offset: 8, format: 'float32' },
              { shaderLocation: 2, offset: 12, format: 'float32' },
              { shaderLocation: 3, offset: 16, format: 'float32' },
              { shaderLocation: 4, offset: 20, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: {
        module: dabModule,
        entryPoint: 'fs',
        targets: [
          {
            format: MASK_FORMAT,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'zero', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    });
    this.linearSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.nearestSampler = d.createSampler({ magFilter: 'nearest', minFilter: 'nearest' });
    this.dummyColor = this.tex(COLOR_FORMAT, 1, 1);
    this.dummyMask = this.tex(MASK_FORMAT, 1, 1);
    this.dummyAcc = this.tex(ACC_FORMAT, 1, 1);
    this.dummyLut = d.createTexture({ size: [1, 1, 1], dimension: '3d', format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING });
    this.mipUniformPremul = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.mipUniformPremul, 0, new Uint32Array([1, 0, 0, 0]));
    this.mipUniformPlain = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.mipUniformPlain, 0, new Uint32Array([0, 0, 0, 0]));
  }

  displayPipeline(format: GPUTextureFormat): GPURenderPipeline {
    let p = this.displayPipelines.get(format);
    if (!p) {
      const m = this.device.createShaderModule({ code: DISPLAY_WGSL });
      p = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: m, entryPoint: 'vs' },
        fragment: { module: m, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      this.displayPipelines.set(format, p);
    }
    return p;
  }

  tex(format: GPUTextureFormat, w: number, h: number, mips = 1): GPUTexture {
    return this.device.createTexture({
      size: [w, h],
      format,
      mipLevelCount: mips,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    });
  }

  /**
   * Een losse tegel van 512 bij 512 kost op Windows ruim 4 MB in plaats van 2: het geheugen gaat er per macht
   * van twee en er komt een randje bij. Als lagen van één grotere textuur is het 2,2 MB (gemeten, Intel UHD).
   * Daarom delen tegels van dezelfde soort een blok; een blok zonder tegels gaat meteen weg.
   */
  private blocks = new Map<string, Block[]>();

  slot(format: GPUTextureFormat, size: number, levels = 1): Slot {
    const key = `${format} ${size} ${levels}`;
    let list = this.blocks.get(key);
    if (!list) this.blocks.set(key, (list = []));
    let block = list.find((b) => b.free.length);
    if (!block) {
      const bytes = size * size * (format === ACC_FORMAT ? 16 : format === MASK_FORMAT ? 2 : 8) * (levels > 1 ? 4 / 3 : 1);
      const n = Math.max(1, Math.min(32, Math.floor((16 * 1024 * 1024) / bytes)));
      const texture = this.device.createTexture({
        size: [size, size, n],
        format,
        mipLevelCount: levels,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      block = { texture, layers: n, free: Array.from({ length: n }, (_, i) => n - 1 - i), used: new Set() };
      list.push(block);
    }
    const own = block;
    const layer = own.free.pop()!;
    const t = new Slot(own.texture, layer, () => {
      own.free.push(layer);
      if (own.free.length < own.layers) return;
      own.texture.destroy();
      list.splice(list.indexOf(own), 1);
    });
    if (own.used.has(layer)) {
      // hier zat al eens een tegel: leegmaken, zoals een nieuwe textuur ook leeg is
      const enc = this.device.createCommandEncoder();
      enc.beginRenderPass({ colorAttachments: [{ view: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
      this.device.queue.submit([enc.finish()]);
    }
    own.used.add(layer);
    return t;
  }

  /** Verkleinde versies (niveau 1 en hoger) van een tegel staan apart: van geschiedenistegels kunnen ze weg. */
  private small = new WeakMap<Tex, Slot>();

  /** Tegel met `levels` niveaus, de verkleinde versies apart. */
  tileTex(format: GPUTextureFormat, size: number, levels: number): Slot {
    const t = this.slot(format, size);
    if (levels > 1) this.addSmall(t, levels);
    return t;
  }
  addSmall(t: Tex, levels: number) {
    this.small.set(t, this.slot(t.format, t.width >> 1, levels - 1));
  }
  hasSmall(t: Tex) {
    return this.small.has(t);
  }
  dropSmall(t: Tex) {
    this.small.get(t)?.destroy();
    this.small.delete(t);
  }
  dropTile(t: Tex) {
    this.dropSmall(t);
    t.destroy();
  }

  /** Waar detailniveau `lod` van een textuur staat. */
  level(t: Tex, lod: number): { tex: Tex; mipLevel: number } {
    const s = lod > 0 ? this.small.get(t) : undefined;
    return s ? { tex: s, mipLevel: lod - 1 } : { tex: t, mipLevel: lod };
  }

  /** Plaats in een textuur om van of naar te kopiëren. */
  at(t: Tex, x = 0, y = 0, lod = 0): GPUTexelCopyTextureInfo {
    const { tex, mipLevel } = this.level(t, lod);
    return tex instanceof Slot ? { texture: tex.texture, mipLevel, origin: [x, y, tex.layer] } : { texture: tex, mipLevel, origin: [x, y] };
  }

  /** Mipmaps 1..n opnieuw opbouwen uit niveau 0; `plain` = waarden zijn al voorvermenigvuldigd. */
  genMips(enc: GPUCommandEncoder, t: Tex, isMask: boolean, plain = isMask) {
    const pipe = isMask ? this.mipMask : this.mipColor;
    const levels = t.mipLevelCount + (this.small.get(t)?.mipLevelCount ?? 0);
    const view = (lvl: number) => {
      const l = this.level(t, lvl);
      return l.tex.createView({ baseMipLevel: l.mipLevel, mipLevelCount: 1 });
    };
    for (let lvl = 1; lvl < levels; lvl++) {
      const bg = this.device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view(lvl - 1) },
          { binding: 1, resource: { buffer: plain ? this.mipUniformPlain : this.mipUniformPremul } },
        ],
      });
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: view(lvl), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
      });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    }
  }

  /** Leest niveau 0 van een tegel terug naar het geheugen. */
  async readTexture(t: Tex, bytesPerPixel: number, w = t.width, h = t.height, x = 0, y = 0): Promise<ArrayBuffer> {
    const bpr = Math.ceil((w * bytesPerPixel) / 256) * 256;
    const buf = this.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer(this.at(t, x, y), { buffer: buf, bytesPerRow: bpr }, [w, h]);
    this.device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange());
    const rowBytes = w * bytesPerPixel;
    const out = new Uint8Array(rowBytes * h);
    if (bpr === rowBytes) out.set(src.subarray(0, out.length));
    else for (let y = 0; y < h; y++) out.set(src.subarray(y * bpr, y * bpr + rowBytes), y * rowBytes);
    buf.unmap();
    buf.destroy();
    return out.buffer;
  }
}

/** Een ringbuffer voor uniforms: elke render-pass krijgt een eigen 256-byte vak. */
export class UniformRing {
  readonly buffer: GPUBuffer;
  private data: ArrayBuffer;
  private slot = 0;
  private dirtyFrom = 0;
  constructor(private gpu: Gpu, readonly slots = 4096) {
    this.buffer = gpu.device.createBuffer({ size: slots * UNIFORM_SLOT, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.data = new ArrayBuffer(slots * UNIFORM_SLOT);
  }
  get full() {
    return this.slot >= this.slots;
  }
  get used() {
    return this.slot;
  }
  /** Geeft een offset terug; vul de bytes via de teruggegeven views. */
  alloc(): { offset: number; f32: Float32Array; u32: Uint32Array } {
    if (this.slot >= this.slots) throw new Error('uniform-ring vol');
    const offset = this.slot * UNIFORM_SLOT;
    this.slot++;
    return { offset, f32: new Float32Array(this.data, offset, 64), u32: new Uint32Array(this.data, offset, 64) };
  }
  /** Schrijft de gebruikte vakken naar de videokaart; roep aan vlak voor submit. */
  flush() {
    if (this.slot > this.dirtyFrom) {
      this.gpu.device.queue.writeBuffer(this.buffer, this.dirtyFrom * UNIFORM_SLOT, this.data, this.dirtyFrom * UNIFORM_SLOT, (this.slot - this.dirtyFrom) * UNIFORM_SLOT);
    }
    this.slot = 0;
    this.dirtyFrom = 0;
  }
}
