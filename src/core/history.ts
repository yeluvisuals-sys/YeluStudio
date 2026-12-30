// Geschiedenis: een lijst onveranderlijke documenttoestanden.
// Houdt per pixeltegel bij hoeveel toestanden ernaar verwijzen, zodat tegels die
// niemand meer nodig heeft vrijgegeven worden en oude tegels naar schijf kunnen.
import { type DocState, tileIds } from './document';

export interface HistoryEntry {
  label: string;
  state: DocState;
  time: number;
  tiles: Set<string>;
}

export interface HistoryListener {
  /** tegels die door geen enkele toestand meer gebruikt worden */
  release(ids: string[]): void;
}

export class History {
  entries: HistoryEntry[] = [];
  /** momentopnames: vastgehouden toestanden met een eigen naam (Snapshots) */
  snapshots: HistoryEntry[] = [];
  index = -1;
  /** toestand om naar terug te keren (geopend of laatst bewaard); haar tegels blijven bestaan */
  base: HistoryEntry | null = null;
  private refs = new Map<string, number>();

  constructor(private listener: HistoryListener) {}

  get current(): DocState {
    return this.entries[this.index].state;
  }
  get canUndo() {
    return this.index > 0;
  }
  get canRedo() {
    return this.index < this.entries.length - 1;
  }

  private addRefs(e: HistoryEntry) {
    for (const t of e.tiles) this.refs.set(t, (this.refs.get(t) ?? 0) + 1);
  }
  private dropRefs(e: HistoryEntry, released: string[]) {
    for (const t of e.tiles) {
      const n = (this.refs.get(t) ?? 1) - 1;
      if (n <= 0) {
        this.refs.delete(t);
        released.push(t);
      } else this.refs.set(t, n);
    }
  }

  /** Onthoudt de huidige toestand als die om naar terug te keren. */
  hold() {
    const old = this.base, cur = this.entries[this.index], released: string[] = [];
    this.base = { label: cur.label, state: cur.state, time: Date.now(), tiles: cur.tiles };
    this.addRefs(this.base);
    if (old) this.dropRefs(old, released);
    if (released.length) this.listener.release(released);
  }

  /** Houdt de huidige toestand vast als momentopname. */
  snapshot(name: string) {
    const cur = this.entries[this.index];
    const e: HistoryEntry = { label: name, state: cur.state, time: Date.now(), tiles: cur.tiles };
    this.addRefs(e);
    this.snapshots.push(e);
  }
  /** Een bewaarde momentopname terugzetten (project openen). */
  addSnapshot(label: string, state: DocState, time: number) {
    const e: HistoryEntry = { label, state, time, tiles: tileIds(state) };
    this.addRefs(e);
    this.snapshots.push(e);
  }
  deleteSnapshot(i: number) {
    const e = this.snapshots[i];
    if (!e) return;
    this.snapshots.splice(i, 1);
    const released: string[] = [];
    this.dropRefs(e, released);
    if (released.length) this.listener.release(released);
  }

  reset(state: DocState, label: string) {
    const released: string[] = [];
    for (const e of this.entries) this.dropRefs(e, released);
    for (const e of this.snapshots) this.dropRefs(e, released);
    this.base = null;
    this.entries = [];
    this.snapshots = [];
    this.refs.clear();
    this.index = -1;
    this.push(state, label);
    this.hold();
    const live = new Set(this.refs.keys());
    const rel = released.filter((t) => !live.has(t));
    if (rel.length) this.listener.release(rel);
  }

  push(state: DocState, label: string) {
    const released: string[] = [];
    // een nieuwe stap na ongedaan maken: de stappen erna vervallen
    while (this.entries.length > this.index + 1) this.dropRefs(this.entries.pop()!, released);
    const e: HistoryEntry = { label, state, time: Date.now(), tiles: tileIds(state) };
    this.entries.push(e);
    this.addRefs(e);
    this.index = this.entries.length - 1;
    const rel = released.filter((t) => !this.refs.has(t));
    if (rel.length) this.listener.release(rel);
  }

  /** Vervangt de huidige toestand zonder nieuwe stap (bv. tijdens slepen van een schuifregelaar). */
  replaceCurrent(state: DocState, label?: string) {
    const released: string[] = [];
    const old = this.entries[this.index];
    const e: HistoryEntry = { label: label ?? old.label, state, time: Date.now(), tiles: tileIds(state) };
    this.addRefs(e);
    this.dropRefs(old, released);
    this.entries[this.index] = e;
    const rel = released.filter((t) => !this.refs.has(t));
    if (rel.length) this.listener.release(rel);
  }

  /** Haalt de stap vóór de huidige weg, zodat beide samen één stap zijn. */
  squash(label: string) {
    if (this.index < 1) return;
    const released: string[] = [];
    const [old] = this.entries.splice(this.index - 1, 1);
    this.index--;
    this.dropRefs(old, released);
    this.entries[this.index] = { ...this.entries[this.index], label };
    if (released.length) this.listener.release(released);
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    this.index--;
    return true;
  }
  redo(): boolean {
    if (!this.canRedo) return false;
    this.index++;
    return true;
  }
  jumpTo(i: number): boolean {
    if (i < 0 || i >= this.entries.length || i === this.index) return false;
    this.index = i;
    return true;
  }

  isReferenced(id: string) {
    return this.refs.has(id);
  }

  /** Tegels die wel in de geschiedenis staan maar niet in de huidige toestand. */
  historyOnlyTiles(): Set<string> {
    const cur = this.entries[this.index].tiles;
    const out = new Set<string>();
    for (const t of this.refs.keys()) if (!cur.has(t)) out.add(t);
    return out;
  }
}
