// Omzetting tussen 32-bit en 16-bit (half) float, zoals de tegels die bewaren.
const f = new Float32Array(1);
const i32 = new Uint32Array(f.buffer);

/** float -> half (bits), afgerond naar dichtstbijzijnde. */
export function toHalf(v: number): number {
  f[0] = v;
  const i = i32[0];
  const s = (i >> 16) & 0x8000;
  let e = ((i >> 23) & 0xff) - 127 + 15;
  let m = i & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return s;
    m = (m | 0x800000) >> (1 - e);
    if (m & 0x1000) m += 0x2000;
    return s | (m >> 13);
  }
  if (e >= 31) return s | 0x7c00;
  m += 0x1000;
  if (m & 0x800000) {
    m = 0;
    e++;
    if (e >= 31) return s | 0x7c00;
  }
  return s | (e << 10) | (m >> 13);
}

/** half (bits) -> float */
export function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

export function toHalfArray(src: ArrayLike<number>): Uint16Array {
  const out = new Uint16Array(src.length);
  for (let k = 0; k < src.length; k++) out[k] = toHalf(src[k]);
  return out;
}
