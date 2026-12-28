// Videokaart: apparaat, pijplijnen en hulpfuncties.
import { TipCache } from './tips';
import { WARP_WGSL, COMPOSITE_WGSL, COPY_WGSL, DAB_WGSL, DISPLAY_WGSL, FULLSCREEN_VS, MIP_WGSL, APPLY_WGSL, ADJUST_LUT_WGSL, ADJUST_WGSL, FILTER_WGSL } from './shaders';

export const TILE = 512;
export const MIP_LEVELS = 10; // 512 .. 1
export const COLOR_FORMAT: GPUTextureFormat = 'rgba16float';
export const MASK_FORMAT: GPUTextureFormat = 'r16float';
export const ACC_FORMAT: GPUTextureFormat = 'rgba32float';
export const UNIFORM_SLOT = 256;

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
   * Verkleinde versies (niveau 1 en hoger) van documenttegels zitten in een eigen textuur. Samen in één
   * textuur kost een tegel op Windows 4 MB in plaats van 2,7: het geheugen gaat er per macht van twee.
   * Apart is het 3 MB, en voor tegels uit de geschiedenis kunnen de verkleinde versies weg.
   */
  private small = new WeakMap<GPUTexture, GPUTexture>();

  /** Tegel met `levels` niveaus, de verkleinde versies apart. */
  tileTex(format: GPUTextureFormat, size: number, levels: number): GPUTexture {
    const t = this.tex(format, size, size);
    if (levels > 1) this.addSmall(t, levels);
    return t;
  }
  addSmall(t: GPUTexture, levels: number) {
    this.small.set(t, this.tex(t.format, t.width >> 1, t.height >> 1, levels - 1));
  }
  hasSmall(t: GPUTexture) {
    return this.small.has(t);
  }
  dropSmall(t: GPUTexture) {
    this.small.get(t)?.destroy();
    this.small.delete(t);
  }
  dropTile(t: GPUTexture) {
    this.dropSmall(t);
    t.destroy();
  }

  /** Waar detailniveau `lod` van een textuur staat. */
  level(t: GPUTexture, lod: number): { texture: GPUTexture; mipLevel: number } {
    const s = lod > 0 ? this.small.get(t) : undefined;
    return s ? { texture: s, mipLevel: lod - 1 } : { texture: t, mipLevel: lod };
  }

  /** Mipmaps 1..n opnieuw opbouwen uit niveau 0; `plain` = waarden zijn al voorvermenigvuldigd. */
  genMips(enc: GPUCommandEncoder, t: GPUTexture, isMask: boolean, plain = isMask) {
    const pipe = isMask ? this.mipMask : this.mipColor;
    const levels = t.mipLevelCount + (this.small.get(t)?.mipLevelCount ?? 0);
    const view = (lvl: number) => {
      const l = this.level(t, lvl);
      return l.texture.createView({ baseMipLevel: l.mipLevel, mipLevelCount: 1 });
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
  async readTexture(t: GPUTexture, bytesPerPixel: number, w = t.width, h = t.height, x = 0, y = 0): Promise<ArrayBuffer> {
    const bpr = Math.ceil((w * bytesPerPixel) / 256) * 256;
    const buf = this.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: t, origin: [x, y] }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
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
