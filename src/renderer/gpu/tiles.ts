// Pixeltegels op de videokaart. Een tegel heeft een uniek id en verandert nooit:
// een bewerking maakt een nieuwe tegel. Tegels die alleen nog in de geschiedenis
// voorkomen, kunnen naar schijf (de sessiemap) en worden pas teruggeladen als nodig.
import { Gpu, TILE, MIP_LEVELS, COLOR_FORMAT, MASK_FORMAT } from './gpu';
import { newId } from '../../core/document';

export type TileKind = 'color' | 'mask';

interface Entry {
  kind: TileKind;
  tex: GPUTexture | null;
  persisted: boolean; // staat in de sessiemap op schijf
  lastUse: number;
  /** tijdstip van het laatste gebruik (ms) */
  seen: number;
  loading: Promise<void> | null;
}

export interface TileIo {
  write(tiles: { id: string; data: ArrayBuffer }[]): Promise<void>;
  read(id: string): Promise<ArrayBuffer>;
}

export const BYTES: Record<TileKind, number> = { color: 8, mask: 2 };
const MIP_FACTOR = 4 / 3;

export class TileStore {
  private entries = new Map<string, Entry>();
  private clock = 0;
  /** wordt aangeroepen als een tegel van schijf geladen is (opnieuw tekenen) */
  onLoaded: (() => void) | null = null;

  constructor(private gpu: Gpu, private io: TileIo) {}

  private texFor(kind: TileKind) {
    return this.gpu.tex(kind === 'color' ? COLOR_FORMAT : MASK_FORMAT, TILE, TILE, MIP_LEVELS);
  }

  /** Maakt een nieuwe, lege (transparante/zwarte) tegel. */
  create(kind: TileKind): { id: string; tex: GPUTexture } {
    const id = newId(kind === 'color' ? 't' : 'm');
    const tex = this.texFor(kind);
    this.entries.set(id, { kind, tex, persisted: false, lastUse: ++this.clock, seen: performance.now(), loading: null });
    return { id, tex };
  }

  /** Registreert een tegel die op schijf staat (bij openen van een project of herstel). */
  registerOnDisk(id: string, kind: TileKind) {
    if (!this.entries.has(id)) this.entries.set(id, { kind, tex: null, persisted: true, lastUse: 0, seen: 0, loading: null });
  }

  has(id: string) {
    return this.entries.has(id);
  }
  kind(id: string): TileKind | null {
    return this.entries.get(id)?.kind ?? null;
  }

  /** De textuur, of null als die nog van schijf geladen wordt (laden start dan automatisch). */
  get(id: string): GPUTexture | null {
    const e = this.entries.get(id);
    if (!e) return null;
    e.lastUse = ++this.clock;
    e.seen = performance.now();
    if (e.tex) return e.tex;
    if (!e.loading) e.loading = this.load(id, e);
    return null;
  }

  async ensure(ids: Iterable<string>): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e || e.tex) continue;
      if (!e.loading) e.loading = this.load(id, e);
      waits.push(e.loading);
    }
    await Promise.all(waits);
  }

  private async load(id: string, e: Entry) {
    try {
      const data = await this.io.read(id);
      const tex = this.texFor(e.kind);
      this.gpu.device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: TILE * BYTES[e.kind] }, [TILE, TILE]);
      const enc = this.gpu.device.createCommandEncoder();
      this.gpu.genMips(enc, tex, e.kind === 'mask');
      this.gpu.device.queue.submit([enc.finish()]);
      e.tex = tex;
      this.onLoaded?.();
    } finally {
      e.loading = null;
    }
  }

  /** Vult een nieuwe tegel met pixels (half float). */
  upload(kind: TileKind, data: ArrayBufferView | ArrayBuffer, offset: number, bytesPerRow: number, w: number, h: number): string {
    const { id, tex } = this.create(kind);
    const src = data instanceof ArrayBuffer ? data : data.buffer;
    const base = data instanceof ArrayBuffer ? 0 : data.byteOffset;
    this.gpu.device.queue.writeTexture({ texture: tex }, src as ArrayBuffer, { offset: base + offset, bytesPerRow }, [w, h]);
    this.pendingMips.push([tex, kind === 'mask']);
    if (this.pendingMips.length >= 32) this.flushMips();
    return id;
  }

  private pendingMips: [GPUTexture, boolean][] = [];
  /** Bouwt de mipmaps van geüploade tegels; roep aan na een reeks upload()-aanroepen. */
  flushMips() {
    if (!this.pendingMips.length) return;
    const enc = this.gpu.device.createCommandEncoder();
    for (const [t, m] of this.pendingMips) this.gpu.genMips(enc, t, m);
    this.pendingMips = [];
    this.gpu.device.queue.submit([enc.finish()]);
  }

  async readback(id: string): Promise<ArrayBuffer> {
    const e = this.entries.get(id);
    if (!e) throw new Error('tegel bestaat niet');
    if (!e.tex) {
      if (e.persisted) return this.io.read(id);
      await this.ensure([id]);
    }
    return this.gpu.readTexture(e.tex!, BYTES[e.kind]);
  }

  /** Haalt tegels die 20 s niet gebruikt zijn en al op schijf staan uit het videogeheugen, tot onder `budget`. */
  evictIdle(budget: number) {
    let bytes = this.residentBytes();
    if (bytes <= budget) return;
    const old = performance.now() - 20000;
    for (const e of [...this.entries.values()].filter((e) => e.tex && e.persisted && e.seen < old).sort((a, b) => a.lastUse - b.lastUse)) {
      if (bytes <= budget) break;
      e.tex!.destroy();
      e.tex = null;
      bytes -= TILE * TILE * BYTES[e.kind] * MIP_FACTOR;
    }
  }

  /** Schrijft tegels die nog niet op schijf staan naar de sessiemap. */
  async persist(ids: Iterable<string>, onProgress?: (done: number, total: number) => void) {
    const todo = [...ids].filter((id) => {
      const e = this.entries.get(id);
      return e && !e.persisted && e.tex;
    });
    let done = 0;
    let next = 0;
    const batch = 8;
    // enkele groepen tegelijk: lezen van de videokaart, inpakken en schrijven lopen door elkaar
    const worker = async () => {
      while (next < todo.length) {
        const part = todo.slice(next, (next += batch));
        const tiles = await Promise.all(part.map(async (id) => ({ id, data: await this.readback(id) })));
        await this.io.write(tiles);
        for (const id of part) {
          const e = this.entries.get(id);
          if (e) e.persisted = true;
        }
        done += part.length;
        onProgress?.(done, todo.length);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  markPersisted(ids: string[]) {
    for (const id of ids) {
      const e = this.entries.get(id);
      if (e) e.persisted = true;
    }
  }

  isPersisted(id: string) {
    return this.entries.get(id)?.persisted ?? false;
  }

  /**
   * Inhoudsversie van een tegel. Een tegel-id is onveranderlijk zodra hij in de geschiedenis staat,
   * maar tijdens een penseelstreek wordt de nieuwe tegel telkens bijgewerkt: dan stijgt de versie,
   * zodat de compositiecache weet dat hij opnieuw moet rekenen.
   */
  private versions = new Map<string, number>();
  touch(id: string) {
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
  }
  version(id: string): number {
    return this.versions.get(id) ?? 0;
  }

  release(ids: string[]) {
    for (const id of ids) {
      this.versions.delete(id);
      const e = this.entries.get(id);
      if (!e) continue;
      e.tex?.destroy();
      this.entries.delete(id);
    }
  }

  residentBytes(filter?: (id: string) => boolean): number {
    let b = 0;
    for (const [id, e] of this.entries) if (e.tex && (!filter || filter(id))) b += TILE * TILE * BYTES[e.kind] * MIP_FACTOR;
    return b;
  }

  /**
   * Houdt het geheugen van tegels die alleen in de geschiedenis staan onder `budget` bytes
   * door de oudste naar schijf te schrijven en uit het geheugen te halen.
   */
  async evict(historyOnly: Set<string>, budget: number) {
    const cands = [...historyOnly]
      .map((id) => [id, this.entries.get(id)] as const)
      .filter(([, e]) => e?.tex)
      .sort((a, b) => a[1]!.lastUse - b[1]!.lastUse);
    let bytes = cands.reduce((s, [, e]) => s + TILE * TILE * BYTES[e!.kind] * MIP_FACTOR, 0);
    for (const [id, e] of cands) {
      if (bytes <= budget) break;
      if (!e!.persisted) await this.persist([id]);
      // tijdens het wachten kan de tegel weer in gebruik genomen zijn
      if (!historyOnly.has(id) || !e!.tex) continue;
      e!.tex.destroy();
      e!.tex = null;
      bytes -= TILE * TILE * BYTES[e!.kind] * MIP_FACTOR;
    }
  }

  destroyAll() {
    for (const e of this.entries.values()) e.tex?.destroy();
    this.entries.clear();
  }
}
