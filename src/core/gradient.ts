// Verlopen met kleurpunten: gedeeld door het verloopgereedschap, de verlooptoewijzing, de verloopvulling en de laagstijlen.
export interface GradientStop {
  /** plaats 0..1 */
  pos: number;
  /** kleur in sRGB */
  hex: string;
  /** dekking 0..1 */
  alpha: number;
  /** alleen een kleurpunt ('c') of alleen een dekkingspunt ('o'); ontbreekt = allebei */
  k?: 'c' | 'o';
  /** waar de overgang naar het volgende punt halverwege is (0..1); ontbreekt = 0,5 */
  mid?: number;
}

/** Een verloop met naam, zoals in de bibliotheek. */
export interface GradientDef {
  name: string;
  stops: GradientStop[];
  /** vloeiendheid 0..1; ontbreekt = 0 (rechte overgangen) */
  smooth?: number;
}

/** Aantal stappen in de kleurentabel van een verloop. */
export const RAMP_N = 1024;

type Knot = { pos: number; mid: number; v: number[] };

/** De waarde tussen de punten op plaats t (punten op volgorde). */
function sampler(s: Knot[], smooth: number): (t: number, out: number[]) => void {
  const n = s.length;
  let k = 0;
  const slope = (i: number, j: number) => {
    // helling in een punt: het gemiddelde van beide kanten, nul in een top of dal (dan schiet niets door)
    const a = i > 0 ? (s[i].v[j] - s[i - 1].v[j]) / Math.max(1e-6, s[i].pos - s[i - 1].pos) : null;
    const b = i < n - 1 ? (s[i + 1].v[j] - s[i].v[j]) / Math.max(1e-6, s[i + 1].pos - s[i].pos) : null;
    if (a === null || b === null) return a ?? b ?? 0;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  return (t, out) => {
    if (k > 0 && t < s[k].pos) k = 0;
    while (k < n - 2 && t > s[k + 1].pos) k++;
    const p = s[k], q = s[Math.min(k + 1, n - 1)], h = Math.max(1e-6, q.pos - p.pos);
    let f = Math.min(1, Math.max(0, (t - p.pos) / h));
    const m = p.mid;
    if (m !== 0.5) f = f < m ? (0.5 * f) / m : 0.5 + (0.5 * (f - m)) / (1 - m);
    for (let j = 0; j < p.v.length; j++) {
      let v = p.v[j] * (1 - f) + q.v[j] * f;
      if (smooth > 0 && n > 2 && q !== p) {
        const f2 = f * f, f3 = f2 * f;
        const c = (2 * f3 - 3 * f2 + 1) * p.v[j] + (f3 - 2 * f2 + f) * h * slope(k, j) + (3 * f2 - 2 * f3) * q.v[j] + (f3 - f2) * h * slope(k + 1, j);
        v += (c - v) * smooth;
      }
      out[j] = v;
    }
  };
}

const knots = (stops: GradientStop[], v: (s: GradientStop) => number[]): Knot[] =>
  stops.map((s) => ({ pos: s.pos, mid: Math.min(0.95, Math.max(0.05, s.mid ?? 0.5)), v: v(s) })).sort((a, b) => a.pos - b.pos);

/** Staan kleur en dekking los van elkaar? */
export const isSplit = (stops: GradientStop[]) => stops.some((s) => s.k);

/**
 * De kleuren van een verloop als tabel van `n` stappen (RGBA, rechte alfa). `color` zet een hexkleur om
 * naar de werkruimte. Punten met kleur én dekking mengen voorvermenigvuldigd, zodat een doorzichtig punt
 * geen vuile rand geeft.
 */
export function gradientRamp(stops: GradientStop[], color: (hex: string) => [number, number, number], reverse = false, n = RAMP_N, smooth = 0): Float32Array {
  const out = new Float32Array(n * 4);
  const put = (i: number, r: number, g: number, b: number, a: number) => {
    const o = (reverse ? n - 1 - i : i) * 4;
    out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
  };
  if (isSplit(stops)) {
    const cs = knots(stops.filter((s) => s.k !== 'o'), (s) => color(s.hex)), os = knots(stops.filter((s) => s.k !== 'c'), (s) => [s.alpha]);
    const c = sampler(cs.length ? cs : [{ pos: 0, mid: 0.5, v: [0, 0, 0] }], smooth), a = sampler(os.length ? os : [{ pos: 0, mid: 0.5, v: [1] }], smooth);
    const cv = [0, 0, 0], av = [1];
    for (let i = 0; i < n; i++) {
      c(i / (n - 1), cv);
      a(i / (n - 1), av);
      put(i, cv[0], cv[1], cv[2], av[0]);
    }
    return out;
  }
  const at = sampler(knots(stops, (s) => {
    const c = color(s.hex), a = s.alpha;
    return [c[0] * a, c[1] * a, c[2] * a, a, c[0], c[1], c[2]];
  }), smooth);
  const v = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    at(i / (n - 1), v);
    const a = v[3];
    if (a > 1e-6) put(i, v[0] / a, v[1] / a, v[2] / a, a);
    else put(i, v[4], v[5], v[6], a);
  }
  return out;
}

/** Losse kleurpunten en dekkingspunten, zoals de verloopeditor ze toont. */
export function splitStops(stops: GradientStop[]): { colors: GradientStop[]; alphas: GradientStop[] } {
  const by = (a: GradientStop, b: GradientStop) => a.pos - b.pos;
  if (isSplit(stops)) return { colors: stops.filter((s) => s.k !== 'o').sort(by), alphas: stops.filter((s) => s.k !== 'c').sort(by) };
  const s = [...stops].sort(by);
  // overal dekkend: twee dekkingspunten aan de uiteinden volstaan
  const solid = s.every((x) => x.alpha >= 0.9995);
  return {
    colors: s.map((x) => ({ ...x, alpha: 1, k: 'c' as const })),
    alphas: solid ? [0, 1].map((pos) => ({ pos, hex: '#000000', alpha: 1, k: 'o' as const })) : s.map((x) => ({ ...x, k: 'o' as const })),
  };
}

/** Terug naar één lijst; overal dekkend wordt een gewone lijst kleurpunten. */
export function joinStops(colors: GradientStop[], alphas: GradientStop[]): GradientStop[] {
  if (alphas.every((x) => x.alpha >= 0.9995)) return colors.map(({ k: _k, ...x }) => ({ ...x, alpha: 1 }));
  return [...colors.map((x) => ({ ...x, alpha: 1, k: 'c' as const })), ...alphas.map((x) => ({ ...x, hex: '#000000', k: 'o' as const }))].sort((a, b) => a.pos - b.pos);
}

/** Hoogstens `max` gewone punten die er zo goed als hetzelfde uitzien (voor het verloopgereedschap). */
export function plainStops(stops: GradientStop[], max: number, smooth = 0): GradientStop[] {
  if (!isSplit(stops) && !smooth && stops.length <= max && stops.every((s) => (s.mid ?? 0.5) === 0.5)) return stops;
  const at = [...new Set([0, 1, ...stops.map((s) => s.pos)])].sort((a, b) => a - b);
  while (at.length < max) {
    // het grootste gat halveren
    let k = 0;
    for (let i = 1; i < at.length - 1; i++) if (at[i + 1] - at[i] > at[k + 1] - at[k]) k = i;
    if (at[k + 1] - at[k] < 0.02) break;
    at.splice(k + 1, 0, (at[k] + at[k + 1]) / 2);
  }
  const pick = at.length <= max ? at : Array.from({ length: max }, (_, i) => at[Math.round((i * (at.length - 1)) / (max - 1))]);
  return pick.map((pos) => ({ pos, ...gradientAt(stops, pos, smooth) }));
}

const parse = (hex: string): [number, number, number] => {
  const v = parseInt(hex.replace('#', '').slice(0, 6), 16) || 0;
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};
const two = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

/** Hetzelfde verloop voor de opmaak (CSS), met middelpunten en vloeiendheid erin verrekend. */
export function gradientCss(stops: GradientStop[], angle = 90, reverse = false, smooth = 0): string {
  const n = 33, r = gradientRamp(stops, parse, reverse, n, smooth);
  // de punten zelf erbij, zodat harde overgangen scherp blijven
  const parts: { p: number; c: string }[] = [];
  const fine = gradientRamp(stops, parse, reverse, 1001, smooth);
  const at = (i: number, a: Float32Array) => `#${two(a[i * 4])}${two(a[i * 4 + 1])}${two(a[i * 4 + 2])}${two(a[i * 4 + 3])}`;
  for (let i = 0; i < n; i++) parts.push({ p: i / (n - 1), c: at(i, r) });
  for (const s of stops) {
    const p = reverse ? 1 - s.pos : s.pos, i = Math.round(p * 1000);
    for (const j of [Math.max(0, i - 1), i, Math.min(1000, i + 1)]) parts.push({ p: j / 1000, c: at(j, fine) });
  }
  parts.sort((a, b) => a.p - b.p);
  return `linear-gradient(${angle}deg, ${parts.map((x) => `${x.c} ${(x.p * 100).toFixed(1)}%`).join(', ')})`;
}

/** Kleur van het verloop op plaats t, als hexkleur, plus de dekking (voor een nieuw punt). */
export function gradientAt(stops: GradientStop[], t: number, smooth = 0): { hex: string; alpha: number } {
  const n = 1001, r = gradientRamp(stops, parse, false, n, smooth), i = Math.round(Math.min(1, Math.max(0, t)) * (n - 1)) * 4;
  return { hex: `#${two(r[i])}${two(r[i + 1])}${two(r[i + 2])}`, alpha: r[i + 3] };
}

/** Een ruisverloop (Noise): elke kleur schommelt willekeurig, hoe ruwer hoe grilliger. Wordt gewone kleurpunten. */
export function noiseGradient(seed: number, rough: number, opts: { min?: [number, number, number]; max?: [number, number, number]; alpha?: boolean } = {}): GradientStop[] {
  let s = seed | 0 || 1;
  const rnd = () => {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    s ^= s >>> 12;
    return (s >>> 0) / 4294967296;
  };
  const n = Math.round(6 + rough * 42), lo = opts.min ?? [0, 0, 0], hi = opts.max ?? [1, 1, 1];
  const v = [rnd(), rnd(), rnd()];
  const stops: GradientStop[] = [];
  for (let i = 0; i < n; i++) {
    const step = 0.25 + 0.75 * rough;
    for (let j = 0; j < 3; j++) v[j] = Math.min(1, Math.max(0, v[j] + (rnd() - 0.5) * 2 * step));
    stops.push({ pos: i / (n - 1), hex: `#${v.map((x, j) => two(lo[j] + (hi[j] - lo[j]) * x)).join('')}`, alpha: opts.alpha ? rnd() : 1 });
  }
  return stops;
}
