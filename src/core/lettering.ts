// Letterwerk: letters die een vak, een boog, een cirkel of een grillige vorm vullen. De tekst zelf blijft te typen:
// bij elke wijziging worden de letters opnieuw in hun vorm gezet.
import { corner, flatten, type SubPath, type Vec } from './path';

/** Alle maten in delen van het vak, zodat de vorm meeschaalt. */
export interface Lettering {
  /** het vak in documentpixels; het begint op het ankerpunt van de tekst */
  w: number;
  h: number;
  /** onderlinge hoogte van de regels */
  rows?: number[];
  /** ruimte tussen regels en tussen letters */
  gap?: number;
  lgap?: number;
  /** verhouding van de letters houden in plaats van uitrekken */
  keep?: boolean;
  /** elke letter even breed, en elk apart op volle hoogte getrokken */
  fill?: boolean;
  /** de hele tekst zo vaak onder elkaar */
  rep?: number;
  /** om de andere regel gespiegeld */
  mirror?: boolean;
  /** elke regel zoveel verder opgeschoven (loopt rond) */
  slide?: number;
  /** rand van het vak naar binnen getrokken, op gelijke afstanden: boven, onder, links, rechts */
  env?: { t?: number[]; b?: number[]; l?: number[]; r?: number[] };
  /** vloeiend tussen de punten van `env` in plaats van recht */
  round?: boolean;
  /** vier hoeken: linksboven, rechtsboven, rechtsonder, linksonder */
  quad?: [number, number][];
  /** in een ring rond het midden: hoeken in graden (0 = boven, met de klok mee), stralen in delen van de halve korte zijde */
  ring?: { from: number; to: number; inner: number; outer: number };
  /** hoogte per letter (herhaalt), en waar korte letters hangen */
  tall?: number[];
  hang?: 'top' | 'bottom' | 'mid' | 'alt';
  /** breedte per letter (herhaalt) */
  wide?: number[];
  /** letters lopen bovenaan toe (0..1), negatief = onderaan */
  cone?: number;
  /** letters los door elkaar: draaien, verspringen en groter of kleiner, 0..1 */
  jit?: number;
  /** bibberende rand, 0..1 */
  wob?: number;
  seed?: number;
}

export interface LetterGlyph { /** vanaf het begin van de basislijn */ subs: SubPath[]; x: number; w: number }

const rnd = (seed: number, i: number, k: number) => { const s = Math.sin(seed * 127.1 + i * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };

/** Waarde op plaats t (0..1) in een rij punten. */
function along(v: number[] | undefined, t: number, round?: boolean): number {
  if (!v?.length) return 0;
  if (v.length === 1) return v[0];
  const p = Math.min(1, Math.max(0, t)) * (v.length - 1), i = Math.min(v.length - 2, Math.floor(p)), f = p - i;
  if (!round) return v[i] + (v[i + 1] - v[i]) * f;
  const a = v[Math.max(0, i - 1)], b = v[i], c = v[i + 1], d = v[Math.min(v.length - 1, i + 2)];
  return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3);
}

type Poly = Vec[];
interface Letter { polys: Poly[]; x0: number; x1: number; y0: number; y1: number; ax: number; aw: number }

function bounds(polys: Poly[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

/** Lange rechte stukken in kleinere delen, zodat ze mee kunnen buigen. */
function dense(p: Poly, step: number): Poly {
  const out: Poly = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], n = Math.min(200, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Zet de tekst in haar vorm. `shape` geeft de letters van één regel; het resultaat ligt in het vak (0,0)-(w,h). */
export function letterwork(content: string, L: Lettering, shape: (line: string) => LetterGlyph[], align: 'left' | 'center' | 'right' = 'center'): SubPath[] {
  const own = content.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  const rep = Math.max(1, Math.round(L.rep ?? 1));
  const lines = Array.from({ length: rep }, () => own).flat();
  if (!lines.length) return [];
  const gap = L.gap ?? 0.04, weights = lines.map((_, i) => Math.max(0.05, L.rows?.[i % L.rows.length] ?? 1)), all = weights.reduce((a, b) => a + b, 0);
  const room = Math.max(0.1, 1 - gap * (lines.length - 1));
  const bend = !!(L.env || L.ring || L.quad), seed = L.seed ?? 1;
  const out: Poly[] = [];
  let top = 0, count = 0;
  lines.forEach((line, row) => {
    const hh = (weights[row] / all) * room, y = top;
    top += hh + gap;
    const letters: Letter[] = shape(line).map((g) => {
      const polys = g.subs.map((s) => flatten(s, 1.2)).filter((p) => p.length > 2);
      for (const p of polys) if (Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop();
      return { polys, ...bounds(polys), ax: g.x, aw: g.w };
    });
    const inked = letters.filter((l) => l.polys.length);
    if (!inked.length) return;
    const Y0 = Math.min(...inked.map((l) => l.y0)), Y1 = Math.max(...inked.map((l) => l.y1));
    // plaats van elke letter in de regel, 0..1
    const parts = letters.map((l, i) => (L.fill ? (l.polys.length ? ((l.x1 - l.x0) / Math.max(1, l.y1 - l.y0) < 0.24 ? 0.5 : 1) : 0.35) : l.polys.length ? l.x1 - l.x0 : l.aw) * (L.wide?.[i % L.wide.length] ?? 1));
    const spaces = letters.map((l, i) => {
      if (!i) return 0;
      const p = letters[i - 1];
      return L.fill || L.wide || !l.polys.length || !p.polys.length ? 0 : l.x0 - p.x1;
    });
    const lg = (L.lgap ?? (L.fill || L.wide ? 0.02 : 0)) * (L.fill ? parts.reduce((a, b) => a + b, 0) : 1);
    let total = parts.reduce((a, b) => a + b, 0) + spaces.reduce((a, b) => a + b, 0) + (L.fill ? lg * (letters.length - 1) : lg * 1000 * (letters.length - 1));
    if (total <= 0) total = 1;
    // verhouding houden: het vak niet verder vullen dan de letters zelf breed zijn
    const boxW = L.w, boxH = hh * L.h, ink = L.fill ? 0 : total / Math.max(1, Y1 - Y0);
    let sx = 1, ox = 0, sy = 1, oy = 0;
    if (L.keep && ink) {
      const k = Math.min(boxW / ink, boxH);
      sx = (k * ink) / boxW;
      sy = k / boxH;
      ox = align === 'left' ? 0 : align === 'right' ? 1 - sx : (1 - sx) / 2;
      oy = (1 - sy) / 2;
    }
    let at = 0;
    const slide = L.slide ? (((row * L.slide) % 1) + 1) % 1 : 0;
    letters.forEach((l, i) => {
      at += spaces[i] + (i ? (L.fill ? lg : lg * 1000) : 0);
      const u0 = at / total, u1 = (at + parts[i]) / total;
      at += parts[i];
      if (!l.polys.length) return;
      const n = count++, tall = L.tall?.[n % L.tall.length] ?? 1;
      const own = L.fill || !!L.tall, a = own ? l.y0 : Y0, b = own ? l.y1 : Y1;
      const hang = L.hang === 'alt' ? (n % 2 ? 'bottom' : 'top') : (L.hang ?? 'top');
      const vt = hang === 'top' ? 0 : hang === 'bottom' ? 1 - tall : (1 - tall) / 2;
      const j = L.jit ?? 0, R = (k: number) => rnd(seed, n, k) * 2 - 1;
      const ang = j * R(1) * 0.32, big = 1 + j * R(2) * 0.22, dx = j * R(3) * 0.06 * hh, dy = j * R(4) * 0.16 * hh;
      const cx = (u0 + u1) / 2, ca = Math.cos(ang), sa = Math.sin(ang), asp = L.w / L.h;
      for (const p0 of l.polys) {
        const w = Math.max(1e-6, l.x1 - l.x0), h = Math.max(1e-6, b - a);
        const p = bend || L.wob ? dense(p0, L.wob ? 28 : 40) : p0;
        const q: Poly = p.map(([px, py]) => {
          let u = u0 + ((px - l.x0) / w) * (u1 - u0), v = vt + ((py - a) / h) * tall;
          if (L.cone) { const m = (u0 + u1) / 2, t = L.cone > 0 ? 1 - (py - a) / h : (py - a) / h; u = m + (u - m) * (1 - Math.abs(L.cone) * t); }
          if (L.mirror && row % 2) u = 1 - u;
          u = ox + u * sx + slide;
          v = y + (oy + v * sy) * hh;
          if (j) {
            const mx = ox + cx * sx + slide, my = y + hh / 2, X = (u - mx) * asp * big, Y = (v - my) * big;
            u = mx + (X * ca - Y * sa) / asp + dx;
            v = my + X * sa + Y * ca + dy;
          }
          return [u, v];
        });
        if (slide > 0) out.push(q.map(([u, v]) => [u - 1, v] as Vec));
        out.push(q);
      }
    });
  });
  const wob = L.wob ?? 0, lineH = (L.h * room) / lines.length;
  const place = ([u, v]: Vec): Vec => {
    let x = u, y = v;
    if (L.env) {
      const t = along(L.env.t, x, L.round), b = along(L.env.b, x, L.round), l = along(L.env.l, y, L.round), r = along(L.env.r, y, L.round);
      const nx = l + x * (1 - l - r);
      y = t + y * (1 - t - b);
      x = nx;
    }
    if (L.quad) {
      const [a, b, c, d] = L.quad;
      const k = (i: 0 | 1) => (a[i] * (1 - x) + b[i] * x) * (1 - y) + (d[i] * (1 - x) + c[i] * x) * y;
      [x, y] = [k(0), k(1)];
    }
    if (L.ring) {
      const R = Math.min(L.w, L.h) / 2, a = ((L.ring.from + (L.ring.to - L.ring.from) * x) * Math.PI) / 180, r = (L.ring.outer + (L.ring.inner - L.ring.outer) * y) * R;
      return [L.w / 2 + Math.sin(a) * r, L.h / 2 - Math.cos(a) * r];
    }
    return [x * L.w, y * L.h];
  };
  return out.map((p, i) => ({
    closed: true,
    anchors: p.map((q, k) => {
      const [x, y] = place(q);
      if (!wob) return corner([x, y]);
      const e = wob * lineH * 0.05, s = (o: number) => Math.sin(k * 0.55 + o + rnd(seed, i, o) * 6.28) * 0.6 + rnd(seed, i * 500 + k, o + 9) - 0.5;
      return corner([x + e * s(1), y + e * s(2)]);
    }),
  }));
}

/** Zelfde vorm op een andere maat. */
export const scaleLettering = (L: Lettering, kx: number, ky: number): Lettering => ({ ...L, w: L.w * kx, h: L.h * ky });
