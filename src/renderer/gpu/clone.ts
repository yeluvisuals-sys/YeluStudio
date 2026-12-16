// Bron voor de kloonstempel en het retoucheerpenseel: levert per doeltegel een textuur met
// de bronpixels die bij die tegel horen (bron = doel + verschuiving). De bron is de toestand
// van vóór de streek (tegels veranderen nooit), dus er ontstaat geen herhaling in de streek zelf.
import { COLOR_FORMAT, Gpu, TILE } from './gpu';
import type { TileStore } from './tiles';
import { tilesNeeded, type Compositor, type Program } from './compositor';
import { parseKey, tileKey, type TileRef } from '../../core/document';

export type CloneSampling = { kind: 'layer'; tiles: Record<string, TileRef> } | { kind: 'all'; program: Program };

export class CloneSource {
  /** brontegels (sleutel -> textuur, of null = transparant) */
  private srcTiles = new Map<string, GPUTexture | null>();
  private owned: GPUTexture[] = [];
  readonly offset: [number, number];

  constructor(
    private gpu: Gpu,
    private store: TileStore,
    private compositor: Compositor,
    private sampling: CloneSampling,
    private docW: number,
    private docH: number,
    offset: [number, number],
  ) {
    this.offset = [Math.round(offset[0]), Math.round(offset[1])];
  }

  /** Sleutels van de brontegels die een doeltegel nodig heeft. */
  sourceKeys(destKey: string): string[] {
    const [tx, ty] = parseKey(destKey);
    const x0 = tx * TILE + this.offset[0], y0 = ty * TILE + this.offset[1];
    const out: string[] = [];
    const nx = Math.ceil(this.docW / TILE), ny = Math.ceil(this.docH / TILE);
    for (let sy = Math.floor(y0 / TILE); sy * TILE < y0 + TILE; sy++)
      for (let sx = Math.floor(x0 / TILE); sx * TILE < x0 + TILE; sx++) if (sx >= 0 && sy >= 0 && sx < nx && sy < ny) out.push(tileKey(sx, sy));
    return out;
  }

  /** Tegel-id's die geladen moeten zijn voor deze doeltegels. */
  neededIds(destKeys: string[]): string[] {
    const ids = new Set<string>();
    for (const dk of destKeys)
      for (const k of this.sourceKeys(dk)) {
        if (this.sampling.kind === 'layer') {
          const r = this.sampling.tiles[k];
          if (typeof r === 'string') ids.add(r);
        } else for (const id of tilesNeeded(this.sampling.program, k)) ids.add(id);
      }
    return [...ids];
  }

  /** Brontegel als textuur; undefined als die nog niet geladen is. */
  private sourceTile(k: string): GPUTexture | null | undefined {
    if (this.srcTiles.has(k)) return this.srcTiles.get(k)!;
    let t: GPUTexture | null;
    if (this.sampling.kind === 'layer') {
      const r = this.sampling.tiles[k];
      if (r === undefined) t = null;
      else if (typeof r === 'string') {
        const tex = this.store.get(r);
        if (!tex) return undefined;
        t = tex;
      } else {
        // effen tegel: een textuur vullen met die kleur
        t = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
        this.owned.push(t);
        const enc = this.gpu.device.createCommandEncoder();
        const [r0, g0, b0, a0] = r.solid;
        enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: r0, g: g0, b: b0, a: a0 } }] }).end();
        this.gpu.device.queue.submit([enc.finish()]);
      }
    } else {
      t = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
      if (!this.compositor.composeInto(this.sampling.program, k, t)) {
        t.destroy();
        return undefined;
      }
      this.owned.push(t);
    }
    this.srcTiles.set(k, t);
    return t;
  }

  /** Verschoven bron voor een doeltegel, of null als nog niet alles geladen is. */
  shifted(destKey: string): GPUTexture | null {
    const keys = this.sourceKeys(destKey);
    const tiles: [string, GPUTexture | null][] = [];
    for (const k of keys) {
      const t = this.sourceTile(k);
      if (t === undefined) return null;
      tiles.push([k, t]);
    }
    const [tx, ty] = parseKey(destKey);
    const ox = tx * TILE + this.offset[0], oy = ty * TILE + this.offset[1];
    const out = this.gpu.tex(COLOR_FORMAT, TILE, TILE);
    this.owned.push(out);
    const enc = this.gpu.device.createCommandEncoder();
    enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
    for (const [k, t] of tiles) {
      if (!t) continue;
      const [sx, sy] = parseKey(k);
      // overlap van brontegel en het gebied [ox, ox+TILE) x [oy, oy+TILE), binnen het document
      const x0 = Math.max(sx * TILE, ox, 0), y0 = Math.max(sy * TILE, oy, 0);
      const x1 = Math.min((sx + 1) * TILE, ox + TILE, this.docW), y1 = Math.min((sy + 1) * TILE, oy + TILE, this.docH);
      if (x1 <= x0 || y1 <= y0) continue;
      enc.copyTextureToTexture(
        { texture: t, mipLevel: 0, origin: [x0 - sx * TILE, y0 - sy * TILE] },
        { texture: out, mipLevel: 0, origin: [x0 - ox, y0 - oy] },
        [x1 - x0, y1 - y0],
      );
    }
    this.gpu.device.queue.submit([enc.finish()]);
    return out;
  }

  destroy() {
    for (const t of this.owned) t.destroy();
    this.owned = [];
    this.srcTiles.clear();
  }
}
