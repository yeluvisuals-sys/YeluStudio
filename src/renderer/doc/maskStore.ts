// Afgeleide maskers voor de compositie: laagmaskers met een zachte rand en vectormaskers als tegels.
// In de geschiedenis staan alleen de instellingen (straal, paden); de tegels worden hier berekend.
import type { DocSession } from './session';
import { walk, type Layer, type Mask, type MaskTileRef, type VectorMask, type Artboard } from '../../core/document';
import { corner, flatten } from '../../core/path';
import { engine, gatherMask, regionAround, scatterMask, wholeDoc } from './region';
import { shapeSelection } from './selectionOps';

interface Entry {
  src: object;
  key: string;
  out: Mask;
}
interface Job {
  id: string;
  src: object;
  key: string;
  make: () => Promise<Record<string, MaskTileRef>>;
  fill: number;
}

const frames = new WeakMap<Artboard, VectorMask>();
function vectorOf(l: Layer): VectorMask | undefined {
  if (l.kind !== 'group' || !l.artboard) return l.vectorMask;
  let v = frames.get(l.artboard);
  if (!v) {
    const { x, y, w, h } = l.artboard;
    frames.set(l.artboard, (v = { subpaths: [{ closed: true, anchors: [corner([x, y]), corner([x + w, y]), corner([x + w, y + h]), corner([x, y + h])] }], enabled: true }));
  }
  return v;
}

const own = (m: Mask) => Object.values(m.tiles).filter((t): t is string => typeof t === 'string');
/** tegels die toch gelijk zijn aan de vulling kunnen weg */
const trim = (t: Record<string, MaskTileRef>, fill: number) => Object.fromEntries(Object.entries(t).filter(([, r]) => typeof r === 'string' || r.solid !== fill));

export class MaskStore {
  private cache = new Map<string, Entry>();
  private queue = new Map<string, Job>();
  private running: Promise<void> | null = null;
  constructor(private d: DocSession, private changed: () => void) {}

  mask = (l: Layer): Mask | null => {
    const m = l.mask;
    if (!m?.enabled) return null;
    const r = m.feather ?? 0;
    if (r < 0.3 || !Object.keys(m.tiles).length) return m;
    const st = this.d.history.current;
    const key = `${r}|${m.fill}|${st.width}x${st.height}`;
    const e = this.cache.get(`m:${l.id}`);
    if (e && e.src === m.tiles && e.key === key) return e.out;
    // tijdens het schilderen het masker zelf tonen: de zachte rand volgt na de streek
    if (this.d.painting) return m;
    this.request({ id: `m:${l.id}`, src: m.tiles, key, fill: m.fill, make: () => this.feather(m.tiles, m.fill, r) });
    return e ? e.out : m;
  };

  /** Het vectormasker, of bij een tekengebied het kader ervan. */
  vector = (l: Layer): Mask | null => {
    const v = vectorOf(l);
    if (!v?.enabled) return null;
    const st = this.d.history.current;
    const r = v.feather ?? 0;
    const polys = v.subpaths.some((s) => s.anchors.length > 2 || (s.closed && s.anchors.length > 1));
    // nog geen pad: alles zichtbaar (of met omkeren ook alles, er valt niets weg te laten)
    if (!polys) return null;
    const key = `${r}|${v.invert ? 1 : 0}|${st.width}x${st.height}`;
    const e = this.cache.get(`v:${l.id}`);
    if (e && e.src === v.subpaths && e.key === key) return e.out;
    const fill = v.invert ? 1 : 0;
    this.request({
      id: `v:${l.id}`, src: v.subpaths, key, fill,
      make: async () => {
        const base = shapeSelection(this.d, v.subpaths.map((s) => flatten(s)).filter((p) => p.length >= 3))?.tiles ?? {};
        if (!v.invert && r < 0.3) return base;
        const full = v.invert ? await this.invert(base) : base;
        if (r < 0.3) return full;
        const out = await this.feather(full, fill, r);
        this.d.tiles.release(Object.values(full).filter((t): t is string => typeof t === 'string'));
        return out;
      },
    });
    return e?.out ?? null;
  };

  private async feather(tiles: Record<string, MaskTileRef>, fill: number, r: number) {
    const R = regionAround(this.d.history.current, Object.keys(tiles), 3 * r + 2);
    if (!R) return {};
    const px = await engine(this.d, 'mask_blur', { w: R.w, h: R.h, radius: r }, await gatherMask(this.d, tiles, fill, R));
    return trim(scatterMask(this.d, px, R), fill);
  }

  private async invert(tiles: Record<string, MaskTileRef>) {
    const R = regionAround(this.d.history.current, Object.keys(tiles), 0);
    if (!R) return {};
    const { inverseTable } = await import('./layerOps');
    const inv = inverseTable();
    const px = await gatherMask(this.d, tiles, 0, R);
    this.d.tiles.release(Object.values(tiles).filter((t): t is string => typeof t === 'string'));
    for (let i = 0; i < px.length; i++) px[i] = inv[px[i]];
    return trim(scatterMask(this.d, px, R), 1);
  }

  private request(j: Job) {
    this.queue.set(j.id, j);
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
  }

  private async run() {
    await Promise.resolve();
    while (this.queue.size) {
      const j = this.queue.values().next().value as Job;
      this.queue.delete(j.id);
      const e = this.cache.get(j.id);
      if (e && e.src === j.src && e.key === j.key) continue;
      let tiles: Record<string, MaskTileRef>;
      try {
        tiles = await j.make();
      } catch (err) {
        if (this.d.closed) return;
        console.error(err);
        this.d.onError?.(err instanceof Error ? err.message : String(err));
        continue;
      }
      this.d.tiles.flushMips();
      this.cache.set(j.id, { src: j.src, key: j.key, out: { tiles, fill: j.fill, enabled: true } });
      if (e) this.d.tiles.release(own(e.out));
      this.changed();
    }
  }

  /** Wacht tot alle maskers van deze lagen er zijn. */
  async ensure(layers: Layer[]) {
    for (let i = 0; i < 4; i++) {
      walk(layers, (l) => void (this.mask(l), this.vector(l)));
      if (!this.running) return;
      while (this.running) await this.running;
    }
  }

  /** Hoeveel de maskers samen doorlaten (1 per pixel) in een gebied, met hun dichtheid; null = alles. */
  async coverage(l: Layer, R: ReturnType<typeof wholeDoc>, H: Float32Array, lod = 0): Promise<Float32Array | null> {
    await this.ensure([l.kind === 'group' ? { ...l, children: [] } : l]);
    let out: Float32Array | null = null;
    for (const [m, density] of [[this.mask(l), l.mask?.density ?? 1], [this.vector(l), l.vectorMask?.density ?? 1]] as [Mask | null, number][]) {
      if (!m) continue;
      const px = await gatherMask(this.d, m.tiles, m.fill, R, undefined, lod);
      out ??= new Float32Array(px.length).fill(1);
      for (let i = 0; i < px.length; i++) out[i] *= 1 - density * (1 - H[px[i]]);
    }
    return out;
  }

  dispose() {
    for (const e of this.cache.values()) this.d.tiles.release(own(e.out));
    this.cache.clear();
  }
}
