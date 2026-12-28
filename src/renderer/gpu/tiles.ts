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
  /** 0 = volle grootte; n = een voorbeeldtegel die 2^n keer kleiner is (alleen voor het scherm) */
  base: number;
}

/** Een stuk van een tegel om terug te lezen, in pixels van detailniveau `lod`. */
export interface TileRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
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

  private texFor(kind: TileKind, base = 0) {
    if (kind === 'color') return this.gpu.tileTex(COLOR_FORMAT, TILE >> base, MIP_LEVELS - base);
    return this.gpu.tex(MASK_FORMAT, TILE >> base, TILE >> base, MIP_LEVELS - base);
  }

  private bytesOf(e: Entry) {
    const small = e.kind === 'mask' || (e.tex && this.gpu.hasSmall(e.tex));
    return (TILE * TILE * BYTES[e.kind] * (small ? MIP_FACTOR : 1)) / 4 ** e.base;
  }

  /** De textuur en het niveau om een tegel op detailniveau `lod` te lezen (null = nog aan het laden). */
  level(id: string, lod: number): { texture: GPUTexture; mipLevel: number } | null {
    const t = this.get(id);
    if (!t) return null;
    const e = this.entries.get(id)!;
    if (lod > 0 && e.kind === 'color' && MIP_LEVELS - e.base > 1 && !this.gpu.hasSmall(t)) {
      // de verkleinde versies waren opgeruimd
      this.gpu.addSmall(t, MIP_LEVELS - e.base);
      const enc = this.gpu.device.createCommandEncoder();
      this.gpu.genMips(enc, t, false);
      this.gpu.device.queue.submit([enc.finish()]);
    }
    return this.gpu.level(t, lod);
  }

  /** Gooit de verkleinde versies weg van tegels die niet te zien zijn; ze komen vanzelf terug als het nodig is. */
  dropSmall(ids: Iterable<string>) {
    for (const id of ids) {
      const e = this.entries.get(id);
      if (e?.tex && e.kind === 'color') this.gpu.dropSmall(e.tex);
    }
  }

  /** Maakt een nieuwe, lege (transparante/zwarte) tegel. */
  create(kind: TileKind, base = 0): { id: string; tex: GPUTexture } {
    const id = newId(kind === 'color' ? 't' : 'm');
    const tex = this.texFor(kind, base);
    this.entries.set(id, { kind, tex, persisted: false, lastUse: ++this.clock, seen: performance.now(), loading: null, base });
    return { id, tex };
  }

  /** Registreert een tegel die op schijf staat (bij openen van een project of herstel). */
  registerOnDisk(id: string, kind: TileKind) {
    if (!this.entries.has(id)) this.entries.set(id, { kind, tex: null, persisted: true, lastUse: 0, seen: 0, loading: null, base: 0 });
  }

  /** Hoeveel keer (als macht van 2) deze tegel kleiner is dan gewoon; 0 voor alle echte tegels. */
  base(id: string): number {
    return this.entries.get(id)?.base ?? 0;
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
      if (!e) continue;
      e.seen = performance.now(); // zo meteen nodig: niet opruimen
      if (e.tex) continue;
      if (!e.loading) e.loading = this.load(id, e);
      waits.push(e.loading);
    }
    await Promise.all(waits);
  }

  private reading = 0;
  private readQueue: (() => void)[] = [];
  /** Hoogstens 12 tegels tegelijk inlezen: een hele foto ineens zou honderden megabytes extra vragen. */
  private async fromDisk(id: string): Promise<ArrayBuffer> {
    if (this.reading >= 12) await new Promise<void>((r) => this.readQueue.push(r));
    else this.reading++;
    try {
      return await this.io.read(id);
    } finally {
      const next = this.readQueue.shift();
      if (next) next();
      else this.reading--;
    }
  }

  private async load(id: string, e: Entry) {
    try {
      const data = await this.fromDisk(id);
      const tex = this.texFor(e.kind);
      this.gpu.device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: TILE * BYTES[e.kind] }, [TILE, TILE]);
      const enc = this.gpu.device.createCommandEncoder();
      this.gpu.genMips(enc, tex, e.kind === 'mask');
      this.gpu.device.queue.submit([enc.finish()]);
      e.tex = tex;
      e.seen = performance.now();
      this.onLoaded?.();
    } finally {
      e.loading = null;
    }
  }

  /** Vult een nieuwe tegel met pixels (half float). */
  upload(kind: TileKind, data: ArrayBufferView | ArrayBuffer, offset: number, bytesPerRow: number, w: number, h: number, base = 0): string {
    const { id, tex } = this.create(kind, base);
    const src = data instanceof ArrayBuffer ? data : data.buffer;
    const start = data instanceof ArrayBuffer ? 0 : data.byteOffset;
    this.gpu.device.queue.writeTexture({ texture: tex }, src as ArrayBuffer, { offset: start + offset, bytesPerRow }, [w, h]);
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

  /**
   * Leest stukken van tegels terug op detailniveau `lod`, veel tegelijk in één buffer. `put` krijgt de
   * rijen zolang het geheugen van de videokaart open staat, dus zonder extra kopie.
   */
  async readRects(kind: TileKind, rects: TileRect[], lod: number, put: (i: number, src: Uint16Array, stride: number) => void, signal?: AbortSignal) {
    const bpp = BYTES[kind];
    const LIMIT = 48 * 1024 * 1024;
    let next = 0;
    const worker = async () => {
      while (next < rects.length) {
        if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        const part: { i: number; at: number; bpr: number }[] = [];
        let size = 0;
        while (next < rects.length && (size < LIMIT || !part.length)) {
          const r = rects[next];
          const bpr = Math.ceil((r.w * bpp) / 256) * 256;
          part.push({ i: next++, at: size, bpr });
          size += bpr * r.h;
        }
        await this.ensure(part.map((p) => rects[p.i].id));
        const dev = this.gpu.device;
        const buf = dev.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const enc = dev.createCommandEncoder();
        for (const p of part) {
          const r = rects[p.i];
          const e = this.entries.get(r.id);
          const src = e?.tex && this.level(r.id, Math.max(0, lod - e.base));
          if (!e || !src) throw new Error('tegel bestaat niet');
          enc.copyTextureToBuffer({ ...src, origin: [r.x, r.y] }, { buffer: buf, offset: p.at, bytesPerRow: p.bpr }, [r.w, r.h]);
        }
        dev.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const all = buf.getMappedRange();
        for (const p of part) put(p.i, new Uint16Array(all, p.at, (p.bpr * rects[p.i].h) / 2), p.bpr / 2);
        buf.unmap();
        buf.destroy();
      }
    };
    // twee groepen tegelijk: de videokaart kopieert terwijl de vorige groep verwerkt wordt
    await Promise.all([worker(), worker()]);
  }

  /** Haalt tegels die 20 s niet gebruikt zijn en al op schijf staan uit het videogeheugen, tot onder `budget`. */
  evictIdle(budget: number) {
    let bytes = this.residentBytes();
    if (bytes <= budget) return;
    const old = performance.now() - 20000;
    for (const e of [...this.entries.values()].filter((e) => e.tex && e.persisted && e.seen < old).sort((a, b) => a.lastUse - b.lastUse)) {
      if (bytes <= budget) break;
      bytes -= this.bytesOf(e);
      this.gpu.dropTile(e.tex!);
      e.tex = null;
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
  /** Stijgt bij elke wijziging van een bestaande tegel: zolang hij gelijk blijft, klopt alles wat al samengesteld is. */
  epoch = 0;
  touch(id: string) {
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
    this.epoch++;
  }
  version(id: string): number {
    return this.versions.get(id) ?? 0;
  }

  release(ids: string[]) {
    for (const id of ids) {
      this.versions.delete(id);
      const e = this.entries.get(id);
      if (!e) continue;
      if (e.tex) this.gpu.dropTile(e.tex);
      this.entries.delete(id);
    }
  }

  residentBytes(filter?: (id: string) => boolean): number {
    let b = 0;
    for (const [id, e] of this.entries) if (e.tex && (!filter || filter(id))) b += this.bytesOf(e);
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
    let bytes = cands.reduce((s, [, e]) => s + this.bytesOf(e!), 0);
    for (const [id, e] of cands) {
      if (bytes <= budget) break;
      if (!e!.persisted) await this.persist([id]);
      // tijdens het wachten kan de tegel weer in gebruik genomen zijn
      if (!historyOnly.has(id) || !e!.tex) continue;
      bytes -= this.bytesOf(e!);
      this.gpu.dropTile(e!.tex);
      e!.tex = null;
    }
  }

  destroyAll() {
    for (const e of this.entries.values()) if (e.tex) this.gpu.dropTile(e.tex);
    this.entries.clear();
  }
}
