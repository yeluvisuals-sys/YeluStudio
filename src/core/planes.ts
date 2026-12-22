// Rekenen op kleine beelden met één waarde per pixel: vervagen, verkleinen, vergroten.

/** Vervaagt met drie keer een blokgemiddelde (vrijwel gelijk aan gaussiaans). */
export function blurPlane(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  let a = Float32Array.from(src);
  if (sigma < 0.3) return a;
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let b = new Float32Array(a.length);
  const pass = (from: Float32Array, to: Float32Array, n: number, lines: number, step: number, next: number) => {
    const k = 1 / (2 * r + 1);
    for (let l = 0; l < lines; l++) {
      const o = l * next;
      let s = 0;
      for (let i = -r; i <= r; i++) s += from[o + Math.min(n - 1, Math.max(0, i)) * step];
      for (let i = 0; i < n; i++) {
        to[o + i * step] = s * k;
        s += from[o + Math.min(n - 1, i + r + 1) * step] - from[o + Math.max(0, i - r) * step];
      }
    }
  };
  for (let i = 0; i < 3; i++) {
    pass(a, b, w, h, 1, w);
    pass(b, a, h, w, w, 1);
  }
  b = a;
  return b;
}

/** Waarde op een plek tussen de pixels (bilineair, randen herhaald). */
export function at(p: Float32Array, w: number, h: number, x: number, y: number): number {
  const fx = Math.min(w - 1, Math.max(0, x)), fy = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
  return (p[y0 * w + x0] * (1 - tx) + p[y0 * w + x1] * tx) * (1 - ty) + (p[y1 * w + x0] * (1 - tx) + p[y1 * w + x1] * tx) * ty;
}

/** Groeit (r > 0) of krimpt (r < 0) een aan/uit-masker met een vierkant van 2r+1. */
export function growMask(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const n = Math.abs(r), want = r > 0 ? 1 : 0;
  if (!n) return m;
  const line = (src: Uint8Array, len: number, lines: number, step: number, next: number) => {
    const out = Uint8Array.from(src);
    for (let l = 0; l < lines; l++) {
      let last = -1e9;
      for (let i = 0; i < len; i++) {
        const q = l * next + i * step;
        if (src[q] === want) last = i;
        if (i - last <= n) out[q] = want;
      }
      last = 1e9;
      for (let i = len - 1; i >= 0; i--) {
        const q = l * next + i * step;
        if (src[q] === want) last = i;
        if (last - i <= n) out[q] = want;
      }
    }
    return out;
  };
  return line(line(m, w, h, 1, w), h, w, w, 1);
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Vak rond alles wat aan staat (x1, y1 niet meegerekend), of null. */
export function boxOf(m: Uint8Array, w: number, h: number): Box | null {
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) {
    if (x < x0) x0 = x;
    if (x >= x1) x1 = x + 1;
    if (y < y0) y0 = y;
    y1 = y + 1;
  }
  return x1 ? { x0, y0, x1, y1 } : null;
}

export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const fromLinear = (v: number) => (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** Waargenomen helderheid (CIE L, 0..100) van een kleur zoals ze bewaard wordt. */
export function lightness(r: number, g: number, b: number): number {
  const y = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
}
