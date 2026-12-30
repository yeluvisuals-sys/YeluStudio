// Van een grove vlek ("ongeveer hier staat de wagen") naar een kader en een punt per voorwerp, waarmee het
// objectmodel de precieze omtrek zoekt.
import { fromHalf } from './half';

export interface Blob { box: [number, number, number, number]; point: [number, number]; area: number }

/**
 * Losse vlekken in een masker (halve floats, w × h, met linkerbovenhoek x, y in de foto), grootste eerst.
 * Er wordt op een verkleind raster gewerkt; coördinaten komen terug in fotopixels.
 */
export function blobs(mask: Uint16Array, w: number, h: number, x = 0, y = 0, max = 6, least = 0.08): Blob[] {
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 256));
  const W = Math.ceil(w / k), H = Math.ceil(h / k);
  const on = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) on[j * W + i] = fromHalf(mask[Math.min(h - 1, j * k + (k >> 1)) * w + Math.min(w - 1, i * k + (k >> 1))]) > 0.5 ? 1 : 0;
  // afstand tot de rand (stappen), om een punt goed binnen het voorwerp te kiezen
  const dist = new Uint16Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (on[j * W + i]) dist[j * W + i] = 1 + Math.min(i ? dist[j * W + i - 1] : 0, j ? dist[(j - 1) * W + i] : 0);
  for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) if (on[j * W + i]) dist[j * W + i] = Math.min(dist[j * W + i], 1 + Math.min(i < W - 1 ? dist[j * W + i + 1] : 0, j < H - 1 ? dist[(j + 1) * W + i] : 0));
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (on[s] !== 1) continue;
    let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, best = s;
    stack.push(s);
    on[s] = 2;
    while (stack.length) {
      const q = stack.pop()!;
      const i = q % W, j = (q - i) / W;
      n++;
      if (i < x0) x0 = i;
      if (i >= x1) x1 = i + 1;
      if (j < y0) y0 = j;
      if (j >= y1) y1 = j + 1;
      if (dist[q] > dist[best]) best = q;
      if (i > 0 && on[q - 1] === 1) stack.push(q - 1), (on[q - 1] = 2);
      if (i < W - 1 && on[q + 1] === 1) stack.push(q + 1), (on[q + 1] = 2);
      if (j > 0 && on[q - W] === 1) stack.push(q - W), (on[q - W] = 2);
      if (j < H - 1 && on[q + W] === 1) stack.push(q + W), (on[q + W] = 2);
    }
    const bi = best % W, bj = (best - bi) / W;
    out.push({ box: [x + x0 * k, y + y0 * k, x + Math.min(w, x1 * k), y + Math.min(h, y1 * k)], point: [x + Math.min(w - 1, bi * k + (k >> 1)), y + Math.min(h - 1, bj * k + (k >> 1))], area: n * k * k });
  }
  out.sort((a, b) => b.area - a.area);
  // spikkels naast het echte voorwerp tellen niet mee
  return out.filter((b) => b.area >= out[0].area * least).slice(0, max);
}

/** Welke vlekken bedoelt de opdracht: "de wagen" is de grootste, "de linkse wagen" de meest linkse, "de wagens" allemaal. */
export function pickBlobs(list: Blob[], what: string): Blob[] {
  const t = what.toLowerCase();
  const mid = (b: Blob) => (b.box[0] + b.box[2]) / 2;
  if (/\blinks/.test(t)) return [...list].sort((a, b) => mid(a) - mid(b)).slice(0, 1);
  if (/\brechts/.test(t)) return [...list].sort((a, b) => mid(b) - mid(a)).slice(0, 1);
  const plural = /\b(alle|allebei|beide|twee|drie|mensen|personen|kinderen|vrouwen|mannen)\b|[a-z]{2}'s\b|\b(auto|wagen|stoel|zetel|tafel|lamp|bom|boom|bloem|raam|ram|deur|wiel|velg|koplamp|hond|vogel|paard|fiets|motor|huiz|gebouw|kussen|plant|wolk|schilderij|spiegel|kast|band|berg|kat)(t?en|s)\b/.test(t) || /\b(ramen|bomen)\b/.test(t);
  return plural ? list : list.slice(0, 1);
}

/** Hoeveel van de vlek ligt in het gevonden masker en omgekeerd (0..1); laag = het model koos iets anders. */
export function agreement(b: Blob, box: [number, number, number, number]): number {
  const w = Math.min(b.box[2], box[2]) - Math.max(b.box[0], box[0]), h = Math.min(b.box[3], box[3]) - Math.max(b.box[1], box[1]);
  if (w <= 0 || h <= 0) return 0;
  const a = (r: number[]) => (r[2] - r[0]) * (r[3] - r[1]);
  return (w * h) / (a(b.box) + a(box) - w * h);
}
