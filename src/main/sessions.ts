// Sessie-opslag op schijf: autosave, geschiedenis die uit het geheugen gaat,
// herstel na een crash en het projectformaat (.yelu).
//
// Elke open foto heeft een sessiemap:
//   meta.json   titel, afmetingen, proces-id, laatst opgeslagen
//   state.json  de laatste toestand van het document (lagen, instellingen)
//   tiles/      pixeltegels, elk met een uniek id, zstd-gecomprimeerd en nooit gewijzigd
//   source/     een ongewijzigde kopie van het originele bestand
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const MAGIC = Buffer.from('YELUPRJ\u0001', 'latin1');
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** zoveel tegels tegelijk lezen of schrijven */
const GROUP = 16;

function checkId(id: string) {
  if (!ID_RE.test(id)) throw new Error('ongeldige id');
}

function zstd(data: Buffer): Promise<Buffer> {
  return new Promise((res, rej) =>
    zlib.zstdCompress(data, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }, (e, out) => (e ? rej(e) : res(out))),
  );
}
function unzstd(data: Buffer): Promise<Buffer> {
  return new Promise((res, rej) => zlib.zstdDecompress(data, (e, out) => (e ? rej(e) : res(out))));
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

export interface SessionMeta {
  title: string;
  width: number;
  height: number;
  pid: number;
  savedAt: number;
  sourcePath?: string;
  sourceName?: string;
}

export class SessionStore {
  constructor(private root: string) {
    fs.mkdirSync(root, { recursive: true });
  }

  dir(id: string) {
    checkId(id);
    return path.join(this.root, id);
  }

  private async readMeta(id: string): Promise<SessionMeta | null> {
    try {
      return JSON.parse(await fsp.readFile(path.join(this.dir(id), 'meta.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  private async writeJsonAtomic(file: string, data: unknown) {
    const tmp = file + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(data));
    await fsp.rename(tmp, file);
  }

  async create(id: string, meta: { title: string; width: number; height: number }) {
    const d = this.dir(id);
    await fsp.mkdir(path.join(d, 'tiles'), { recursive: true });
    await this.writeJsonAtomic(path.join(d, 'meta.json'), { ...meta, pid: process.pid, savedAt: 0 } satisfies SessionMeta);
  }

  async writeTiles(id: string, tiles: { id: string; data: ArrayBuffer }[]) {
    const d = path.join(this.dir(id), 'tiles');
    await Promise.all(
      tiles.map(async (t) => {
        checkId(t.id);
        const file = path.join(d, t.id + '.zst');
        if (fs.existsSync(file)) return; // tegels veranderen nooit
        const packed = await zstd(Buffer.from(t.data));
        await fsp.writeFile(file + '.tmp', packed);
        await fsp.rename(file + '.tmp', file);
      }),
    );
  }

  async hasTiles(id: string, ids: string[]): Promise<boolean[]> {
    const d = path.join(this.dir(id), 'tiles');
    return ids.map((t) => {
      checkId(t);
      return fs.existsSync(path.join(d, t + '.zst'));
    });
  }

  async readTile(id: string, tileId: string): Promise<ArrayBuffer> {
    checkId(tileId);
    const buf = await unzstd(await fsp.readFile(path.join(this.dir(id), 'tiles', tileId + '.zst')));
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  }

  async writeState(id: string, state: unknown, meta: { title: string; width: number; height: number }) {
    const d = this.dir(id);
    await this.writeJsonAtomic(path.join(d, 'state.json'), state);
    const old = (await this.readMeta(id)) ?? ({} as SessionMeta);
    await this.writeJsonAtomic(path.join(d, 'meta.json'), { ...old, ...meta, pid: process.pid, savedAt: Date.now() });
  }

  /** Kopie van een sessie; tegels veranderen nooit, dus een koppeling op schijf volstaat. */
  async copy(from: string, to: string, meta: { title: string; width: number; height: number }, tiles: string[]) {
    await this.create(to, meta);
    const a = this.dir(from), b = this.dir(to);
    for (let i = 0; i < tiles.length; i += GROUP) await Promise.all(tiles.slice(i, i + GROUP).map(async (t) => {
      checkId(t);
      const src = path.join(a, 'tiles', t + '.zst'), dst = path.join(b, 'tiles', t + '.zst');
      await fsp.link(src, dst).catch(() => fsp.copyFile(src, dst));
    }));
    const old = await this.readMeta(from);
    if (!old?.sourceName) return;
    await fsp.mkdir(path.join(b, 'source'), { recursive: true });
    await fsp.copyFile(path.join(a, 'source', old.sourceName), path.join(b, 'source', old.sourceName));
    await this.writeJsonAtomic(path.join(b, 'meta.json'), { ...(await this.readMeta(to))!, sourcePath: old.sourcePath, sourceName: old.sourceName });
  }

  async attachSource(id: string, sourcePath: string) {
    const d = path.join(this.dir(id), 'source');
    await fsp.mkdir(d, { recursive: true });
    const name = path.basename(sourcePath);
    await fsp.copyFile(sourcePath, path.join(d, name));
    const meta = (await this.readMeta(id))!;
    await this.writeJsonAtomic(path.join(this.dir(id), 'meta.json'), { ...meta, sourcePath, sourceName: name });
  }

  async sourcePath(id: string): Promise<string | null> {
    const meta = await this.readMeta(id);
    if (!meta?.sourceName) return null;
    const p = path.join(this.dir(id), 'source', meta.sourceName);
    return fs.existsSync(p) ? p : null;
  }

  async isSource(id: string, p: string): Promise<boolean> {
    const meta = await this.readMeta(id);
    if (!meta?.sourcePath) return false;
    return path.resolve(meta.sourcePath).toLowerCase() === path.resolve(p).toLowerCase();
  }

  async close(id: string) {
    await fsp.rm(this.dir(id), { recursive: true, force: true });
  }

  /** Sessies van een vorige, niet netjes afgesloten keer, met een bewaarde toestand. */
  async listRecoverable() {
    const out: { sessionId: string; title: string; savedAt: number; width: number; height: number }[] = [];
    for (const name of await fsp.readdir(this.root)) {
      if (!ID_RE.test(name)) continue;
      const meta = await this.readMeta(name);
      if (!meta) continue;
      if (meta.pid === process.pid || pidAlive(meta.pid)) continue;
      if (!fs.existsSync(path.join(this.dir(name), 'state.json'))) {
        await this.close(name); // nooit iets bewaard: niets te herstellen
        continue;
      }
      out.push({ sessionId: name, title: meta.title, savedAt: meta.savedAt, width: meta.width, height: meta.height });
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }

  async recover(id: string) {
    const state = JSON.parse(await fsp.readFile(path.join(this.dir(id), 'state.json'), 'utf8'));
    const meta = (await this.readMeta(id))!;
    await this.writeJsonAtomic(path.join(this.dir(id), 'meta.json'), { ...meta, pid: process.pid });
    return { state };
  }

  // ---------- projectbestand (.yelu) ----------
  // Indeling: MAGIC (8 bytes) | u64 LE positie van de inhoudsopgave | blokken | inhoudsopgave (JSON)

  async saveProject(id: string, file: string, state: unknown, tileIds: string[], preview: ArrayBuffer | null) {
    const d = this.dir(id);
    const meta = await this.readMeta(id);
    const tmp = file + '.yelu-tmp';
    const fh = await fsp.open(tmp, 'w');
    try {
      let pos = 16;
      const header = Buffer.alloc(16);
      MAGIC.copy(header, 0);
      await fh.write(header, 0, 16, 0);
      const append = async (b: Buffer) => {
        const at = pos;
        await fh.write(b, 0, b.length, pos);
        pos += b.length;
        return [at, b.length] as [number, number];
      };
      const tiles: Record<string, [number, number]> = {};
      // tegels in groepen tegelijk lezen en als één blok wegschrijven
      const ids = [...new Set(tileIds)];
      ids.forEach(checkId);
      const load = (i: number) => Promise.all(ids.slice(i, i + GROUP).map((t) => fsp.readFile(path.join(d, 'tiles', t + '.zst'))));
      let ahead = load(0);
      ahead.catch(() => undefined);
      for (let i = 0; i < ids.length; i += GROUP) {
        const bufs = await ahead;
        ahead = load(i + GROUP);
        ahead.catch(() => undefined);
        let at = pos;
        bufs.forEach((b, k) => {
          tiles[ids[i + k]] = [at, b.length];
          at += b.length;
        });
        await append(Buffer.concat(bufs));
      }
      let source: { name: string; at: [number, number] } | null = null;
      if (meta?.sourceName) {
        const sp = path.join(d, 'source', meta.sourceName);
        if (fs.existsSync(sp)) source = { name: meta.sourceName, at: await append(await fsp.readFile(sp)) };
      }
      const prev = preview ? await append(Buffer.from(preview)) : null;
      const manifest = Buffer.from(
        JSON.stringify({ version: 1, app: 'YeluStudio', savedAt: Date.now(), state, tiles, source, preview: prev }),
        'utf8',
      );
      const mAt = pos;
      await append(manifest);
      header.writeBigUInt64LE(BigInt(mAt), 8);
      await fh.write(header, 0, 16, 0);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fsp.rename(tmp, file);
  }

  async openProject(file: string, newId: string) {
    const fh = await fsp.open(file, 'r');
    try {
      const header = Buffer.alloc(16);
      await fh.read(header, 0, 16, 0);
      if (!header.subarray(0, 8).equals(MAGIC)) throw new Error('Dit is geen YeluStudio-projectbestand.');
      const mAt = Number(header.readBigUInt64LE(8));
      const size = (await fh.stat()).size;
      const mbuf = Buffer.alloc(size - mAt);
      await fh.read(mbuf, 0, mbuf.length, mAt);
      const manifest = JSON.parse(mbuf.toString('utf8'));
      if (manifest.version !== 1) throw new Error('Dit project is gemaakt met een nieuwere versie van YeluStudio.');
      const read = async ([at, len]: [number, number]) => {
        const b = Buffer.alloc(len);
        await fh.read(b, 0, len, at);
        return b;
      };
      const st = manifest.state as { title?: string; width: number; height: number };
      await this.create(newId, { title: path.basename(file), width: st.width, height: st.height });
      const d = this.dir(newId);
      const list = Object.entries(manifest.tiles as Record<string, [number, number]>);
      list.forEach(([tid]) => checkId(tid));
      for (let i = 0; i < list.length; i += GROUP) await Promise.all(list.slice(i, i + GROUP).map(async ([tid, at]) => fsp.writeFile(path.join(d, 'tiles', tid + '.zst'), await read(at))));
      if (manifest.source) {
        const name = path.basename(manifest.source.name);
        await fsp.mkdir(path.join(d, 'source'), { recursive: true });
        await fsp.writeFile(path.join(d, 'source', name), await read(manifest.source.at));
        const meta = (await this.readMeta(newId))!;
        await this.writeJsonAtomic(path.join(d, 'meta.json'), { ...meta, sourceName: name });
      }
      await this.writeState(newId, manifest.state, { title: path.basename(file), width: st.width, height: st.height });
      return { sessionId: newId, state: manifest.state };
    } finally {
      await fh.close();
    }
  }
}
