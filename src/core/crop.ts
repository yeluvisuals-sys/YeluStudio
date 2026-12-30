// Bijsnijden en rechtzetten: de foto draait om zijn midden, daarna wordt er een rechthoek uitgesneden.
import type { SubPath } from './path';

export type Pt = [number, number];
export interface Rect { x: number; y: number; w: number; h: number }
/** Hoek in graden (positief = met de klok mee) en het kader in het gedraaide beeld (zelfde midden als het document). */
export interface Crop extends Rect { angle: number }
/**
 * Een uitgevoerde wijziging van de documentmaat, met de maat van ervoor. Zonder `scale`: bijsnijden of
 * canvas vergroten (x en y mogen dan negatief zijn). Met `scale` (de rekenmethode): het hele beeld
 * herberekend van W × H naar w × h.
 */
export interface CropStep extends Crop { W: number; H: number; scale?: string; /** het hele beeld een kwart- of halve slag draaien of spiegelen, pixel per pixel */ turn?: Turn }
export type Turn = 'cw' | 'ccw' | 'half' | 'flipH' | 'flipV';

export const turnStep = (W: number, H: number, turn: Turn): CropStep => ({ angle: 0, x: 0, y: 0, W, H, turn, ...(turn === 'cw' || turn === 'ccw' ? { w: H, h: W } : { w: W, h: H }) });

const turned = (t: Turn, W: number, H: number, [x, y]: Pt): Pt =>
  t === 'cw' ? [H - y, x] : t === 'ccw' ? [y, W - x] : t === 'half' ? [W - x, H - y] : t === 'flipH' ? [W - x, y] : [x, H - y];
const BACK: Record<Turn, Turn> = { cw: 'ccw', ccw: 'cw', half: 'half', flipH: 'flipH', flipV: 'flipV' };

/** Een vlak pixels (ch kanalen) uit gebied R van het oude beeld gedraaid of gespiegeld; geeft ook de nieuwe plaats. */
export function turnPixels(src: Uint16Array, R: Rect, c: CropStep, ch: number): { px: Uint16Array; R: Rect } {
  const a = turned(c.turn!, c.W, c.H, [R.x, R.y]), b = turned(c.turn!, c.W, c.H, [R.x + R.w, R.y + R.h]);
  const T = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
  const px = new Uint16Array(T.w * T.h * ch);
  // per pixel van het oude beeld een vaste stap in het nieuwe
  const at = (x: number, y: number) => {
    const p = turned(c.turn!, c.W, c.H, [x + 0.5, y + 0.5]);
    return ((Math.floor(p[1]) - T.y) * T.w + Math.floor(p[0]) - T.x) * ch;
  };
  const o0 = at(R.x, R.y), dx = R.w > 1 ? at(R.x + 1, R.y) - o0 : 0, dy = R.h > 1 ? at(R.x, R.y + 1) - o0 : 0;
  for (let y = 0, s = 0; y < R.h; y++) {
    let o = o0 + y * dy;
    for (let x = 0; x < R.w; x++, o += dx) for (let k = 0; k < ch; k++) px[o + k] = src[s++];
  }
  return { px, R: T };
}

const rot = (W: number, H: number, deg: number, [x, y]: Pt): Pt => {
  if (!deg) return [x, y];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = x - W / 2, dy = y - H / 2;
  return [W / 2 + dx * c - dy * s, H / 2 + dx * s + dy * c];
};

/** Van een punt in het oude document naar het nieuwe. */
export function cropPoint(c: CropStep, p: Pt): Pt {
  if (c.turn) return turned(c.turn, c.W, c.H, p);
  if (c.scale) return [(p[0] * c.w) / c.W, (p[1] * c.h) / c.H];
  const [x, y] = rot(c.W, c.H, c.angle, p);
  return [x - c.x, y - c.y];
}
/** Van een punt in het nieuwe document naar het oude. */
export const uncropPoint = (c: CropStep, p: Pt): Pt => c.turn ? turned(BACK[c.turn], c.w, c.h, p) : c.scale ? [(p[0] * c.W) / c.w, (p[1] * c.H) / c.h] : rot(c.W, c.H, -c.angle, [p[0] + c.x, p[1] + c.y]);

export const corners = (r: Rect): Pt[] => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];

/** Ligt het kader helemaal binnen de gedraaide foto (geen lege hoeken)? */
export function inside(W: number, H: number, angle: number, r: Rect, eps = 0.01): boolean {
  return corners(r).every((p) => {
    const [x, y] = rot(W, H, -angle, p);
    return x >= -eps && y >= -eps && x <= W + eps && y <= H + eps;
  });
}

const mix = (a: Rect, b: Rect, t: number): Rect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
function farthest(ok: (t: number) => boolean): number {
  if (ok(1)) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (ok(m)) lo = m;
    else hi = m;
  }
  return lo;
}

/** Zo ver mogelijk van `from` (geldig) naar `to` zonder buiten de foto te komen. */
export const toward = (W: number, H: number, angle: number, from: Rect, to: Rect): Rect => mix(from, to, farthest((t) => inside(W, H, angle, mix(from, to, t))));

/** Hetzelfde kader, zo nodig om zijn midden verkleind (en naar het midden geschoven) tot het past. */
export function shrinkToFit(W: number, H: number, angle: number, r: Rect): Rect {
  if (inside(W, H, angle, r)) return r;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const at = (k: number, t: number): Rect => {
    const w = r.w * k, h = r.h * k;
    return { x: cx + (W / 2 - cx) * t - w / 2, y: cy + (H / 2 - cy) * t - h / 2, w, h };
  };
  const t = inside(W, H, angle, at(0.02, 0)) ? 0 : 1;
  return at(farthest((k) => inside(W, H, angle, at(k, t))), t);
}

/** Het grootste kader met deze verhouding (breedte / hoogte) rond het midden van de foto. */
export function largest(W: number, H: number, angle: number, ratio = W / H): Rect {
  const w = Math.min(W, H * ratio), h = w / ratio;
  return shrinkToFit(W, H, angle, { x: (W - w) / 2, y: (H - h) / 2, w, h });
}

/** Hele pixels, en nog steeds binnen de foto. */
export function roundRect(W: number, H: number, angle: number, r: Rect): Rect {
  const w = Math.max(1, Math.floor(r.w + 0.02)), h = Math.max(1, Math.floor(r.h + 0.02));
  const x = Math.round(r.x + (r.w - w) / 2), y = Math.round(r.y + (r.h - h) / 2);
  if (angle) return { x, y, w, h };
  return { x: Math.max(0, Math.min(W - w, x)), y: Math.max(0, Math.min(H - h, y)), w: Math.min(w, W), h: Math.min(h, H) };
}

export const mapSubPath = (sp: SubPath, f: (p: Pt) => Pt): SubPath => ({ ...sp, anchors: sp.anchors.map((a) => ({ p: f(a.p), i: f(a.i), o: f(a.o) })) });

/** Een onderwerp in de foto (in het gedraaide beeld); een gezicht weegt zwaarder dan drukte. */
export interface Focus extends Rect { weight: number; face?: boolean }

/**
 * Bijsnijvoorstel: kijkt voor een reeks kaders of de onderwerpen er heel in passen, met lucht eromheen, en hoe dicht ze
 * bij een derdelijn (of precies in het midden) liggen. Een groter kader krijgt de voorkeur.
 */
export function suggestCrop(W: number, H: number, angle: number, ratio: number, focus: Focus[]): Rect {
  const full = largest(W, H, angle, ratio);
  if (!focus.length) return full;
  const total = focus.reduce((s, f) => s + f.weight, 0);
  const mx = focus.reduce((s, f) => s + (f.x + f.w / 2) * f.weight, 0) / total;
  const my = focus.reduce((s, f) => s + (f.face ? f.y + f.h * 0.4 : f.y + f.h / 2) * f.weight, 0) / total;
  let best = full, bestScore = -Infinity;
  for (let k = 1; k > 0.54; k -= 0.05) {
    const w = full.w * k, h = full.h * k;
    for (const fx of [1 / 3, 1 / 2, 2 / 3])
      for (const fy of [1 / 3, 1 / 2, 2 / 3])
        for (const pull of [1, 0.5, 0]) {
          // van het midden van de foto naar de ideale plek, zover de foto reikt
          const c: Rect = { x: full.x + (full.w - w) / 2, y: full.y + (full.h - h) / 2, w, h };
          const ideal: Rect = { x: mx - w * fx, y: my - h * fy, w, h };
          const r = toward(W, H, angle, c, toward(W, H, angle, c, { ...ideal, x: c.x + (ideal.x - c.x) * pull, y: c.y + (ideal.y - c.y) * pull }));
          let s = 0;
          for (const f of focus) {
            const pad = Math.max(f.w, f.h) * (f.face ? 0.6 : 0.08);
            const over = Math.max(0, r.x - (f.x - pad)) + Math.max(0, f.x + f.w + pad - r.x - r.w) + Math.max(0, r.y - (f.y - pad)) + Math.max(0, f.y + f.h + pad - r.y - r.h);
            s -= (f.weight / total) * Math.min(1, over / Math.max(1, Math.min(f.w, f.h))) * 3;
          }
          const px = (mx - r.x) / w, py = (my - r.y) / h;
          const third = (v: number) => Math.min(Math.abs(v - 1 / 3), Math.abs(v - 2 / 3), Math.abs(v - 0.5) + 0.03);
          s -= (third(px) + third(py)) * 2.2;
          s -= (1 - k) * 0.55;
          if (s > bestScore + 1e-6) {
            bestScore = s;
            best = r;
          }
        }
  }
  return best;
}
