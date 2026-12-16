// Natte vinger: sleept kleur mee in de richting van de streek. Dit gebeurt op de processor,
// stempel na stempel, omdat elke stempel de pixels leest die de vorige net verschoven heeft.
// Het resultaat gaat per tegel naar NIEUWE tegels; de originelen blijven voor ongedaan maken.
import type { Gpu } from './gpu';
import type { TileStore } from './tiles';
import type { BrushSettings } from './brush';
import { fromHalf, toHalf } from '../../core/half';
import { TILE, parseKey, tileKey, type MaskTileRef, type TileRef } from '../../core/document';

let FROM: Float32Array | null = null;
const fromTable = () => {
  if (!FROM) {
    FROM = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) FROM[i] = fromHalf(i);
  }
  return FROM;
};

interface CpuTile {
  key: string;
  /** voorvermenigvuldigde RGBA */
  px: Float32Array;
  sel: Float32Array | null;
  newId: string;
  newTex: GPUTexture;
  dirty: [number, number, number, number] | null;
}

export class SmudgeStroke {
  private tiles = new Map<string, CpuTile>();
  private last: [number, number] | null = null;
  private leftover = 0;
  /** de kleur die het penseel meedraagt (voorvermenigvuldigd), rond het stempelmidden */
  private buf: Float32Array | null = null;
  private R: number;

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private src: Record<string, TileRef>,
    private sel: Record<string, MaskTileRef> | null,
    private settings: BrushSettings,
    /** 0..1: hoeveel kleur het penseel vasthoudt (1 = sleept de beginkleur helemaal mee) */
    private strength: number,
    private docW: number,
    private docH: number,
  ) {
    this.R = Math.ceil(settings.size / 2) + 1;
  }

  get replaced(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, t] of this.tiles) out[k] = t.newId;
    return out;
  }

  get keys(): string[] {
    return [...this.tiles.keys()];
  }

  private keysIn(x0: number, y0: number, x1: number, y1: number): string[] {
    const out: string[] = [];
    const tx0 = Math.max(0, Math.floor(x0 / TILE)), ty0 = Math.max(0, Math.floor(y0 / TILE));
    const tx1 = Math.min(Math.ceil(this.docW / TILE) - 1, Math.floor(x1 / TILE)), ty1 = Math.min(Math.ceil(this.docH / TILE) - 1, Math.floor(y1 / TILE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push(tileKey(tx, ty));
    return out;
  }

  origIdsAround(x: number, y: number): string[] {
    const r = this.R + 2;
    const [lx, ly] = this.last ?? [x, y];
    const ids: string[] = [];
    for (const k of this.keysIn(Math.min(x, lx) - r, Math.min(y, ly) - r, Math.max(x, lx) + r, Math.max(y, ly) + r)) {
      if (this.tiles.has(k)) continue;
      const o = this.src[k];
      if (typeof o === 'string') ids.push(o);
      const s = this.sel?.[k];
      if (typeof s === 'string') ids.push(s);
    }
    return ids;
  }

  /** Leest de tegels rond (x, y) naar het geheugen (eenmalig per tegel). */
  async prepare(x: number, y: number) {
    const r = this.R + 2;
    const [lx, ly] = this.last ?? [x, y];
    const T = fromTable();
    for (const k of this.keysIn(Math.min(x, lx) - r, Math.min(y, ly) - r, Math.max(x, lx) + r, Math.max(y, ly) + r)) {
      if (this.tiles.has(k)) continue;
      const [tx, ty] = parseKey(k);
      const w = Math.min(TILE, this.docW - tx * TILE), h = Math.min(TILE, this.docH - ty * TILE);
      const px = new Float32Array(TILE * TILE * 4);
      const o = this.src[k];
      if (typeof o === 'string') {
        const tex = this.store.get(o);
        if (!tex) continue; // nog niet geladen: volgende keer
        const raw = new Uint16Array(await this.gpu.readTexture(tex, 8, w, h));
        for (let yy = 0; yy < h; yy++)
          for (let xx = 0; xx < w; xx++) {
            const i = (yy * w + xx) * 4, j = (yy * TILE + xx) * 4;
            const a = T[raw[i + 3]];
            px[j] = T[raw[i]] * a;
            px[j + 1] = T[raw[i + 1]] * a;
            px[j + 2] = T[raw[i + 2]] * a;
            px[j + 3] = a;
          }
      } else if (o) {
        const [r0, g0, b0, a0] = o.solid;
        for (let i = 0; i < TILE * TILE; i++) px.set([r0 * a0, g0 * a0, b0 * a0, a0], i * 4);
      }
      let sel: Float32Array | null = null;
      if (this.sel) {
        const s = this.sel[k];
        sel = new Float32Array(TILE * TILE);
        if (typeof s === 'string') {
          const tex = this.store.get(s);
          if (!tex) continue;
          const raw = new Uint16Array(await this.gpu.readTexture(tex, 2, w, h));
          for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) sel[yy * TILE + xx] = T[raw[yy * w + xx]];
        } else if (s) sel.fill(s.solid);
      }
      if (this.tiles.has(k)) continue; // intussen door een andere aanroep gelezen
      const { id, tex } = this.store.create('color');
      // de nieuwe tegel begint als kopie van het origineel
      const enc = this.gpu.device.createCommandEncoder();
      if (typeof o === 'string') enc.copyTextureToTexture({ texture: this.store.get(o)!, mipLevel: 0 }, { texture: tex, mipLevel: 0 }, [TILE, TILE]);
      else {
        const c = o ? o.solid : [0, 0, 0, 0];
        enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: { r: c[0], g: c[1], b: c[2], a: c[3] } }] }).end();
      }
      this.gpu.genMips(enc, tex, false);
      this.gpu.device.queue.submit([enc.finish()]);
      this.tiles.set(k, { key: k, px, sel, newId: id, newTex: tex, dirty: null });
    }
  }

  lift() {
    this.last = null;
    this.leftover = 0;
    this.buf = null;
  }

  addPoint(x: number, y: number): string[] {
    const st = this.settings;
    const step = Math.max(1, st.size * Math.min(st.spacing, 0.1));
    const dabs: [number, number][] = [];
    if (!this.last) {
      dabs.push([x, y]);
      this.last = [x, y];
    } else {
      const [lx, ly] = this.last;
      const dist = Math.hypot(x - lx, y - ly);
      let t = step - this.leftover;
      while (t <= dist) {
        dabs.push([lx + ((x - lx) * t) / dist, ly + ((y - ly) * t) / dist]);
        t += step;
      }
      this.leftover = dist - (t - step);
      this.last = [x, y];
    }
    for (const d of dabs) this.dab(d[0], d[1]);
    return this.upload();
  }

  private dab(cxf: number, cyf: number) {
    const st = this.settings;
    const r = st.size / 2;
    const R = this.R;
    const D = 2 * R + 1;
    const cx = Math.round(cxf), cy = Math.round(cyf);
    const first = !this.buf;
    if (!this.buf) this.buf = new Float32Array(D * D * 4);
    const B = this.buf;
    const h = Math.min(0.999, st.hardness);
    const k0 = st.opacity * st.flow;
    const s = this.strength;
    for (const key of this.keysIn(cx - R, cy - R, cx + R, cy + R)) {
      const t = this.tiles.get(key);
      if (!t) continue;
      const [tx, ty] = parseKey(key);
      const ox = tx * TILE, oy = ty * TILE;
      const x0 = Math.max(cx - R, ox), x1 = Math.min(cx + R, ox + TILE - 1, this.docW - 1);
      const y0 = Math.max(cy - R, oy), y1 = Math.min(cy + R, oy + TILE - 1, this.docH - 1);
      if (x1 < x0 || y1 < y0) continue;
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const dist = Math.hypot(gx + 0.5 - cxf, gy + 0.5 - cyf) / Math.max(r, 0.5);
          if (dist > 1) continue;
          const bi = ((gy - cy + R) * D + (gx - cx + R)) * 4;
          const pi = ((gy - oy) * TILE + (gx - ox)) * 4;
          const P = t.px;
          if (first) {
            B[bi] = P[pi];
            B[bi + 1] = P[pi + 1];
            B[bi + 2] = P[pi + 2];
            B[bi + 3] = P[pi + 3];
            continue;
          }
          // zacht naar de rand toe, zoals de penseelpunt
          let f = dist <= h ? 1 : 1 - smooth((dist - h) / (1 - h));
          f *= k0;
          if (t.sel) f *= t.sel[(gy - oy) * TILE + (gx - ox)];
          for (let c = 0; c < 4; c++) {
            const p = P[pi + c];
            const carried = p + (B[bi + c] - p) * s; // penseel neemt wat van de ondergrond op
            P[pi + c] = p + (carried - p) * f;
            B[bi + c] = carried;
          }
          const lx = gx - ox, ly = gy - oy;
          const dr = t.dirty;
          if (!dr) t.dirty = [lx, ly, lx, ly];
          else {
            if (lx < dr[0]) dr[0] = lx;
            if (ly < dr[1]) dr[1] = ly;
            if (lx > dr[2]) dr[2] = lx;
            if (ly > dr[3]) dr[3] = ly;
          }
        }
      }
    }
    // het penseel schuift mee: de gedragen kleur blijft rond het nieuwe midden liggen
  }

  /** Gewijzigde stukken naar de nieuwe tegels sturen. */
  private upload(): string[] {
    const changed: string[] = [];
    const d = this.gpu.device;
    const enc = d.createCommandEncoder();
    for (const t of this.tiles.values()) {
      const dr = t.dirty;
      if (!dr) continue;
      t.dirty = null;
      const w = dr[2] - dr[0] + 1, h = dr[3] - dr[1] + 1;
      const out = new Uint16Array(w * h * 4);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const pi = ((dr[1] + y) * TILE + dr[0] + x) * 4, o = (y * w + x) * 4;
          const a = t.px[pi + 3];
          const inv = a > 1e-6 ? 1 / a : 0;
          out[o] = toHalf(t.px[pi] * inv);
          out[o + 1] = toHalf(t.px[pi + 1] * inv);
          out[o + 2] = toHalf(t.px[pi + 2] * inv);
          out[o + 3] = toHalf(a);
        }
      d.queue.writeTexture({ texture: t.newTex, mipLevel: 0, origin: [dr[0], dr[1]] }, out, { bytesPerRow: w * 8 }, [w, h]);
      this.gpu.genMips(enc, t.newTex, false);
      this.store.touch(t.newId);
      changed.push(t.key);
    }
    d.queue.submit([enc.finish()]);
    return changed;
  }

  end() {
    this.tiles.clear();
    this.buf = null;
  }

  cancel() {
    this.store.release([...this.tiles.values()].map((t) => t.newId));
    this.end();
  }
}

function smooth(t: number) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}
