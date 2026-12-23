// Penseelpunten en textuurpatronen als grijze texturen (met verkleinde niveaus), één keer per punt.
import { builtinTipPixels, type TipRef } from '../../core/brushDabs';
import { patternPixels } from '../../core/pattern';
import type { PatternRef } from '../../core/adjust';

export class TipCache {
  private tips = new Map<string, GPUTexture>();
  private patterns = new Map<string, GPUTexture>();
  /** haalt de grijswaarden van een eigen penseelpunt van schijf (wordt door de app ingesteld) */
  loader: ((id: string) => Promise<Uint8Array | null>) | null = null;

  constructor(private device: GPUDevice) {}

  /** Laadt de punt; daarna geeft `get` de textuur. */
  async ensure(t: TipRef): Promise<boolean> {
    if (this.tips.has(t.id)) return true;
    const px = builtinTipPixels(t.id) ?? (await this.loader?.(t.id)) ?? null;
    if (!px || px.length < t.w * t.h) return false;
    if (!this.tips.has(t.id)) {
      this.tips.set(t.id, this.gray(px, t.w, t.h));
      for (const [id, tex] of this.tips) {
        if (this.tips.size <= 40) break;
        if (id === t.id) continue;
        this.tips.delete(id);
        void this.device.queue.onSubmittedWorkDone().then(() => tex.destroy());
      }
    }
    return true;
  }

  get(id: string): GPUTexture | undefined {
    return this.tips.get(id);
  }

  forget(id: string) {
    this.tips.delete(id);
  }

  /** Helderheid van een patroon (doorzichtig telt als wit), herhaalbaar. */
  pattern(p: PatternRef): GPUTexture {
    const hit = this.patterns.get(p.id);
    if (hit) return hit;
    const { w, h, px } = patternPixels(p);
    const g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) {
      const a = px[i * 4 + 3] / 255;
      g[i] = Math.round((px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) * a + 255 * (1 - a));
    }
    const t = this.gray(g, w, h);
    this.patterns.set(p.id, t);
    return t;
  }

  private gray(px: Uint8Array, w: number, h: number): GPUTexture {
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const tex = this.device.createTexture({ size: [w, h], format: 'r8unorm', mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    let cur = px;
    for (let l = 0; l < levels; l++) {
      this.device.queue.writeTexture({ texture: tex, mipLevel: l }, cur as Uint8Array<ArrayBuffer>, { bytesPerRow: w }, [w, h]);
      const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1);
      const next = new Uint8Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const x1 = Math.min(w - 1, 2 * x + 1), y1 = Math.min(h - 1, 2 * y + 1);
          next[y * W + x] = (cur[2 * y * w + 2 * x] + cur[2 * y * w + x1] + cur[y1 * w + 2 * x] + cur[y1 * w + x1] + 2) >> 2;
        }
      cur = next;
      w = W;
      h = H;
    }
    return tex;
  }
}
