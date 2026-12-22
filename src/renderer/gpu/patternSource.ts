// Bron van de patroonstempel: het patroon herhaald over het hele document.
import { COLOR_FORMAT, Gpu, TILE } from './gpu';
import type { StrokeSource } from './clone';
import type { PatternRef } from '../../core/adjust';
import { patternPixels } from '../../core/pattern';
import { convertColor } from '../../core/color';
import { toHalfArray } from '../../core/half';
import { parseKey } from '../../core/document';
import type { SpaceId } from '../../shared/api';

export class PatternSource implements StrokeSource {
  private owned: GPUTexture[] = [];
  /** voorvermenigvuldigd, in de werkruimte */
  private px: Float32Array;
  private w: number;
  private h: number;

  constructor(private gpu: Gpu, pattern: PatternRef, space: SpaceId, private scale: number, private origin: [number, number]) {
    const p = patternPixels(pattern);
    let { w, h } = p;
    let f = new Float32Array(w * h * 4);
    const memo = new Map<number, [number, number, number]>();
    for (let i = 0; i < f.length; i += 4) {
      const id = (p.px[i] << 16) | (p.px[i + 1] << 8) | p.px[i + 2];
      let c = memo.get(id);
      if (!c) memo.set(id, (c = convertColor([p.px[i] / 255, p.px[i + 1] / 255, p.px[i + 2] / 255], 'srgb', space)));
      const a = p.px[i + 3] / 255;
      f[i] = c[0] * a; f[i + 1] = c[1] * a; f[i + 2] = c[2] * a; f[i + 3] = a;
    }
    // sterk verkleinen: eerst halveren, anders vallen er pixels weg
    while (this.scale <= 0.5 && w % 2 === 0 && h % 2 === 0) {
      const W = w / 2, H = h / 2, n = new Float32Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) {
        const i = (2 * y * w + 2 * x) * 4 + c;
        n[(y * W + x) * 4 + c] = (f[i] + f[i + 4] + f[i + w * 4] + f[i + w * 4 + 4]) / 4;
      }
      f = n; w = W; h = H;
      this.scale *= 2;
    }
    this.px = f;
    this.w = w;
    this.h = h;
  }

  async prepare() {}

  shifted(key: string): GPUTexture {
    const [tx, ty] = parseKey(key);
    const { px, w, h } = this;
    const out = new Float32Array(TILE * TILE * 4);
    const k = 1 / this.scale;
    const mod = (v: number, n: number) => ((v % n) + n) % n;
    const whole = k === 1;
    for (let y = 0; y < TILE; y++) {
      const v = (ty * TILE + y + 0.5 - this.origin[1]) * k - 0.5;
      const y0 = Math.floor(v + 1e-6), fy = whole ? 0 : v - y0;
      const a = mod(y0, h) * w, b = mod(y0 + 1, h) * w;
      for (let x = 0; x < TILE; x++) {
        const u = (tx * TILE + x + 0.5 - this.origin[0]) * k - 0.5;
        const x0 = Math.floor(u + 1e-6), fx = whole ? 0 : u - x0;
        const i0 = mod(x0, w), i1 = mod(x0 + 1, w), o = (y * TILE + x) * 4;
        for (let c = 0; c < 4; c++) {
          const top = px[(a + i0) * 4 + c] * (1 - fx) + px[(a + i1) * 4 + c] * fx;
          out[o + c] = fy ? top * (1 - fy) + (px[(b + i0) * 4 + c] * (1 - fx) + px[(b + i1) * 4 + c] * fx) * fy : top;
        }
        const al = out[o + 3];
        if (al > 0) { out[o] /= al; out[o + 1] /= al; out[o + 2] /= al; }
      }
    }
    const t = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
    this.gpu.device.queue.writeTexture({ texture: t }, toHalfArray(out) as Uint16Array<ArrayBuffer>, { bytesPerRow: TILE * 8 }, [TILE, TILE]);
    this.owned.push(t);
    return t;
  }

  destroy() {
    for (const t of this.owned) t.destroy();
    this.owned = [];
  }
}
