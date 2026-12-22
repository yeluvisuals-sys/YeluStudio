// Vervormen in perspectief (Perspective Warp): eerst vlakken op muren en gevels leggen, dan de hoeken
// verslepen. Vlakken die een rand delen, blijven aan elkaar vast.
import type { DocSession } from '../doc/session';
import { beginTransform, previewBitmap, type FloatSource, type Pt, type TransformMap } from '../doc/transformOps';
import { runTask, toast } from '../app/store';
import { applyH, invertH, squareToQuad } from '../../core/homography';
import { inPoly, nearest, planesMap, straighten, type WarpPlane } from '../../core/warps';
import { convex } from '../app/cloneSource';
import { TransformController, activate, activeTransform, transformIdle, type Handle, type Mods, type TransformInfo } from './transformTool';

interface Vertex {
  /** waar het punt in de foto ligt, zoals ze nu op het scherm staat */
  l: Pt;
  /** waar het komt */
  q: Pt;
}

const area = (q: Pt[]) => q.reduce((s, p, k) => s + p[0] * q[(k + 1) % 4][1] - q[(k + 1) % 4][0] * p[1], 0);
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class PlaneController extends TransformController {
  phase: 'layout' | 'warp' = 'layout';
  verts: Vertex[] = [];
  planes: number[][] = [];
  private touched = 0;
  /** bron → scherm vóór het vervormen (een slim object kan al een kader hebben) */
  private base: number[];
  private from: { verts: Vertex[]; planes: number[][] } | null = null;
  private cache: ((p: Pt) => Pt) | null = null;
  private perPx = 1;

  constructor(doc: DocSession, src: FloatSource, bitmap: ImageBitmap, scale: number, quad: Pt[] | null, planes: WarpPlane[] | null) {
    super(doc, src, bitmap, scale, 'Vervormen in perspectief');
    if (quad) this.quad = quad;
    const b = src.bounds;
    const u = [1 / b.w, 0, -b.x / b.w, 0, 1 / b.h, -b.y / b.h, 0, 0, 1];
    const s = squareToQuad(this.quad)!;
    this.base = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => s[r * 3] * u[c] + s[r * 3 + 1] * u[3 + c] + s[r * 3 + 2] * u[6 + c]));
    if (planes) {
      // opnieuw geopend: dezelfde vlakken
      for (const pl of planes)
        this.planes.push(pl.p.map((p, k) => {
          const i = this.verts.findIndex((v) => dist(v.l, p) < 1e-6);
          return i >= 0 ? i : this.verts.push({ l: [...p], q: [...pl.q[k]] }) - 1;
        }));
      this.phase = 'warp';
      this.startMap = JSON.stringify(this.map());
    }
  }

  private pos(v: Vertex): Pt {
    return this.phase === 'layout' ? v.l : v.q;
  }

  private corners(i: number, verts = this.verts): Pt[] {
    return this.planes[i].map((k) => this.pos(verts[k]));
  }

  override map(): TransformMap {
    const inv = invertH(this.base);
    return { planes: this.planes.map((pl) => ({ p: pl.map((k) => applyH(inv, this.verts[k].l)), q: pl.map((k) => this.verts[k].q) })) };
  }

  override identity() {
    if (this.startMap !== null) return JSON.stringify(this.map()) === this.startMap;
    return !this.planes.length || this.verts.every((v) => dist(v.l, v.q) < 1e-6);
  }

  override at(s: number, t: number): Pt {
    const b = this.src.bounds;
    const p: Pt = [b.x + s * b.w, b.y + t * b.h];
    if (this.phase === 'layout') return applyH(this.base, p);
    this.cache ??= planesMap((this.map() as { planes: WarpPlane[] }).planes) ?? ((x) => applyH(this.base, x));
    return this.cache(p);
  }

  protected override changed() {
    this.cache = null;
    super.changed();
  }

  override info(): TransformInfo {
    return { ...super.info(), warp: true, planes: { phase: this.phase, n: this.planes.length } };
  }

  setPhase(p: 'layout' | 'warp') {
    if (p === this.phase || (p === 'warp' && !this.planes.length)) return;
    // terug naar het tekenen: wat al versleept was, blijft bewaard voor de punten die je niet verzet
    this.phase = p;
    this.changed();
    this.doc.emit();
  }

  override confirm() {
    if (this.phase === 'warp' || !this.planes.length) return false;
    this.setPhase('warp');
    return true;
  }

  override erase() {
    if (this.phase !== 'layout' || !this.planes.length) return this.phase === 'layout';
    this.planes.splice(Math.min(this.touched, this.planes.length - 1), 1);
    this.touched = Math.max(0, this.planes.length - 1);
    this.prune();
    this.changed();
    this.doc.emit();
    return true;
  }

  reset() {
    this.verts = this.verts.map((v) => ({ l: v.l, q: [...v.l] }));
    this.changed();
    this.doc.emit();
  }

  straighten(axis: 'v' | 'h', only?: [number, number]) {
    const edges = this.planes.flatMap((pl) => pl.map((k, i) => [k, pl[(i + 1) % 4]] as [number, number]));
    const q = straighten(this.verts.map((v) => v.q), edges, axis, only);
    const next = this.verts.map((v, i) => ({ l: v.l, q: q[i] }));
    if (!this.planes.every((_, i) => convex(this.corners(i, next)))) return void toast('Zo zouden de vlakken omklappen. Versleep eerst een hoek.', 'warning');
    this.verts = next;
    this.changed();
    this.doc.emit();
  }

  /** Punten die bij geen vlak meer horen, weg. */
  private prune() {
    const used = [...new Set(this.planes.flat())];
    this.planes = this.planes.map((pl) => pl.map((k) => used.indexOf(k)));
    this.verts = used.map((k) => this.verts[k]);
  }

  override nudge(dx: number, dy: number) {
    if (this.phase !== 'warp') return;
    this.verts = this.verts.map((v) => ({ l: v.l, q: [v.q[0] + dx, v.q[1] + dy] }));
    this.changed();
  }

  // ---------- muis ----------

  override hit(sp: Pt, ts: (p: Pt) => Pt, ds: (p: Pt) => Pt): Handle | null {
    const a = ds(sp), b = ds([sp[0] + 1, sp[1]]);
    this.perPx = dist(a, b); // documentpixels per schermpixel
    const S = this.verts.map((v) => ts(this.pos(v)));
    const k = S.findIndex((p) => dist(p, sp) <= 9);
    if (k >= 0) return { kind: 'vertex', k };
    for (let i = 0; i < this.planes.length; i++)
      for (let e = 0; e < 4; e++) {
        const p = S[this.planes[i][e]], q = S[this.planes[i][(e + 1) % 4]];
        if (dist(nearest([p, q], sp), sp) <= 6) return { kind: 'side', plane: i, k: e };
      }
    const i = this.planes.findIndex((_, n) => inPoly(this.corners(n).map(ts), sp));
    if (i >= 0) return { kind: 'plane', k: i };
    return this.phase === 'layout' ? { kind: 'draw' } : null;
  }

  override cursor(h: Handle | null) {
    if (!h) return 'default';
    if (h.kind === 'draw') return 'crosshair';
    if (h.kind === 'side') return this.phase === 'layout' && this.sharedSide(h.plane, h.k) < 0 ? 'copy' : 'pointer';
    return 'move';
  }

  private sharedSide(i: number, e: number, planes = this.planes) {
    const a = planes[i][e], b = planes[i][(e + 1) % 4];
    return planes.findIndex((pl, j) => j !== i && pl.includes(a) && pl.includes(b));
  }

  override down(h: Handle, dp: Pt) {
    super.down(h, dp);
    if (h.kind === 'plane') this.touched = h.k;
    if (h.kind === 'side') this.touched = h.plane;
    if (h.kind === 'vertex') {
      const i = this.planes.findIndex((pl) => pl.includes(h.k));
      if (i >= 0 && !this.planes[this.touched]?.includes(h.k)) this.touched = i;
    }
    this.from = { verts: this.verts.map((v) => ({ l: [...v.l], q: [...v.q] })), planes: this.planes.map((p) => [...p]) };
  }

  override move(dp: Pt, m: Mods) {
    const g = this.drag, f = this.from;
    if (!g || !f) return;
    const d: Pt = [dp[0] - g.start[0], dp[1] - g.start[1]];
    const layout = this.phase === 'layout';
    const shift = (ks: number[], by: Pt) =>
      f.verts.map((v, k) => {
        if (!ks.includes(k)) return v;
        const at: Pt = [(layout ? v.l : v.q)[0] + by[0], (layout ? v.l : v.q)[1] + by[1]];
        return layout ? { l: at, q: [...at] as Pt } : { l: v.l, q: at };
      });
    const h = g.h;
    let next: Vertex[] | null = null;
    let planes = f.planes;
    if (h.kind === 'vertex') {
      let by = d;
      if (layout && !m.ctrl) {
        // op een hoek van een ander vlak vastklikken
        const own = new Set(f.planes.filter((pl) => pl.includes(h.k)).flat());
        const p0 = f.verts[h.k].l;
        const near = f.verts.findIndex((v, k) => !own.has(k) && dist(v.l, [p0[0] + d[0], p0[1] + d[1]]) < 10 * this.perPx);
        if (near >= 0) by = [f.verts[near].l[0] - p0[0], f.verts[near].l[1] - p0[1]];
      }
      next = shift([h.k], by);
    } else if (h.kind === 'plane') next = shift(f.planes[h.k], d);
    else if (h.kind === 'side') {
      if (!layout) next = shift([f.planes[h.plane][h.k], f.planes[h.plane][(h.k + 1) % 4]], d);
      else if (this.sharedSide(h.plane, h.k, f.planes) < 0 && Math.hypot(...d) > 6 * this.perPx) {
        // een nieuw vlak uit de rand trekken
        const a = f.planes[h.plane][h.k], b = f.planes[h.plane][(h.k + 1) % 4];
        const n = f.verts.length;
        const mk = (k: number): Vertex => {
          const p: Pt = [f.verts[k].l[0] + d[0], f.verts[k].l[1] + d[1]];
          return { l: p, q: [...p] };
        };
        next = [...f.verts, mk(a), mk(b)];
        planes = [...f.planes, [b, a, n, n + 1]];
      }
    } else if (h.kind === 'draw' && Math.min(Math.abs(d[0]), Math.abs(d[1])) > 6 * this.perPx) {
      const [x0, x1] = [Math.min(g.start[0], dp[0]), Math.max(g.start[0], dp[0])], [y0, y1] = [Math.min(g.start[1], dp[1]), Math.max(g.start[1], dp[1])];
      const n = f.verts.length;
      next = [...f.verts, ...([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map((p) => ({ l: p, q: [...p] as Pt }))];
      planes = [...f.planes, [n, n + 1, n + 2, n + 3]];
    }
    if (!next) return;
    // geen omgeklapte of gespiegelde vlakken
    const fine = (vs: Vertex[]) => planes.every((pl) => convex(pl.map((k) => vs[k].q)) && convex(pl.map((k) => vs[k].l)) && area(pl.map((k) => vs[k].q)) * area(pl.map((k) => vs[k].l)) > 0);
    if (!fine(next)) return;
    if (h.kind === 'side' && planes.length > f.planes.length && area(planes[planes.length - 1].map((k) => next![k].l)) * area(f.planes[h.plane].map((k) => f.verts[k].l)) < 0) return;
    if (planes.length > this.planes.length) this.touched = planes.length - 1;
    this.verts = next;
    this.planes = planes.map((p) => [...p]);
    this.changed();
  }

  /** Shift+klik op een rand: die rand helemaal recht zetten. */
  override click(shiftKey: boolean) {
    const h = this.drag?.h;
    if (!shiftKey || this.phase !== 'warp' || h?.kind !== 'side') return;
    const a = this.planes[h.plane][h.k], b = this.planes[h.plane][(h.k + 1) % 4];
    const p = this.verts[a].q, q = this.verts[b].q;
    this.straighten(Math.abs(p[0] - q[0]) < Math.abs(p[1] - q[1]) ? 'v' : 'h', [a, b]);
  }

  override up() {
    super.up();
    this.from = null;
    if (this.phase !== 'layout') return;
    // hoeken die op elkaar gelegd zijn, worden één punt
    const to = this.verts.map((v, i) => this.verts.findIndex((w, j) => j <= i && dist(v.l, w.l) < 1e-6));
    if (to.some((t, i) => t !== i)) {
      this.planes = this.planes.map((pl) => pl.map((k) => to[k]));
      this.prune();
      this.changed();
    }
  }

  // ---------- tekenen ----------

  override draw(g: CanvasRenderingContext2D, ts: (p: Pt) => Pt) {
    this.drawImage(g, ts, this.phase === 'layout' ? 12 : 40, this.phase === 'layout');
    const N = 6;
    this.planes.forEach((_, i) => {
      const c = this.corners(i);
      const m = squareToQuad(c);
      if (!m) return;
      g.beginPath();
      for (let k = 1; k < N; k++)
        for (const [a, b] of [[[k / N, 0], [k / N, 1]], [[0, k / N], [1, k / N]]] as [Pt, Pt][]) {
          const [p, q] = [ts(applyH(m, a)), ts(applyH(m, b))];
          g.moveTo(p[0], p[1]);
          g.lineTo(q[0], q[1]);
        }
      g.strokeStyle = 'rgba(74,168,255,0.55)';
      g.lineWidth = 1;
      g.stroke();
      const s = c.map(ts);
      for (const [col, w] of [['rgba(0,0,0,0.6)', 3], [i === this.touched && this.phase === 'layout' ? '#fff' : '#4aa8ff', 1.5]] as const) {
        g.beginPath();
        s.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        g.closePath();
        g.strokeStyle = col;
        g.lineWidth = w;
        g.stroke();
      }
    });
    for (const v of this.verts) {
      const p = ts(this.pos(v));
      g.beginPath();
      g.arc(p[0], p[1], 5, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.strokeStyle = '#1a6fd0';
      g.lineWidth = 1.5;
      g.fill();
      g.stroke();
    }
  }
}

export async function startPerspective(d: DocSession): Promise<PlaneController | null> {
  const cur = activeTransform();
  if (cur) {
    if (!(cur instanceof PlaneController)) toast('Pas eerst de lopende transformatie toe (Enter) of annuleer ze (Esc).', 'warning');
    return cur instanceof PlaneController ? cur : null;
  }
  await transformIdle();
  const res = await runTask('Vervormen in perspectief voorbereiden', async (pr, signal) => {
    const src = await beginTransform(d, signal);
    if (src.many) throw new Error('Vervormen in perspectief werkt op één laag tegelijk. Voeg de lagen eerst samen of maak er een slim object van.');
    const prev = src.smart?.transform;
    if (prev && !('quad' in prev) && !('planes' in prev)) throw new Error('Dit slimme object is al verdraaid. Zet het eerst om naar pixels, of herstel de transformatie in Eigenschappen.');
    pr(0.6);
    return { src, prev, ...(await previewBitmap(d, src)) };
  });
  if (!res) return null;
  const { src, prev, bitmap, scale } = res;
  return activate(new PlaneController(d, src, bitmap, scale, prev && 'quad' in prev ? prev.quad.map((p) => [...p] as Pt) : null, prev && 'planes' in prev ? prev.planes : null));
}
