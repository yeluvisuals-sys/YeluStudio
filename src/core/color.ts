// Kleurruimtes: dezelfde definities als in de beeldmotor (engine/src/color.rs).
// Gebruikt voor de weergave (werkruimte -> scherm) en voor kleurkeuzes.
import type { SpaceId } from '../shared/api';

export type Mat3 = [number, number, number, number, number, number, number, number, number];
type XY = [number, number];

export const D65: XY = [0.3127, 0.329];
export const D50: XY = [0.3457, 0.3585];

export type Trc = { kind: 'srgb' } | { kind: 'gamma'; g: number } | { kind: 'romm' };

export interface SpaceDef {
  id: SpaceId;
  name: string; // Nederlandse weergavenaam
  primaries: [XY, XY, XY];
  white: XY;
  trc: Trc;
}

export const SPACES: Record<SpaceId, SpaceDef> = {
  srgb: { id: 'srgb', name: 'sRGB', primaries: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], white: D65, trc: { kind: 'srgb' } },
  adobergb: {
    id: 'adobergb',
    name: 'Adobe RGB (1998)',
    primaries: [[0.64, 0.33], [0.21, 0.71], [0.15, 0.06]],
    white: D65,
    trc: { kind: 'gamma', g: 563 / 256 },
  },
  displayp3: {
    id: 'displayp3',
    name: 'Display P3',
    primaries: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]],
    white: D65,
    trc: { kind: 'srgb' },
  },
  prophoto: {
    id: 'prophoto',
    name: 'ProPhoto RGB',
    primaries: [[0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001]],
    white: D50,
    trc: { kind: 'romm' },
  },
};

export const SPACE_IDS: SpaceId[] = ['srgb', 'adobergb', 'displayp3', 'prophoto'];

/** Een TRC-code voor de shaders: 0 = sRGB, 1 = gamma, 2 = ROMM. */
export function trcCode(t: Trc): [number, number] {
  if (t.kind === 'srgb') return [0, 2.4];
  if (t.kind === 'gamma') return [1, t.g];
  return [2, 1.8];
}

export function decode(t: Trc, v: number): number {
  const s = Math.sign(v);
  const a = Math.abs(v);
  if (t.kind === 'srgb') return s * (a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4));
  if (t.kind === 'gamma') return s * Math.pow(a, t.g);
  return s * (a < 1 / 32 ? a / 16 : Math.pow(a, 1.8));
}

export function encode(t: Trc, v: number): number {
  const s = Math.sign(v);
  const a = Math.abs(v);
  if (t.kind === 'srgb') return s * (a <= 0.0031308 ? a * 12.92 : 1.055 * Math.pow(a, 1 / 2.4) - 0.055);
  if (t.kind === 'gamma') return s * Math.pow(a, 1 / t.g);
  return s * (a < 1 / 512 ? a * 16 : Math.pow(a, 1 / 1.8));
}

export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}

export function apply(m: Mat3, v: [number, number, number]): [number, number, number] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function inv(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

function xyz(xy: XY): [number, number, number] {
  return [xy[0] / xy[1], 1, (1 - xy[0] - xy[1]) / xy[1]];
}

/** Lineaire RGB -> XYZ, met het eigen witpunt van de ruimte. */
export function rgbToXyz(s: SpaceDef): Mat3 {
  const [r, g, b] = s.primaries.map(xyz);
  const P: Mat3 = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
  const S = apply(inv(P), xyz(s.white));
  return [P[0] * S[0], P[1] * S[1], P[2] * S[2], P[3] * S[0], P[4] * S[1], P[5] * S[2], P[6] * S[0], P[7] * S[1], P[8] * S[2]];
}

const BRADFORD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];

export function adapt(from: XY, to: XY): Mat3 {
  if (from[0] === to[0] && from[1] === to[1]) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const s = apply(BRADFORD, xyz(from));
  const d = apply(BRADFORD, xyz(to));
  const D: Mat3 = [d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]];
  return mul(inv(BRADFORD), mul(D, BRADFORD));
}

/** Matrix van lineaire `from`-RGB naar lineaire `to`-RGB (relatief colorimetrisch, Bradford). */
const matrices = new Map<string, Mat3>();
export function linearMatrix(from: SpaceId, to: SpaceId): Mat3 {
  const key = `${from}>${to}`;
  let m = matrices.get(key);
  if (!m) {
    const a = SPACES[from];
    const b = SPACES[to];
    m = mul(inv(rgbToXyz(b)), mul(adapt(a.white, b.white), rgbToXyz(a)));
    matrices.set(key, m);
  }
  return m;
}

export function convertColor(rgb: [number, number, number], from: SpaceId, to: SpaceId): [number, number, number] {
  if (from === to) return [...rgb];
  const a = SPACES[from].trc;
  const b = SPACES[to].trc;
  const lin = apply(linearMatrix(from, to), [decode(a, rgb[0]), decode(a, rgb[1]), decode(a, rgb[2])]);
  return [encode(b, lin[0]), encode(b, lin[1]), encode(b, lin[2])];
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export function rgbToHex(rgb: [number, number, number]): string {
  return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}
