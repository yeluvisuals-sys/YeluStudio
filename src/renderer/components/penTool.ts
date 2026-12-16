// Pentool en direct selecteren: paden tekenen en bewerken in het canvas.
// Pentool: klik = hoekpunt, slepen = glad punt, klik op het eerste punt = sluiten,
// klik op een lijn = punt toevoegen, klik op een punt = punt verwijderen, Alt = punt omzetten.
// Ctrl (of het gereedschap Direct selecteren): punten en handgrepen verslepen.
import type { DocSession } from '../doc/session';
import { newId } from '../../core/document';
import {
  corner, deleteAnchor, hitTest, insertAnchor, moveAnchor, moveHandle, segments, smooth, toggleCorner,
  type Anchor, type SubPath, type Vec, type VectorPath,
} from '../../core/path';

type Ref = { sub: number; idx: number };
type PenDrag =
  | { kind: 'newAnchor'; sub: number; idx: number; start: Vec; moved: boolean }
  | { kind: 'close'; sub: number; start: Vec; moved: boolean }
  | { kind: 'move'; start: Vec; orig: VectorPath; refs: Ref[]; moved: boolean }
  | { kind: 'handle'; sub: number; idx: number; which: 'in' | 'out'; linked: boolean; moved: boolean }
  | { kind: 'convert'; sub: number; idx: number; start: Vec; moved: boolean };

const copyPath = (p: VectorPath): VectorPath => ({
  ...p,
  subpaths: p.subpaths.map((s) => ({ closed: s.closed, anchors: s.anchors.map((a) => ({ p: [...a.p] as Vec, i: [...a.i] as Vec, o: [...a.o] as Vec })) })),
});

const reverse = (sp: SubPath): SubPath => ({ closed: sp.closed, anchors: [...sp.anchors].reverse().map((a) => ({ p: a.p, i: a.o, o: a.i })) });

/** Shift: hoek in stappen van 45° vanaf `from`. */
function snap45(from: Vec, to: Vec): Vec {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [from[0] + Math.cos(ang) * len, from[1] + Math.sin(ang) * len];
}

export class PenController {
  /** pad tijdens het slepen (nog niet in de geschiedenis) */
  draft: VectorPath | null = null;
  private draftIsNew = false;
  /** subpad waaraan de pentool punten toevoegt */
  drawing: { sub: number } | null = null;
  selected: Ref[] = [];
  drag: PenDrag | null = null;
  private label = '';

  constructor(private doc: DocSession) {}

  get path(): VectorPath | null {
    return this.draft ?? this.doc.activePath;
  }

  /** Vergeten wat er bezig was (ander gereedschap, ander pad, ongedaan maken). */
  reset() {
    this.draft = null;
    this.drag = null;
    this.drawing = null;
    this.selected = [];
  }

  /** Controleert dat de verwijzingen nog bestaan (bv. na ongedaan maken). */
  validate() {
    const p = this.doc.activePath;
    if (!p) return this.reset();
    if (this.drawing) {
      const sp = p.subpaths[this.drawing.sub];
      if (!sp || sp.closed) this.drawing = null;
    }
    this.selected = this.selected.filter((r) => !!p.subpaths[r.sub]?.anchors[r.idx]);
  }

  private nextName() {
    const names = new Set(this.doc.paths.map((p) => p.name));
    for (let i = 1; ; i++) if (!names.has(`Pad ${i}`)) return `Pad ${i}`;
  }

  private begin(label: string): VectorPath {
    const cur = this.doc.activePath;
    this.label = label;
    this.draftIsNew = !cur;
    this.draft = cur ? copyPath(cur) : { id: newId('p'), name: this.nextName(), subpaths: [] };
    return this.draft;
  }

  private commit() {
    const d = this.draft;
    this.draft = null;
    if (!d) return;
    const paths = this.doc.paths;
    const next = this.draftIsNew ? [...paths, d] : paths.map((p) => (p.id === d.id ? d : p));
    this.doc.setPaths(next, d.id, this.draftIsNew ? `Nieuw pad (${this.label.toLowerCase()})` : this.label);
  }

  /** Grepen die zichtbaar en dus aanklikbaar zijn: van geselecteerde punten en hun buren. */
  handleOwners(): Ref[] {
    const p = this.path;
    if (!p) return [];
    const out: Ref[] = [];
    const add = (r: Ref) => {
      if (p.subpaths[r.sub]?.anchors[r.idx] && !out.some((o) => o.sub === r.sub && o.idx === r.idx)) out.push(r);
    };
    for (const r of this.selected) {
      const n = p.subpaths[r.sub]?.anchors.length ?? 0;
      add(r);
      if (n) {
        add({ sub: r.sub, idx: (r.idx + 1) % n });
        add({ sub: r.sub, idx: (r.idx - 1 + n) % n });
      }
    }
    return out;
  }

  /**
   * Muis omlaag. `r` = vangstraal in documentpixels. Geeft true als de pentool het klikken afhandelde.
   */
  down(dp: Vec, r: number, mods: { ctrl: boolean; alt: boolean; shift: boolean }, direct: boolean): boolean {
    const path = this.doc.activePath;
    if (direct || mods.ctrl) {
      if (!path) return true;
      const hit = hitTest(path, dp, r, this.handleOwners());
      if (!hit) {
        this.selected = [];
        return true;
      }
      const d = this.begin('Pad bewerken');
      if (hit.kind === 'in' || hit.kind === 'out') {
        this.label = 'Handgreep verplaatsen';
        this.drag = { kind: 'handle', sub: hit.sub, idx: hit.idx, which: hit.kind, linked: !mods.alt, moved: false };
        return true;
      }
      let refs: Ref[];
      if (hit.kind === 'anchor') {
        const isSel = this.selected.some((s) => s.sub === hit.sub && s.idx === hit.idx);
        if (mods.shift) this.selected = isSel ? this.selected.filter((s) => !(s.sub === hit.sub && s.idx === hit.idx)) : [...this.selected, { sub: hit.sub, idx: hit.idx }];
        else if (!isSel) this.selected = [{ sub: hit.sub, idx: hit.idx }];
        refs = this.selected;
        this.label = 'Ankerpunt verplaatsen';
      } else {
        const n = d.subpaths[hit.sub].anchors.length;
        refs = [{ sub: hit.sub, idx: hit.idx }, { sub: hit.sub, idx: (hit.idx + 1) % n }];
        this.selected = refs;
        this.label = 'Segment verplaatsen';
      }
      this.drag = { kind: 'move', start: dp, orig: copyPath(d), refs: [...refs], moved: false };
      return true;
    }

    // ---- pentool ----
    if (this.drawing && path) {
      const d = this.begin('Ankerpunt toevoegen');
      const sp = d.subpaths[this.drawing.sub];
      if (sp.anchors.length >= 2 && Math.hypot(dp[0] - sp.anchors[0].p[0], dp[1] - sp.anchors[0].p[1]) <= r) {
        sp.closed = true;
        this.label = 'Pad sluiten';
        this.drag = { kind: 'close', sub: this.drawing.sub, start: sp.anchors[0].p, moved: false };
        this.selected = [{ sub: this.drawing.sub, idx: 0 }];
        this.drawing = null;
        return true;
      }
      const last = sp.anchors[sp.anchors.length - 1].p;
      const q = mods.shift ? snap45(last, dp) : dp;
      sp.anchors.push(corner(q));
      const idx = sp.anchors.length - 1;
      this.selected = [{ sub: this.drawing.sub, idx }];
      this.drag = { kind: 'newAnchor', sub: this.drawing.sub, idx, start: q, moved: false };
      return true;
    }
    const hit = path ? hitTest(path, dp, r) : null;
    if (path && hit?.kind === 'anchor') {
      const sp = path.subpaths[hit.sub];
      if (mods.alt) {
        this.begin('Punt omzetten');
        this.drag = { kind: 'convert', sub: hit.sub, idx: hit.idx, start: sp.anchors[hit.idx].p, moved: false };
        this.selected = [{ sub: hit.sub, idx: hit.idx }];
        return true;
      }
      const isEnd = !sp.closed && (hit.idx === 0 || hit.idx === sp.anchors.length - 1);
      if (isEnd) {
        // verder tekenen vanaf een open uiteinde
        if (hit.idx === 0 && sp.anchors.length > 1) {
          const subs = [...path.subpaths];
          subs[hit.sub] = reverse(sp);
          this.doc.setPaths(this.doc.paths.map((p) => (p.id === path.id ? { ...path, subpaths: subs } : p)), path.id, 'Pad omkeren');
        }
        this.drawing = { sub: hit.sub };
        this.selected = [{ sub: hit.sub, idx: sp.anchors.length - 1 }];
        return true;
      }
      const d = this.begin('Ankerpunt verwijderen');
      const ns = deleteAnchor(sp, hit.idx);
      if (ns) d.subpaths[hit.sub] = ns;
      else d.subpaths.splice(hit.sub, 1);
      this.selected = [];
      this.commit();
      return true;
    }
    if (path && hit?.kind === 'segment' && !mods.alt) {
      const d = this.begin('Ankerpunt toevoegen');
      d.subpaths[hit.sub] = insertAnchor(d.subpaths[hit.sub], hit.idx, hit.t);
      this.selected = [{ sub: hit.sub, idx: hit.idx + 1 }];
      this.commit();
      return true;
    }
    // nieuw subpad (of nieuw pad)
    const d = this.begin('Ankerpunt toevoegen');
    d.subpaths.push({ closed: false, anchors: [corner(dp)] });
    const sub = d.subpaths.length - 1;
    this.drawing = { sub };
    this.selected = [{ sub, idx: 0 }];
    this.drag = { kind: 'newAnchor', sub, idx: 0, start: dp, moved: false };
    return true;
  }

  move(dp: Vec, r: number, mods: { shift: boolean }) {
    const g = this.drag;
    const d = this.draft;
    if (!g || !d) return;
    const far = (a: Vec) => Math.hypot(dp[0] - a[0], dp[1] - a[1]) > r * 0.5;
    if (g.kind === 'newAnchor' || g.kind === 'close' || g.kind === 'convert') {
      if (!g.moved && !far(g.start)) return;
      g.moved = true;
      const sp = d.subpaths[g.sub];
      const idx = g.kind === 'close' ? 0 : g.idx;
      const o = mods.shift ? snap45(g.start, dp) : dp;
      sp.anchors[idx] = smooth(g.start, o);
    } else if (g.kind === 'move') {
      const dx = dp[0] - g.start[0], dy = dp[1] - g.start[1];
      if (!g.moved && !far(g.start)) return;
      g.moved = true;
      for (const ref of g.refs) {
        const a = g.orig.subpaths[ref.sub]?.anchors[ref.idx];
        if (a) d.subpaths[ref.sub].anchors[ref.idx] = moveAnchor(a, dx, dy);
      }
    } else if (g.kind === 'handle') {
      g.moved = true;
      const a = d.subpaths[g.sub].anchors[g.idx];
      d.subpaths[g.sub].anchors[g.idx] = moveHandle(a, g.which, mods.shift ? snap45(a.p, dp) : dp, g.linked);
    }
  }

  up() {
    const g = this.drag;
    this.drag = null;
    if (!g || !this.draft) return;
    if (g.kind === 'convert' && !g.moved) this.draft.subpaths[g.sub] = toggleCorner(this.draft.subpaths[g.sub], g.idx);
    if ((g.kind === 'move' || g.kind === 'handle') && !g.moved) {
      this.draft = null;
      return;
    }
    this.commit();
  }

  /** Toetsen terwijl de pentool actief is; true = afgehandeld. */
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    const path = this.doc.activePath;
    if (e.key === 'Enter' || e.key === 'Escape') {
      if (!this.drawing && !this.selected.length) return false;
      this.drawing = null;
      this.selected = [];
      return true;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && path) {
      if (this.drawing) {
        const d = this.begin('Ankerpunt verwijderen');
        const sp = d.subpaths[this.drawing.sub];
        sp.anchors.pop();
        if (!sp.anchors.length) {
          d.subpaths.splice(this.drawing.sub, 1);
          this.drawing = null;
          this.selected = [];
        } else this.selected = [{ sub: this.drawing.sub, idx: sp.anchors.length - 1 }];
        this.commit();
        return true;
      }
      if (this.selected.length) {
        const d = this.begin('Ankerpunten verwijderen');
        // per subpad van achter naar voor verwijderen
        const bySub = new Map<number, number[]>();
        for (const r of this.selected) bySub.set(r.sub, [...(bySub.get(r.sub) ?? []), r.idx]);
        const subs = [...bySub.keys()].sort((a, b) => b - a);
        for (const s of subs) {
          let sp: SubPath | null = d.subpaths[s];
          for (const i of bySub.get(s)!.sort((a, b) => b - a)) sp = sp && deleteAnchor(sp, i);
          if (sp) d.subpaths[s] = sp;
          else d.subpaths.splice(s, 1);
        }
        this.selected = [];
        this.commit();
        return true;
      }
    }
    return false;
  }

  /** Alleen de lijn van het actieve pad (andere gereedschappen). */
  drawLine(g: CanvasRenderingContext2D, ts: (p: Vec) => Vec) {
    const path = this.doc.activePath;
    if (!path) return;
    g.strokeStyle = 'rgba(74,168,255,0.85)';
    g.lineWidth = 1;
    g.beginPath();
    for (const sp of path.subpaths) {
      if (!sp.anchors.length) continue;
      const s0 = ts(sp.anchors[0].p);
      g.moveTo(s0[0], s0[1]);
      for (const seg of segments(sp)) {
        const [c1, c2, p1] = [ts(seg[1]), ts(seg[2]), ts(seg[3])];
        g.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
      }
      if (sp.closed) g.closePath();
    }
    g.stroke();
  }

  /** Tekent het actieve pad, de punten en handgrepen; `ts` zet documentcoördinaten om naar het scherm. */
  draw(g: CanvasRenderingContext2D, ts: (p: Vec) => Vec, mouse: Vec | null, showRubber: boolean) {
    const path = this.path;
    if (!path) return;
    const line = (col: string, lw: number) => {
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      for (const sp of path.subpaths) {
        if (!sp.anchors.length) continue;
        const s0 = ts(sp.anchors[0].p);
        g.moveTo(s0[0], s0[1]);
        for (const seg of segments(sp)) {
          const [c1, c2, p1] = [ts(seg[1]), ts(seg[2]), ts(seg[3])];
          g.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
        }
        if (sp.closed) g.closePath();
      }
      // elastiek van het laatste punt naar de muis
      if (showRubber && this.drawing && mouse && !this.drag) {
        const sp = path.subpaths[this.drawing.sub];
        const last = sp?.anchors[sp.anchors.length - 1];
        if (last) {
          const a = ts(last.p), o = ts(last.o);
          g.moveTo(a[0], a[1]);
          g.bezierCurveTo(o[0], o[1], mouse[0], mouse[1], mouse[0], mouse[1]);
        }
      }
      g.stroke();
    };
    line('rgba(0,0,0,0.65)', 3);
    line('#4aa8ff', 1.25);
    // handgrepen
    const owners = this.handleOwners();
    if (this.drawing) {
      const sp = path.subpaths[this.drawing.sub];
      if (sp?.anchors.length) owners.push({ sub: this.drawing.sub, idx: sp.anchors.length - 1 });
    }
    g.lineWidth = 1;
    for (const r of owners) {
      const a: Anchor | undefined = path.subpaths[r.sub]?.anchors[r.idx];
      if (!a) continue;
      const p = ts(a.p);
      for (const h of [a.i, a.o]) {
        if (Math.hypot(h[0] - a.p[0], h[1] - a.p[1]) < 1e-6) continue;
        const q = ts(h);
        g.strokeStyle = '#4aa8ff';
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
        g.stroke();
        g.fillStyle = '#4aa8ff';
        g.beginPath();
        g.arc(q[0], q[1], 3, 0, Math.PI * 2);
        g.fill();
      }
    }
    // ankerpunten
    path.subpaths.forEach((sp, s) =>
      sp.anchors.forEach((a, k) => {
        const p = ts(a.p);
        const sel = this.selected.some((r) => r.sub === s && r.idx === k);
        g.fillStyle = sel ? '#4aa8ff' : '#fff';
        g.strokeStyle = '#4aa8ff';
        g.fillRect(p[0] - 3, p[1] - 3, 6, 6);
        g.strokeRect(p[0] - 3.5, p[1] - 3.5, 7, 7);
      }),
    );
  }
}
