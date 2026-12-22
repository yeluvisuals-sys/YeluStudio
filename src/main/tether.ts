// Tethered fotograferen via een bewaakte map: de software van de camera (bv. Sony Imaging Edge
// Desktop "Remote", gratis) zet elke opname via USB in een map; wij zien nieuwe bestanden zodra ze
// volledig geschreven zijn en melden ze aan het venster. Bestanden die al in de map stonden tellen niet.
import fs from 'node:fs';
import path from 'node:path';

export class TetherWatch {
  private timer: NodeJS.Timeout | null = null;
  private known = new Set<string>();
  private pending = new Map<string, { size: number; same: number }>();
  dir: string | null = null;

  constructor(private exts: string[], private onFile: (p: string) => void) {}

  private list(): string[] {
    try {
      return fs.readdirSync(this.dir!, { withFileTypes: true })
        .filter((e) => e.isFile() && !e.name.startsWith('.') && this.exts.includes(path.extname(e.name).slice(1).toLowerCase()))
        .map((e) => path.join(this.dir!, e.name));
    } catch {
      return [];
    }
  }

  start(dir: string, pollMs = 500) {
    this.stop();
    if (!fs.statSync(dir).isDirectory()) throw new Error('geen map');
    this.dir = dir;
    this.known = new Set(this.list());
    this.timer = setInterval(() => this.poll(), pollMs);
  }

  /** Een bestand is klaar als zijn grootte twee keer na elkaar gelijk en niet nul is. */
  poll() {
    if (!this.dir) return;
    for (const p of this.list()) {
      if (this.known.has(p)) continue;
      let size = -1;
      try { size = fs.statSync(p).size; } catch { continue; }
      const st = this.pending.get(p);
      if (st && st.size === size && size > 0) {
        if (++st.same >= 2) {
          this.pending.delete(p);
          this.known.add(p);
          this.onFile(p);
        }
      } else this.pending.set(p, { size, same: 0 });
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.dir = null;
    this.pending.clear();
  }
}
