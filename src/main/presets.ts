// Bibliotheek met voorinstellingen voor het RAW-venster: eigen presets en geïmporteerde
// Lightroom-presets (.xmp, .lrtemplate, .zip). Bewaard als één JSON-bestand in de gebruikersmap.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { RawPreset, PresetImportResult } from '../shared/api';

type Importer = (file: string) => Promise<Omit<RawPreset, 'id' | 'created'>[]>;

export class PresetStore {
  private file: string;
  constructor(dir: string, private importer: Importer) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'presets.json');
  }

  list(): RawPreset[] {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(v) ? v.filter((p) => p && typeof p.id === 'string' && p.settings && typeof p.settings === 'object') : [];
    } catch {
      return [];
    }
  }

  private write(list: RawPreset[]) {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, this.file);
  }

  private add(items: Omit<RawPreset, 'id' | 'created'>[]): RawPreset[] {
    const list = this.list();
    const added: RawPreset[] = [];
    for (const it of items) {
      const name = String(it.name || 'Voorinstelling').slice(0, 120);
      const group = String(it.group || 'Geïmporteerd').slice(0, 120);
      // dezelfde naam in dezelfde groep: vervangen (opnieuw importeren werkt een preset bij)
      const i = list.findIndex((p) => p.name === name && p.group === group);
      const p: RawPreset = { ...it, name, group, id: i >= 0 ? list[i].id : crypto.randomUUID(), created: Date.now() };
      if (i >= 0) list[i] = p;
      else list.push(p);
      added.push(p);
    }
    this.write(list);
    return added;
  }

  async importFiles(files: string[]): Promise<PresetImportResult> {
    const errors: string[] = [];
    const items: Omit<RawPreset, 'id' | 'created'>[] = [];
    for (const f of files) {
      try {
        const r = await this.importer(f);
        if (r.length === 0) errors.push(`${path.basename(f)}: geen ontwikkelinstellingen gevonden`);
        items.push(...r);
      } catch (e: any) {
        errors.push(`${path.basename(f)}: ${e?.message ?? e}`);
      }
    }
    return { added: this.add(items), errors };
  }

  save(name: string, group: string, settings: Record<string, unknown>): RawPreset {
    return this.add([{ name, group, settings, skipped: [], source: 'eigen' }])[0];
  }

  remove(id: string) {
    this.write(this.list().filter((p) => p.id !== id));
  }

  rename(id: string, name: string, group: string) {
    const list = this.list();
    const p = list.find((x) => x.id === id);
    if (p) {
      p.name = name.slice(0, 120) || p.name;
      p.group = group.slice(0, 120) || p.group;
      this.write(list);
    }
  }
}

/** De XMP-sidecar naast een RAW-bestand (zelfde naam, .xmp, hoofdletters maken niet uit). */
export function findSidecar(rawPath: string): string | null {
  const dir = path.dirname(rawPath);
  const stem = path.basename(rawPath, path.extname(rawPath)).toLowerCase();
  try {
    const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === stem + '.xmp');
    return hit ? path.join(dir, hit) : null;
  } catch {
    return null;
  }
}
