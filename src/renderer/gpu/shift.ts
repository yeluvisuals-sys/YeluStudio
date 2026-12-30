// Tegels over hele pixels verschuiven, rechtstreeks op de videokaart: geen pixels terughalen, dus
// verplaatsen is meteen klaar, ook op een grote foto. De pixels blijven exact dezelfde.
import { COLOR_FORMAT, MASK_FORMAT, TILE, type Gpu, type Tex } from './gpu';
import type { TileKind, TileStore } from './tiles';
import { toHalf } from '../../core/half';
import { parseKey, tileKey, type MaskTileRef, type TileRef } from '../../core/document';

type Size = { width: number; height: number };
/** Een stuk van een brontegel dat in een doeltegel terechtkomt (documentpixels van de doelplaats). */
export interface ShiftPart<R> { ref: R; sx: number; sy: number; dx: number; dy: number; w: number; h: number }
export interface ShiftPlan<R> { key: string; parts: ShiftPart<R>[]; area: number; covered: number }

/** Welke stukken in welke tegel komen. `from` = zover telt de bron (buiten het beeld staat niets). */
export function shiftPlan<R>(tiles: Record<string, R>, from: Size, to: Size, dx: number, dy: number): ShiftPlan<R>[] {
  const out = new Map<string, ShiftPlan<R>>();
  for (const [k, ref] of Object.entries(tiles)) {
    if (ref === undefined) continue;
    const [tx, ty] = parseKey(k);
    const x0 = Math.max(0, tx * TILE + dx), y0 = Math.max(0, ty * TILE + dy);
    const x1 = Math.min(to.width, Math.min(from.width, (tx + 1) * TILE) + dx), y1 = Math.min(to.height, Math.min(from.height, (ty + 1) * TILE) + dy);
    for (let y = y0; y < y1; ) {
      const v = Math.floor(y / TILE), h = Math.min(y1, (v + 1) * TILE) - y;
      for (let x = x0; x < x1; ) {
        const u = Math.floor(x / TILE), w = Math.min(x1, (u + 1) * TILE) - x;
        const key = tileKey(u, v);
        let p = out.get(key);
        if (!p) out.set(key, (p = { key, parts: [], area: Math.min(TILE, to.width - u * TILE) * Math.min(TILE, to.height - v * TILE), covered: 0 }));
        p.parts.push({ ref, sx: x - dx - tx * TILE, sy: y - dy - ty * TILE, dx: x - u * TILE, dy: y - v * TILE, w, h });
        p.covered += w * h;
        x += w;
      }
      y += h;
    }
  }
  return [...out.values()];
}

const solidOf = (r: unknown): number[] | null => (typeof r === 'string' ? null : ([(r as { solid: number | number[] }).solid].flat() as number[]));

/** `half` = tegels die meteen verder verwerkt worden: zonder verkleinde versies. `fill` = de waarde waar geen tegel staat (maskers); kleurlagen zijn daar doorzichtig. */
export async function shiftTiles<R extends TileRef | MaskTileRef>(gpu: Gpu, store: TileStore, kind: TileKind, tiles: Record<string, R>, from: Size, to: Size, dx: number, dy: number, fill = 0, signal?: AbortSignal, half?: (key: string) => boolean): Promise<Record<string, R>> {
  const dev = gpu.device, out: Record<string, R> = {}, made: string[] = [], check: string[] = [];
  const outside = kind === 'mask' ? [fill] : [0, 0, 0, 0];
  const work: ShiftPlan<R>[] = [];
  for (const p of shiftPlan(tiles, from, to, dx, dy)) {
    // overal dezelfde effen waarde: dan hoeft er geen tegel te komen
    const s = solidOf(p.parts[0].ref);
    const same = s && p.parts.every((q) => solidOf(q.ref)?.join() === s.join()) && (p.covered === p.area || s.join() === outside.join());
    if (!same) work.push(p);
    else if (s.join() !== outside.join()) out[p.key] = p.parts[0].ref;
  }
  const solids = new Map<string, Tex>();
  try {
    for (let i = 0; i < work.length; i += 16) {
      const batch = work.slice(i, i + 16);
      await store.ensure(batch.flatMap((p) => p.parts.flatMap((q) => (typeof q.ref === 'string' ? [q.ref] : []))));
      if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      const enc = dev.createCommandEncoder();
      const clear = (t: Tex, c: number[]) =>
        enc.beginRenderPass({ colorAttachments: [{ view: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [c[0], c[1] ?? 0, c[2] ?? 0, c[3] ?? 1] }] }).end();
      for (const p of batch) {
        const { id, tex } = store.create(kind);
        made.push(id);
        out[p.key] = id as R;
        clear(tex, outside);
        for (const q of p.parts) {
          let src: Tex | null | undefined;
          const s = solidOf(q.ref);
          if (s) {
            src = solids.get(s.join());
            if (!src) {
              src = gpu.tex(kind === 'color' ? COLOR_FORMAT : MASK_FORMAT, TILE, TILE);
              clear(src, s);
              solids.set(s.join(), src);
            }
          } else src = store.get(q.ref as string);
          if (!src) throw new Error('tegel niet geladen');
          enc.copyTextureToTexture(gpu.at(src, q.sx, q.sy), gpu.at(tex, q.dx, q.dy), [q.w, q.h]);
        }
        if (half?.(p.key)) continue;
        gpu.genMips(enc, tex, kind === 'mask');
        if (p.covered < p.area) check.push(p.key);
      }
      dev.queue.submit([enc.finish()]);
    }
    // langs de rand kan een tegel leeg gebleven zijn: die niet bewaren, anders groeit de laag bij elke stap
    if (check.length) {
      const S = TILE / 4, ch = kind === 'color' ? 4 : 1, none = toHalf(fill);
      const empty = new Set(check);
      await store.readRects(kind, check.map((k) => ({ id: out[k] as string, x: 0, y: 0, w: S, h: S })), 2, (i, px, stride) => {
        for (let y = 0; y < S; y++)
          for (let x = ch - 1; x < S * ch; x += ch) if (ch === 4 ? px[y * stride + x] & 0x7fff : px[y * stride + x] !== none) return void empty.delete(check[i]);
      }, signal);
      for (const k of empty) {
        store.release([out[k] as string]);
        delete out[k];
      }
    }
    return out;
  } catch (e) {
    store.release(made);
    throw e;
  } finally {
    for (const t of solids.values()) t.destroy();
  }
}
