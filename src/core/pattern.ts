// Tegelbare patronen: een paar ingebouwde (berekend, dus overal even scherp) en eigen patronen uit een
// selectie of foto. Eigen patronen zitten als kleine 8-bit afbeelding in het document zelf.
import type { PatternRef } from './adjust';

export interface PatternPixels {
  w: number;
  h: number;
  /** RGBA, 8 bit, sRGB, rechte alfa */
  px: Uint8Array;
}

/** Grootste zijde van een eigen patroon. */
export const PATTERN_MAX = 512;

type Gen = (x: number, y: number) => [number, number];

/** herhaalbare ruis: rooster van n × n toevalswaarden, vloeiend ertussen */
function noise(n: number, seed: number, size: number): (x: number, y: number) => number {
  const v = new Float32Array(n * n);
  let s = seed;
  for (let i = 0; i < v.length; i++) {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    v[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  }
  return (x, y) => {
    const fx = (x / size) * n, fy = (y / size) * n;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const u = fx - ix, w = fy - iy;
    const a = (i: number, j: number) => v[(j % n) * n + (i % n)];
    const su = u * u * (3 - 2 * u), sw = w * w * (3 - 2 * w);
    return (a(ix, iy) * (1 - su) + a(ix + 1, iy) * su) * (1 - sw) + (a(ix, iy + 1) * (1 - su) + a(ix + 1, iy + 1) * su) * sw;
  };
}
/** zachte rand van één pixel: d < 0 is binnen */
const edge = (d: number) => Math.min(1, Math.max(0, 0.5 - d));

// elke generator geeft [grijswaarde 0..1, dekking 0..1]
const paperA = noise(64, 7, 256), paperB = noise(128, 21, 256), paperC = noise(16, 3, 256);
const weave = noise(64, 11, 128);
export const BUILTIN_PATTERNS: { id: string; name: string; en: string; w: number; h: number; gen: Gen }[] = [
  { id: 'dots', name: 'Stippen', en: 'Dots', w: 32, h: 32, gen: (x, y) => [0, edge(Math.hypot(x - 15.5, y - 15.5) - 7)] },
  { id: 'halftone', name: 'Rasterpunten', en: 'Halftone', w: 16, h: 16, gen: (x, y) => [0, edge(Math.min(Math.hypot(x - 7.5, y - 7.5), Math.hypot(x < 8 ? x + 0.5 : x - 15.5, y < 8 ? y + 0.5 : y - 15.5)) - 3)] },
  { id: 'lines', name: 'Lijnen', en: 'Lines', w: 16, h: 16, gen: (_x, y) => [0, y < 4 ? 1 : 0] },
  { id: 'hatch', name: 'Schuine arcering', en: 'Diagonal Hatch', w: 16, h: 16, gen: (x, y) => { const d = (x + y) % 16; return [0, edge((Math.abs(d - 7.5) - 2.5) / 1.4)]; } },
  { id: 'grid', name: 'Raster', en: 'Grid', w: 64, h: 64, gen: (x, y) => [0, x < 2 || y < 2 ? 1 : 0] },
  { id: 'checker', name: 'Dambord', en: 'Checkerboard', w: 64, h: 64, gen: (x, y) => [x < 32 === y < 32 ? 0 : 1, 1] },
  { id: 'paper', name: 'Papier', en: 'Paper', w: 256, h: 256, gen: (x, y) => [0.5 + (paperA(x, y) - 0.5) * 0.22 + (paperB(x, y) - 0.5) * 0.24 + (paperC(x, y) - 0.5) * 0.08, 1] },
  { id: 'canvas', name: 'Canvas', en: 'Canvas', w: 128, h: 128, gen: (x, y) => { const over = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0; const t = Math.sin((((over ? y : x) % 8) + 0.5) * (Math.PI / 8)); return [0.32 + 0.3 * t + (weave(x, y) - 0.5) * 0.16, 1]; } },
];

export function builtinPattern(id: string): PatternRef {
  const p = BUILTIN_PATTERNS.find((x) => x.id === id) ?? BUILTIN_PATTERNS[0];
  return { id: p.id, name: p.name, w: 0, h: 0, data: '' };
}

export function patternPixels(ref: PatternRef): PatternPixels {
  if (ref.data) {
    const bin = atob(ref.data);
    const px = new Uint8Array(ref.w * ref.h * 4);
    for (let i = 0; i < Math.min(px.length, bin.length); i++) px[i] = bin.charCodeAt(i);
    return { w: ref.w, h: ref.h, px };
  }
  const g = BUILTIN_PATTERNS.find((x) => x.id === ref.id) ?? BUILTIN_PATTERNS[0];
  const px = new Uint8Array(g.w * g.h * 4);
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x++) {
      const [v, a] = g.gen(x, y);
      const i = (y * g.w + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = Math.round(Math.min(1, Math.max(0, v)) * 255);
      px[i + 3] = Math.round(a * 255);
    }
  return { w: g.w, h: g.h, px };
}

export function patternRef(name: string, p: PatternPixels): PatternRef {
  let bin = '';
  for (let i = 0; i < p.px.length; i += 8192) bin += String.fromCharCode(...p.px.subarray(i, i + 8192));
  return { id: 'own-' + Math.random().toString(36).slice(2, 10), name, w: p.w, h: p.h, data: btoa(bin) };
}
