// Klein voorbeeld van een kleurverloop, met dezelfde formules als op de foto.
import { artRamp, type ArtFill } from '../../core/art';
import { toHalfArray } from '../../core/half';
import { artUniforms } from './art';
import { ACC_FORMAT, COLOR_FORMAT, type Gpu } from './gpu';

const N = 256;

/** Tekent het verloop van `w` x `h` beeldpunten en geeft het als sRGB-pixels. */
export async function renderArt(gpu: Gpu, a: ArtFill, w: number, h: number): Promise<ImageData> {
  const d = gpu.device;
  const f = new Float32Array(60), n = new Uint32Array(f.buffer);
  n[3] = 13;
  f.set([1, 1, 0, 1], 4); // dekking, masker, -, documentpunten per pixel
  f.set([0, 0, w, h], 8);
  artUniforms(a, w, h, f, 12);
  f.set([1, 1, 1, 0], 24); // geen maskers en geen overvloeien op helderheid
  const buf = d.createBuffer({ size: 240, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(buf, 0, f);
  const ramp = gpu.tex(COLOR_FORMAT, N, 1), out = gpu.tex(ACC_FORMAT, w, h);
  try {
    d.queue.writeTexture({ texture: ramp }, toHalfArray(artRamp(a.colors, 'srgb', N)) as Uint16Array<ArrayBuffer>, { bytesPerRow: N * 8 }, [N, 1]);
    const pipe = gpu.artPipeline, enc = d.createCommandEncoder();
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setPipeline(pipe);
    rp.setBindGroup(0, d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: gpu.dummyAcc.createView() },
        { binding: 2, resource: gpu.dummyMask.createView() },
        { binding: 3, resource: gpu.dummyLut.createView({ dimension: '3d' }) },
        { binding: 4, resource: gpu.lutSampler },
        { binding: 5, resource: ramp.createView() },
        { binding: 6, resource: gpu.dummyMask.createView() },
      ],
    }));
    rp.draw(3);
    rp.end();
    d.queue.submit([enc.finish()]);
    const px = new Float32Array(await gpu.readTexture(out, 16, w, h));
    const img = new ImageData(w, h);
    for (let i = 0; i < img.data.length; i++) img.data[i] = Math.round(px[i] * 255);
    return img;
  } finally {
    buf.destroy();
    ramp.destroy();
    out.destroy();
  }
}
