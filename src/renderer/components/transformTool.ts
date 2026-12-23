// Vrije transformatie (Ctrl+T) en verdraaien in het canvas: kader met grepen, voorbeeld op het
// scherm, Enter = toepassen, Esc = annuleren. Het echte herberekenen gebeurt in de beeldmotor.
import type { DocSession } from '../doc/session';
import { applyTransform, beginSelectionTransform, beginTransform, previewBitmap, type FloatSource, type Pt, type TransformMap } from '../doc/transformOps';
import { runTask, setUi, toast, ui } from '../app/store';
import { squareToQuad } from '../../core/homography';
import { inPoly, presetMesh, type WarpPreset } from '../../core/warps';
import { applyH, corners, quadToQuad } from '../../core/homography';
import { snapBox, snapPoint, type SnapTargets } from '../../core/snap';

export { squareToQuad };

export type Handle =
  | { kind: 'vertex'; k: number }
  | { kind: 'side'; plane: number; k: number }
  | { kind: 'plane'; k: number }
  | { kind: 'draw' }
  | { kind: 'corner'; k: number }
  | { kind: 'edge'; k: number }
  | { kind: 'move' }
  | { kind: 'rotate' }
  | { kind: 'pivot' }
  | { kind: 'mesh'; k: number }
  | { kind: 'meshPull'; s: number; t: number };

export interface Mods {
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  /** magnetisch uitlijnen: de lijnen en de tolerantie in documentpixels */
  snap?: { to: SnapTargets; tol: number } | null;
}

export interface TransformInfo {
  warp: boolean;
  x: number;
  y: number;
  w: number; // %
  h: number; // %
  angle: number; // graden
  interp: string;
  /** draaipunt zichtbaar, en waar in het kader (0…1) */
  pivot: Pt | null;
  /** gekozen vaste vervorming; null = zelf verdraaid */
  preset: WarpPreset | null;
  /** vervormen in perspectief: vlakken tekenen of vervormen */
  planes?: { phase: 'layout' | 'warp'; n: number };
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, s: number): Pt => [a[0] * s, a[1] * s];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const bern = (t: number) => {
  const u = 1 - t;
  return [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
};

export class TransformController {
  quad: Pt[];
  mesh: Pt[] | null = null;
  interp = 'bicubic';
  preset: WarpPreset | null = null;
  protected drag: { h: Handle; start: Pt; quad: Pt[]; mesh: Pt[] | null } | null = null;
  private hm: number[] | null = null;

  constructor(readonly doc: DocSession, readonly src: FloatSource, readonly bitmap: ImageBitmap, readonly scale: number, readonly label: string) {
    const b = src.bounds;
    this.quad = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  }

  get warp() {
    return !!this.mesh;
  }

  /** Waar het bronpunt (s, t) in 0..1 terechtkomt. */
  at(s: number, t: number): Pt {
    if (this.mesh) {
      const bs = bern(s), bt = bern(t);
      let x = 0, y = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const w = bs[i] * bt[j];
        x += this.mesh[j * 4 + i][0] * w;
        y += this.mesh[j * 4 + i][1] * w;
      }
      return [x, y];
    }
    const m = this.hm ?? (this.hm = squareToQuad(this.quad));
    if (!m) {
      const [a, b, c, d] = this.quad;
      const top = add(a, mul(sub(b, a), s)), bot = add(d, mul(sub(c, d), s));
      return add(top, mul(sub(bot, top), t));
    }
    const w = m[6] * s + m[7] * t + m[8];
    return [(m[0] * s + m[1] * t + m[2]) / w, (m[3] * s + m[4] * t + m[5]) / w];
  }

  protected changed() {
    this.hm = null;
    setUi({ xform: this.info() });
  }

  /** Eigen draaipunt in het kader (0…1 langs breedte en hoogte); null = het midden. */
  ref: Pt | null = null;

  setPivot(ref: Pt | null) {
    this.ref = ref;
    this.changed();
  }

  /** Het punt waar draaien, spiegelen en schalen omheen gebeurt. */
  private pivotOf(q: Pt[], mesh: Pt[] | null): Pt {
    if (mesh || !this.ref) return centerOf(q, mesh);
    const [s, t] = this.ref;
    return add(add(q[0], mul(sub(q[1], q[0]), s)), mul(sub(q[3], q[0]), t));
  }

  pivot(): Pt {
    return this.pivotOf(this.quad, this.mesh);
  }

  center(): Pt {
    if (this.mesh) return this.at(0.5, 0.5);
    const q = this.quad;
    return [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
  }

  info(): TransformInfo {
    const q = this.quad, b = this.src.bounds;
    const u = sub(q[1], q[0]), v = sub(q[3], q[0]);
    const c = this.pivot();
    return { pivot: this.ref, warp: this.warp, x: Math.round(c[0]), y: Math.round(c[1]), w: (len(u) / b.w) * 100 * Math.sign(u[0] * v[1] - u[1] * v[0] || 1), h: (len(v) / b.h) * 100, angle: (Math.atan2(u[1], u[0]) * 180) / Math.PI, interp: this.interp, preset: this.preset };
  }

  map(): TransformMap {
    return this.mesh ? { mesh: this.mesh } : { quad: this.quad };
  }

  /** de kaart waarmee begonnen werd (bij een slim object de vorige transformatie) */
  startMap: string | null = null;

  identity(): boolean {
    if (this.startMap !== null) return JSON.stringify(this.map()) === this.startMap;
    const b = this.src.bounds;
    if (this.mesh) {
      return this.mesh.every((p, k) => Math.abs(p[0] - (b.x + ((k % 4) / 3) * b.w)) < 1e-6 && Math.abs(p[1] - (b.y + (Math.floor(k / 4) / 3) * b.h)) < 1e-6);
    }
    const r: Pt[] = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    return this.quad.every((p, k) => Math.abs(p[0] - r[k][0]) < 1e-6 && Math.abs(p[1] - r[k][1]) < 1e-6);
  }

  /** Van vrije transformatie naar verdraaien (het raster volgt het huidige kader). */
  toggleWarp() {
    if (this.src.many) return void toast('Verdraaien werkt op één laag tegelijk. Voeg de lagen eerst samen of maak er een slim object van.', 'warning');
    if (this.mesh) {
      this.mesh = null;
    } else {
      const m: Pt[] = [];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) m.push(this.at(i / 3, j / 3));
      this.mesh = m;
    }
    this.preset = null;
    this.changed();
  }

  /** Vaste vervorming (Warp preset) op het huidige kader; null = terug naar het vlakke raster. */
  setPreset(p: WarpPreset | null) {
    if (!this.mesh) return;
    const [a, b, , d] = this.quad;
    const hm = squareToQuad(this.quad);
    const pts = p ? presetMesh(p, len(sub(b, a)), len(sub(d, a))) : Array.from({ length: 16 }, (_, k): Pt => [(k % 4) / 3, Math.floor(k / 4) / 3]);
    this.mesh = pts.map((q) => (hm ? applyH(hm, q) : add(add(a, mul(sub(b, a), q[0])), mul(sub(d, a), q[1]))));
    this.preset = p;
    this.changed();
  }

  /** Enter: true als het gereedschap zelf nog een stap te doen heeft. */
  confirm(): boolean {
    return false;
  }

  /** Wissen: true als er iets te wissen was. */
  erase(): boolean {
    return false;
  }

  /** Een affiene bewerking rond het midden op alle punten. */
  private affine(f: (p: Pt) => Pt) {
    this.quad = this.quad.map(f);
    if (this.mesh) this.mesh = this.mesh.map(f);
    this.changed();
  }

  flip(axis: 'h' | 'v') {
    const c = this.pivot();
    const q = this.quad;
    const u = sub(q[1], q[0]), v = sub(q[3], q[0]);
    const dir = axis === 'h' ? u : v;
    const n = len(dir) || 1;
    const d: Pt = [dir[0] / n, dir[1] / n];
    this.affine((p) => {
      const r = sub(p, c);
      const k = 2 * (r[0] * d[0] + r[1] * d[1]);
      return [p[0] - k * d[0], p[1] - k * d[1]];
    });
  }

  rotate(deg: number) {
    const c = this.pivot();
    const a = (deg * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
    this.affine((p) => {
      const r = sub(p, c);
      return [c[0] + r[0] * cs - r[1] * sn, c[1] + r[0] * sn + r[1] * cs];
    });
  }

  /** Getallen uit de optiebalk: breedte/hoogte in %, hoek in graden, midden in px. */
  setNumbers(n: Partial<Pick<TransformInfo, 'x' | 'y' | 'w' | 'h' | 'angle'>>) {
    const cur = this.info();
    if (n.angle !== undefined) this.rotate(n.angle - cur.angle);
    if (n.w !== undefined || n.h !== undefined) {
      const c = this.pivot();
      const q = this.quad;
      const u = sub(q[1], q[0]), v = sub(q[3], q[0]);
      const sx = n.w !== undefined && cur.w ? n.w / cur.w : 1;
      const sy = n.h !== undefined && cur.h ? n.h / cur.h : 1;
      this.scaleAbout(c, u, v, sx, sy);
    }
    if (n.x !== undefined || n.y !== undefined) {
      const c = this.pivot();
      const d: Pt = [(n.x ?? c[0]) - c[0], (n.y ?? c[1]) - c[1]];
      this.affine((p) => add(p, d));
    }
  }

  private scaleAbout(fixed: Pt, u: Pt, v: Pt, sx: number, sy: number, from?: { quad: Pt[]; mesh: Pt[] | null }) {
    const det = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(det) < 1e-9) return;
    const f = (p: Pt): Pt => {
      const r = sub(p, fixed);
      const a = (r[0] * v[1] - r[1] * v[0]) / det, b = (u[0] * r[1] - u[1] * r[0]) / det;
      return [fixed[0] + a * sx * u[0] + b * sy * v[0], fixed[1] + a * sx * u[1] + b * sy * v[1]];
    };
    this.quad = (from?.quad ?? this.quad).map(f);
    const m = from ? from.mesh : this.mesh;
    if (m) this.mesh = m.map(f);
    this.changed();
  }

  // ---------- muis ----------

  hit(sp: Pt, ts: (p: Pt) => Pt, ds: (p: Pt) => Pt): Handle | null {
    const near = (p: Pt, r = 7) => len(sub(ts(p), sp)) <= r;
    if (this.mesh) {
      for (let k = 0; k < 16; k++) if (near(this.mesh[k])) return { kind: 'mesh', k };
      // binnen het raster: de plek die je vastpakt volgt de muis
      const dp = ds(sp);
      let best = Infinity, bs = 0, bt = 0;
      for (let j = 0; j <= 24; j++) for (let i = 0; i <= 24; i++) {
        const q = this.at(i / 24, j / 24);
        const d = len(sub(q, dp));
        if (d < best) {
          best = d;
          bs = i / 24;
          bt = j / 24;
        }
      }
      if (len(sub(ts(this.at(bs, bt)), sp)) < 20) return { kind: 'meshPull', s: bs, t: bt };
      return null;
    }
    const q = this.quad;
    if (this.ref && near(this.pivot())) return { kind: 'pivot' };
    for (let k = 0; k < 4; k++) if (near(q[k])) return { kind: 'corner', k };
    for (let k = 0; k < 4; k++) if (near(mul(add(q[k], q[(k + 1) % 4]), 0.5))) return { kind: 'edge', k };
    if (inPoly(q.map(ts), sp)) return { kind: 'move' };
    return { kind: 'rotate' };
  }

  cursor(h: Handle | null): string {
    if (!h) return 'default';
    if (h.kind === 'move' || h.kind === 'meshPull') return 'move';
    if (h.kind === 'rotate') return 'alias';
    return 'crosshair';
  }

  down(h: Handle, dp: Pt) {
    this.drag = { h, start: dp, quad: this.quad.map((p) => [...p] as Pt), mesh: this.mesh?.map((p) => [...p] as Pt) ?? null };
  }

  /** de lijnen waarop het kader nu vastklikt, om te tonen */
  snapped: { x: number | null; y: number | null } = { x: null, y: null };

  /** Schuift alles op over hele pixels (pijltjestoetsen). */
  nudge(dx: number, dy: number) {
    this.affine((p) => [p[0] + dx, p[1] + dy]);
  }

  get dragging() {
    return !!this.drag;
  }

  move(dp: Pt, m: Mods) {
    const g = this.drag;
    if (!g) return;
    this.snapped = { x: null, y: null };
    let d = sub(dp, g.start);
    const q0 = g.quad;
    const h = g.h;
    if (h.kind === 'move') {
      let dd = d;
      if (m.shift) dd = Math.abs(d[0]) > Math.abs(d[1]) ? [d[0], 0] : [0, d[1]];
      // hele pixels: zo blijft het beeld exact hetzelfde
      dd = [Math.round(dd[0]), Math.round(dd[1])];
      if (m.snap && !m.ctrl) {
        const s = snapBox((g.mesh ?? q0).map((p) => add(p, dd)), m.snap.to, m.snap.tol);
        const lock = m.shift ? (dd[0] === 0 ? 'x' : 'y') : '';
        if (lock !== 'x') dd[0] += s.dx;
        if (lock !== 'y') dd[1] += s.dy;
        this.snapped = { x: lock === 'x' ? null : s.x, y: lock === 'y' ? null : s.y };
      }
      this.quad = q0.map((p) => add(p, dd));
      if (g.mesh) this.mesh = g.mesh.map((p) => add(p, dd));
      return this.changed();
    }
    if (h.kind === 'pivot') {
      const u = sub(q0[1], q0[0]), v = sub(q0[3], q0[0]), det = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(det) < 1e-9) return;
      const r = sub(dp, q0[0]);
      let s = (r[0] * v[1] - r[1] * v[0]) / det, t = (u[0] * r[1] - u[1] * r[0]) / det;
      // klikt vast op hoeken, randen en het midden
      const near = (x: number, l: number) => [0, 0.5, 1].find((k) => Math.abs(x - k) * l < (m.snap?.tol ?? 0)) ?? x;
      if (!m.ctrl) [s, t] = [near(s, len(u)), near(t, len(v))];
      this.ref = [s, t];
      return this.changed();
    }
    if (h.kind === 'rotate') {
      const c = this.pivotOf(q0, g.mesh);
      let a = Math.atan2(dp[1] - c[1], dp[0] - c[0]) - Math.atan2(g.start[1] - c[1], g.start[0] - c[0]);
      if (m.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      const cs = Math.cos(a), sn = Math.sin(a);
      const f = (p: Pt): Pt => {
        const r = sub(p, c);
        return [c[0] + r[0] * cs - r[1] * sn, c[1] + r[0] * sn + r[1] * cs];
      };
      this.quad = q0.map(f);
      if (g.mesh) this.mesh = g.mesh.map(f);
      return this.changed();
    }
    if (h.kind === 'mesh') {
      const mesh = g.mesh!.map((p) => [...p] as Pt);
      mesh[h.k] = add(g.mesh![h.k], d);
      // een hoekpunt neemt zijn twee handgrepen mee
      const corners: Record<number, number[]> = { 0: [1, 4], 3: [2, 7], 12: [8, 13], 15: [11, 14] };
      for (const k of corners[h.k] ?? []) mesh[k] = add(g.mesh![k], d);
      this.mesh = mesh;
      this.preset = null;
      return this.changed();
    }
    if (h.kind === 'meshPull') {
      const bs = bern(h.s), bt = bern(h.t);
      let norm = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) norm += (bs[i] * bt[j]) ** 2;
      this.mesh = g.mesh!.map((p, k) => {
        const w = (bs[k % 4] * bt[Math.floor(k / 4)]) / norm;
        return add(p, mul(d, w));
      });
      this.preset = null;
      return this.changed();
    }
    if (h.kind !== 'corner' && h.kind !== 'edge') return;
    const u = sub(q0[1], q0[0]), v = sub(q0[3], q0[0]);
    const straight = Math.abs(u[1]) < 1e-6 && Math.abs(v[0]) < 1e-6;
    if (m.snap && !m.ctrl && straight) {
      // de hoek of rand die je vasthoudt klikt vast
      const p0 = h.kind === 'corner' ? q0[h.k] : mul(add(q0[h.k], q0[(h.k + 1) % 4]), 0.5);
      const s = snapPoint(add(p0, d), m.snap.to, m.snap.tol);
      const vert = h.kind === 'edge' && (h.k === 0 || h.k === 2), hor = h.kind === 'edge' && !vert;
      if (h.kind === 'corner' && !m.shift) {
        // in verhouding: één richting klikt vast, de andere volgt
        const fx = m.alt ? centerOf(q0, null) : q0[(h.k + 2) % 4];
        const r = sub(p0, fx);
        const useX = s.x !== null && (s.y === null || Math.abs(s.dx) <= Math.abs(s.dy));
        const f = useX ? (s.x! - fx[0]) / r[0] : s.y !== null ? (s.y - fx[1]) / r[1] : null;
        if (f !== null && Number.isFinite(f)) {
          d = mul(r, f - 1);
          this.snapped = { x: useX ? s.x : null, y: useX ? null : s.y };
        }
      } else {
        d = [d[0] + (vert ? 0 : s.dx), d[1] + (hor ? 0 : s.dy)];
        this.snapped = { x: vert ? null : s.x, y: hor ? null : s.y };
      }
    }
    if (h.kind === 'corner') {
      const k = h.k;
      if (m.ctrl && m.alt && m.shift) {
        // perspectief: de buur op dezelfde rand beweegt gespiegeld
        const n = k === 0 ? 1 : k === 1 ? 0 : k === 2 ? 3 : 2;
        const e = sub(q0[n], q0[k]);
        const el = len(e) || 1;
        const along = (d[0] * e[0] + d[1] * e[1]) / el;
        const dir: Pt = [e[0] / el, e[1] / el];
        const quad = q0.map((p) => [...p] as Pt);
        quad[k] = add(q0[k], mul(dir, along));
        quad[n] = sub(q0[n], mul(dir, along));
        this.quad = quad;
        return this.changed();
      }
      if (m.ctrl) {
        // vervormen: één hoek vrij
        const quad = q0.map((p) => [...p] as Pt);
        quad[k] = add(q0[k], d);
        this.quad = quad;
        return this.changed();
      }
      const fixed = m.alt ? this.pivotOf(q0, null) : q0[(k + 2) % 4];
      const det = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(det) < 1e-9) return;
      const loc = (p: Pt): Pt => {
        const r = sub(p, fixed);
        return [(r[0] * v[1] - r[1] * v[0]) / det, (u[0] * r[1] - u[1] * r[0]) / det];
      };
      const a0 = loc(q0[k]), a1 = loc(add(q0[k], d));
      let sx = a0[0] ? a1[0] / a0[0] : 1, sy = a0[1] ? a1[1] / a0[1] : 1;
      // standaard in verhouding; Shift = vrij
      if (!m.shift) {
        const s = (a1[0] * a0[0] + a1[1] * a0[1]) / (a0[0] * a0[0] + a0[1] * a0[1] || 1);
        sx = sy = s;
      }
      return this.scaleAbout(fixed, u, v, sx, sy, g);
    }
    if (h.kind === 'edge') {
      const k = h.k;
      const a = q0[k], b = q0[(k + 1) % 4];
      if (m.ctrl) {
        // scheeftrekken: de rand schuift langs zichzelf
        const e = sub(b, a);
        const el = len(e) || 1;
        const along = mul([e[0] / el, e[1] / el], (d[0] * e[0] + d[1] * e[1]) / el);
        const quad = q0.map((p) => [...p] as Pt);
        quad[k] = add(a, along);
        quad[(k + 1) % 4] = add(b, along);
        this.quad = quad;
        return this.changed();
      }
      const horizontal = k === 1 || k === 3; // rechter/linker rand: breedte
      const opp = mul(add(q0[(k + 2) % 4], q0[(k + 3) % 4]), 0.5);
      const fixed = m.alt ? this.pivotOf(q0, null) : opp;
      const mid = mul(add(a, b), 0.5);
      const axis = horizontal ? u : v;
      const al = len(axis) || 1;
      const dir: Pt = [axis[0] / al, axis[1] / al];
      const before = (mid[0] - fixed[0]) * dir[0] + (mid[1] - fixed[1]) * dir[1];
      const after = before + d[0] * dir[0] + d[1] * dir[1];
      const s = before ? after / before : 1;
      return this.scaleAbout(fixed, u, v, horizontal ? s : 1, horizontal ? 1 : s, g);
    }
  }

  /** losgelaten zonder te slepen */
  click(_shiftKey: boolean) {}

  up() {
    this.drag = null;
    this.snapped = { x: null, y: null };
  }

  // ---------- tekenen ----------

  draw(g: CanvasRenderingContext2D, ts: (p: Pt) => Pt) {
    // voorbeeld: het verkleinde beeld door een fijn raster van driehoeken
    this.drawImage(g, ts, this.mesh ? 20 : 12);
    this.drawFrame(g, ts);
  }

  protected drawImage(g: CanvasRenderingContext2D, ts: (p: Pt) => Pt, N: number, flat = !this.mesh) {
    const bw = this.bitmap.width, bh = this.bitmap.height;
    const P: Pt[][] = [];
    for (let j = 0; j <= N; j++) {
      P.push([]);
      for (let i = 0; i <= N; i++) P[j].push(ts(this.at(i / N, j / N)));
    }
    g.save();
    g.imageSmoothingQuality = 'medium';
    // van een selectie zie je alleen waar ze komt, niet als wit vlak
    if (this.src.selectionOnly) g.globalAlpha = 0.35;
    const q4 = this.quad.map(ts);
    const affine = flat && Math.hypot(q4[0][0] + q4[2][0] - q4[1][0] - q4[3][0], q4[0][1] + q4[2][1] - q4[1][1] - q4[3][1]) < 0.5;
    if (affine) {
      // parallellogram: in één keer tekenen, zonder naden tussen driehoeken
      const [o, r, , l] = q4;
      g.setTransform(g.getTransform().multiply(new DOMMatrix([(r[0] - o[0]) / bw, (r[1] - o[1]) / bw, (l[0] - o[0]) / bh, (l[1] - o[1]) / bh, o[0], o[1]])));
      g.drawImage(this.bitmap, 0, 0);
    } else for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const s0: Pt = [(i / N) * bw, (j / N) * bh], s1: Pt = [((i + 1) / N) * bw, (j / N) * bh], s2: Pt = [((i + 1) / N) * bw, ((j + 1) / N) * bh], s3: Pt = [(i / N) * bw, ((j + 1) / N) * bh];
        tri(g, this.bitmap, s0, s1, s2, P[j][i], P[j][i + 1], P[j + 1][i + 1]);
        tri(g, this.bitmap, s0, s2, s3, P[j][i], P[j + 1][i + 1], P[j + 1][i]);
      }
    g.restore();
  }

  /** kader of raster met de grepen */
  protected drawFrame(g: CanvasRenderingContext2D, ts: (p: Pt) => Pt) {
    const line = (pts: Pt[], close: boolean) => {
      for (const [col, w] of [['rgba(0,0,0,0.6)', 3], ['#4aa8ff', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        pts.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        if (close) g.closePath();
        g.stroke();
      }
    };
    const box = (p: Pt, fill = '#fff') => {
      g.fillStyle = fill;
      g.strokeStyle = '#1a6fd0';
      g.lineWidth = 1;
      g.fillRect(p[0] - 3.5, p[1] - 3.5, 7, 7);
      g.strokeRect(p[0] - 3.5, p[1] - 3.5, 7, 7);
    };
    if (this.mesh) {
      for (let k = 0; k <= 3; k++) {
        const row: Pt[] = [], col: Pt[] = [];
        for (let i = 0; i <= 30; i++) {
          row.push(ts(this.at(i / 30, k / 3)));
          col.push(ts(this.at(k / 3, i / 30)));
        }
        line(row, false);
        line(col, false);
      }
      const m = this.mesh.map(ts);
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.lineWidth = 1;
      for (const [a, b] of [[0, 1], [0, 4], [3, 2], [3, 7], [12, 8], [12, 13], [15, 11], [15, 14]]) {
        g.beginPath();
        g.moveTo(m[a][0], m[a][1]);
        g.lineTo(m[b][0], m[b][1]);
        g.stroke();
      }
      m.forEach((p, k) => ([0, 3, 12, 15].includes(k) ? box(p) : (g.beginPath(), g.arc(p[0], p[1], 3.5, 0, Math.PI * 2), (g.fillStyle = '#4aa8ff'), g.fill())));
      return;
    }
    const q = this.quad.map(ts);
    line(q, true);
    q.forEach((p) => box(p));
    for (let k = 0; k < 4; k++) box(mul(add(q[k], q[(k + 1) % 4]), 0.5));
    const c = ts(this.pivot());
    if (this.ref) {
      g.fillStyle = '#1a6fd0';
      g.beginPath();
      g.arc(c[0], c[1], 6, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(c[0], c[1], 4, 0, Math.PI * 2);
    g.moveTo(c[0] - 6, c[1]);
    g.lineTo(c[0] + 6, c[1]);
    g.moveTo(c[0], c[1] - 6);
    g.lineTo(c[0], c[1] + 6);
    g.stroke();
  }
}

function centerOf(q: Pt[], mesh: Pt[] | null): Pt {
  if (mesh) {
    // midden van het Bézier-vlak
    const b = bern(0.5);
    let x = 0, y = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      x += mesh[j * 4 + i][0] * b[i] * b[j];
      y += mesh[j * 4 + i][1] * b[i] * b[j];
    }
    return [x, y];
  }
  return [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
}

/** Tekent driehoek (s0,s1,s2) van het beeld op (d0,d1,d2); iets vergroot zodat er geen naden zijn. */
function tri(g: CanvasRenderingContext2D, img: ImageBitmap, s0: Pt, s1: Pt, s2: Pt, d0: Pt, d1: Pt, d2: Pt) {
  const cx = (d0[0] + d1[0] + d2[0]) / 3, cy = (d0[1] + d1[1] + d2[1]) / 3;
  const grow = (p: Pt): Pt => {
    const dx = p[0] - cx, dy = p[1] - cy;
    const l = Math.hypot(dx, dy) || 1;
    return [p[0] + (dx / l) * 0.9, p[1] + (dy / l) * 0.9];
  };
  const [e0, e1, e2] = [grow(d0), grow(d1), grow(d2)];
  // affiene afbeelding s → d
  const den = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(den) < 1e-12) return;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / den;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / den;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / den;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / den;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  g.save();
  g.beginPath();
  g.moveTo(e0[0], e0[1]);
  g.lineTo(e1[0], e1[1]);
  g.lineTo(e2[0], e2[1]);
  g.closePath();
  g.clip();
  g.transform(a, b, c, d, e, f);
  g.drawImage(img, 0, 0);
  g.restore();
}

// ---------- één actieve transformatie tegelijk ----------

let active: TransformController | null = null;
let applying: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

export const activeTransform = () => active;
export function onTransformChange(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}
const notify = () => listeners.forEach((f) => f());

/** Start vrije transformatie (of verdraaien) van de actieve laag of de selectie. */
export async function startTransform(d: DocSession, warp = false, label = warp ? 'Verdraaien' : 'Vrije transformatie', selection = false): Promise<TransformController | null> {
  if (active) {
    if (warp && !active.warp && !active.info().planes) active.toggleWarp();
    return active;
  }
  // een vorige transformatie wordt nog toegepast: eerst die afwachten
  await applying;
  const res = await runTask('Transformeren voorbereiden', async (pr, signal) => {
    const src = await (selection ? beginSelectionTransform(d, signal) : beginTransform(d, signal));
    pr(0.6);
    const { bitmap, scale } = await previewBitmap(d, src);
    return { src, bitmap, scale };
  });
  if (!res) return null;
  const c = new TransformController(d, res.src, res.bitmap, res.scale, label);
  const prev = res.src.smart?.transform;
  if (prev) {
    if ('quad' in prev) c.quad = prev.quad.map((p) => [p[0], p[1]] as Pt);
    else if ('mesh' in prev) {
      c.mesh = prev.mesh.map((p) => [p[0], p[1]] as Pt);
      c.quad = [0, 3, 15, 12].map((k) => [prev.mesh[k][0], prev.mesh[k][1]] as Pt);
    }
  }
  if (res.src.smart) c.startMap = prev && !('quad' in prev) && !('mesh' in prev) ? '' : JSON.stringify(c.map());
  if (warp && !c.warp) {
    if (res.src.many) return void toast('Verdraaien werkt op één laag tegelijk.', 'warning'), null;
    c.toggleWarp();
  }
  return activate(c);
}

export function activate<T extends TransformController>(c: T): T {
  active = c;
  c.doc.previewLayers = c.src.previewLayers;
  setUi({ xform: c.info() });
  c.doc.emit();
  notify();
  return c;
}

/** Wacht tot de vorige transformatie klaar is. */
export const transformIdle = () => applying;

export function cancelTransform() {
  const c = active;
  if (!c) return;
  active = null;
  c.doc.previewLayers = null;
  c.src.free?.(false);
  c.bitmap.close();
  setUi({ xform: null });
  c.doc.emit();
  notify();
}

export async function commitTransform() {
  const c = active;
  if (!c) return;
  if (c.identity()) return cancelTransform();
  remember(c);
  active = null;
  setUi({ xform: null });
  notify();
  const label = c.warp && c.label !== 'Vervormen in perspectief' && !c.src.selectionOnly ? 'Verdraaien' : c.label;
  let done = () => {};
  applying = new Promise<void>((r) => (done = r));
  let kept = false;
  try {
    const at = c.doc.history.current;
    await runTask(label, (pr, signal) => applyTransform(c.doc, c.src, c.map(), c.interp, label, pr, signal));
    kept = c.doc.history.current !== at;
  } catch (e) {
    toast(String((e as Error)?.message ?? e), 'error');
  } finally {
    c.doc.previewLayers = null;
    c.src.free?.(kept);
    c.bitmap.close();
    c.doc.emit();
    done();
  }
}

// de laatste transformatie, om te herhalen op dezelfde of een andere laag
let last: { from: Pt[]; to: Pt[]; label: string } | null = null;
function remember(c: TransformController) {
  if (c.mesh || c.info().planes || c.src.selectionOnly || c.src.maskOnly || c.label === 'Verplaatsen') return;
  const b = c.src.bounds;
  last = { from: c.startMap ? (JSON.parse(c.startMap).quad ?? corners(b)) : corners(b), to: c.quad.map((p) => [...p] as Pt), label: c.label };
}

/** De vorige transformatie nog eens (Transform Again); met `copy` op een kopie van de laag. */
export async function transformAgain(d: DocSession, copy: boolean) {
  if (active) return;
  const f = last && quadToQuad(last.from, last.to);
  if (!last || !f) return toast('Er is nog geen transformatie om te herhalen.');
  const step = d.history.index + 1;
  if (copy) await d.duplicateSelected();
  const c = await startTransform(d, false, copy ? 'Kopie transformeren' : 'Transformatie herhalen');
  if (!c) return;
  if (c.mesh) {
    cancelTransform();
    return toast('Een verdraaide laag kan de vorige transformatie niet herhalen.', 'warning');
  }
  const keep = last, a = centerOf(last.from, null), b = centerOf(c.quad, null);
  c.quad = c.quad.map((p) => add(f(add(sub(p, b), a)), sub(b, a)));
  await commitTransform();
  last = keep;
  if (copy && d.history.index === step + 1) d.history.squash('Kopie transformeren');
  setUi({ rev: ui().rev + 1 });
}

/** Snelle transformaties (spiegelen, draaien) zonder kader: meteen toepassen. */
export async function quickTransform(d: DocSession, op: 'flipH' | 'flipV' | 'rot90' | 'rot-90' | 'rot180') {
  const names = { flipH: 'Horizontaal spiegelen', flipV: 'Verticaal spiegelen', rot90: '90° rechtsom draaien', 'rot-90': '90° linksom draaien', rot180: '180° draaien' };
  if (active) {
    if (active.info().planes) return;
    if (op === 'flipH') active.flip('h');
    else if (op === 'flipV') active.flip('v');
    else active.rotate(op === 'rot90' ? 90 : op === 'rot-90' ? -90 : 180);
    return;
  }
  const c = await startTransform(d, false, names[op]);
  if (!c) return;
  if (op === 'flipH') c.flip('h');
  else if (op === 'flipV') c.flip('v');
  else c.rotate(op === 'rot90' ? 90 : op === 'rot-90' ? -90 : 180);
  await commitTransform();
}
