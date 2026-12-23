// Natte vinger en mengpenseel. De natte vinger sleept kleur mee in de richting van de streek. Dit gebeurt op de processor,
// stempel na stempel, omdat elke stempel de pixels leest die de vorige net verschoven heeft.
// Het resultaat gaat per tegel naar NIEUWE tegels; de originelen blijven voor ongedaan maken.
import type { Gpu } from './gpu';
import type { TileStore } from './tiles';
import type { BrushSettings } from './brush';
import type { StrokeSource } from './clone';
import type { CloneSample } from '../../core/cloneMap';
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

/** Mengpenseel: alles 0..1. */
export interface MixerSettings {
  /** hoeveel verf het penseel van het doek opneemt */
  wet: number;
  /** hoeveel verf er op het penseel zit: weinig = de streek droogt snel op */
  load: number;
  /** verhouding verf van het doek tegenover de eigen kleur */
  mix: number;
  sample?: CloneSample;
}

interface CpuTile {
  key: string;
  /** voorvermenigvuldigde RGBA */
  px: Float32Array;
  /** wat er onder de laag te zien is (voorvermenigvuldigd), als er uit meer lagen bemonsterd wordt */
  under: Float32Array | null;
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
  /** afgelegde weg, voor het opdrogen van het mengpenseel */
  private path = 0;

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
    private opts: { paint: [number, number, number] | null; mixer?: MixerSettings; under?: StrokeSource | null; lockAlpha?: boolean } = { paint: null },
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
      let under: Float32Array | null = null;
      if (this.opts.under) {
        await this.opts.under.prepare([k]);
        const tex = this.opts.under.shifted(k);
        if (!tex) continue;
        const raw = new Uint16Array(await this.gpu.readTexture(tex, 8, w, h));
        under = new Float32Array(TILE * TILE * 4);
        for (let yy = 0; yy < h; yy++)
          for (let xx = 0; xx < w; xx++) {
            const i = (yy * w + xx) * 4, j = (yy * TILE + xx) * 4;
            const a = T[raw[i + 3]];
            for (let c = 0; c < 3; c++) under[j + c] = T[raw[i + c]] * a;
            under[j + 3] = a;
          }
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
      this.tiles.set(k, { key: k, px, under, sel, newId: id, newTex: tex, dirty: null });
    }
  }

  lift() {
    this.last = null;
    this.leftover = 0;
    this.buf = null;
    this.path = 0;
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
    const { paint: C, mixer: mx, lockAlpha } = this.opts;
    // verf raakt op: bij 100 % lading gaat het penseel ongeveer 40 keer zijn breedte mee
    const wetness = mx?.wet ?? 0;
    const left = mx ? Math.exp(-this.path / Math.max(1, st.size * 40 * mx.load * mx.load)) : 1;
    this.path += Math.max(1, st.size * Math.min(st.spacing, 0.1));
    // zonder nat doek telt alleen de eigen kleur; is die op, dan blijft het opgenomen mengsel over
    const fluid = Math.min(1, wetness * 2);
    const share = mx ? (wetness > 0 ? (1 - mx.mix * fluid) * left : 1) : 0;
    const give = mx ? (wetness > 0 ? share + (1 - share) * fluid : left) : 0;
    // elke plek krijgt zoveel stempels over zich als er in één penseelbreedte passen: het aandeel eigen verf daarover verdelen
    const own = share >= 1 ? 1 : 1 - Math.pow(1 - share, 1 / Math.max(1, st.size / Math.max(1, st.size * Math.min(st.spacing, 0.1))));
    const V = [0, 0, 0, 0];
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
          const U = t.under;
          for (let c = 0; c < 4; c++) V[c] = U ? P[pi + c] + U[pi + c] * (1 - P[pi + 3]) : P[pi + c];
          if (first) {
            // vinger met verf begint met de voorgrondkleur, anders met wat er ligt
            for (let c = 0; c < 4; c++) B[bi + c] = C && !mx ? (c < 3 ? C[c] : 1) : V[c];
            if (!mx) continue;
          }
          // zacht naar de rand toe, zoals de penseelpunt
          let f = dist <= h ? 1 : 1 - smooth((dist - h) / (1 - h));
          f *= k0;
          if (t.sel) f *= t.sel[(gy - oy) * TILE + (gx - ox)];
          const a0 = P[pi + 3];
          if (mx) {
            const q = f * give;
            for (let c = 0; c < 4; c++) {
              // opnemen van het doek, dan mengen met de eigen verf
              B[bi + c] += (V[c] - B[bi + c]) * (0.08 + 0.5 * wetness);
              const mixd = B[bi + c] + ((c < 3 ? C![c] : 1) - B[bi + c]) * own;
              P[pi + c] += (mixd - P[pi + c]) * q;
            }
          } else {
            for (let c = 0; c < 4; c++) {
              const carried = V[c] + (B[bi + c] - V[c]) * s; // penseel neemt wat van de ondergrond op
              P[pi + c] += (carried - P[pi + c]) * f;
              B[bi + c] = carried;
            }
          }
          if (lockAlpha) {
            const k = P[pi + 3] > 1e-6 ? a0 / P[pi + 3] : 0;
            for (let c = 0; c < 4; c++) P[pi + c] *= k;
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
    this.opts.under?.destroy();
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
