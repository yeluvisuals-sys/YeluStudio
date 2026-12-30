// Bibliotheek: mappen met foto's, beoordelingen, vlaggen, kleurlabels, trefwoorden en verzamelingen.
// Alles staat in userData/library.json; miniaturen in userData/thumbs. Originelen worden nooit aangeraakt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Engine } from './engine';
import { modelInfo } from './models';
import type { CullInfo, LibraryData, LibraryItem, LibraryThumb } from '../shared/api';

const EMPTY: LibraryData = { folders: [], items: {}, collections: [] };

export class Library {
  private file: string;
  private thumbs: string;
  constructor(root: string, private engine: Engine, private exts: string[]) {
    this.file = path.join(root, 'library.json');
    this.thumbs = path.join(root, 'thumbs');
    fs.mkdirSync(this.thumbs, { recursive: true });
  }
  load(): LibraryData {
    try {
      return { ...EMPTY, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      return structuredClone(EMPTY);
    }
  }
  save(d: LibraryData) {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d));
    fs.renameSync(tmp, this.file);
  }
  /** Alle beeldbestanden in een map (met submappen), met grootte en wijzigingsdatum. */
  scan(folder: string): { path: string; size: number; mtime: number }[] {
    const ok = new Set(this.exts);
    const out: { path: string; size: number; mtime: number }[] = [];
    const walk = (dir: string, depth: number) => {
      let list: fs.Dirent[] = [];
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory() && depth < 6) walk(p, depth + 1);
        else if (e.isFile() && ok.has(path.extname(e.name).slice(1).toLowerCase())) {
          try { const st = fs.statSync(p); out.push({ path: p, size: st.size, mtime: st.mtimeMs }); } catch {}
        }
      }
    };
    walk(folder, 0);
    return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }
  /** Miniatuur (uit de cache of nieuw gemaakt) en opnamegegevens. */
  async thumb(p: string, size = 320): Promise<LibraryThumb> {
    const st = fs.statSync(p);
    const key = crypto.createHash('sha1').update(`${p}|${st.mtimeMs}|${st.size}|${size}`).digest('hex');
    const jpg = path.join(this.thumbs, key + '.jpg'), meta = path.join(this.thumbs, key + '.json');
    if (fs.existsSync(jpg) && fs.existsSync(meta)) return { jpeg: new Uint8Array(fs.readFileSync(jpg)), info: JSON.parse(fs.readFileSync(meta, 'utf8')) };
    const { head, payload } = await this.engine.request({ op: 'thumb', path: p, size });
    const { ok: _ok, ...info } = head;
    fs.writeFileSync(jpg, payload);
    fs.writeFileSync(meta, JSON.stringify(info));
    return { jpeg: new Uint8Array(payload), info };
  }
  /** Meting voor de selectiehulp (scherpte, belichting, vingerafdruk), bewaard naast de miniaturen. */
  async cull(p: string): Promise<CullInfo> {
    const st = fs.statSync(p);
    const key = crypto.createHash('sha1').update(`cull2|${p}|${st.mtimeMs}|${st.size}`).digest('hex');
    const f = path.join(this.thumbs, key + '.cull.json');
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    const { head } = await this.engine.request({ op: 'cull', path: p, faces: modelInfo('face-landmarker').dir });
    const { ok: _ok, ...info } = head;
    fs.writeFileSync(f, JSON.stringify(info));
    return info as CullInfo;
  }
}

export function itemDefaults(): LibraryItem {
  return { rating: 0, flag: null, label: null, keywords: [] };
}
