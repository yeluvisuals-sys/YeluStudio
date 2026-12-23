// Verlopen met kleurpunten: gedeeld door het verloopgereedschap, de verlooptoewijzing en de verloopvulling.
export interface GradientStop {
  /** plaats 0..1 */
  pos: number;
  /** kleur in sRGB */
  hex: string;
  /** dekking 0..1 */
  alpha: number;
}

/** Aantal stappen in de kleurentabel van een verloop. */
export const RAMP_N = 1024;

/**
 * De kleuren van een verloop als tabel van `n` stappen (RGBA, rechte alfa). `color` zet een hexkleur om
 * naar de werkruimte. Mengt voorvermenigvuldigd, zodat een doorzichtig punt geen vuile rand geeft.
 */
export function gradientRamp(stops: GradientStop[], color: (hex: string) => [number, number, number], reverse = false, n = RAMP_N): Float32Array {
  const s = [...stops].sort((a, b) => a.pos - b.pos).map((x) => ({ pos: x.pos, a: x.alpha, c: color(x.hex) }));
  const out = new Float32Array(n * 4);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    while (k < s.length - 2 && t > s[k + 1].pos) k++;
    const p = s[k], q = s[Math.min(k + 1, s.length - 1)];
    const f = Math.min(1, Math.max(0, (t - p.pos) / Math.max(1e-6, q.pos - p.pos)));
    const a = p.a * (1 - f) + q.a * f;
    const o = (reverse ? n - 1 - i : i) * 4;
    for (let j = 0; j < 3; j++) out[o + j] = a > 1e-6 ? (p.c[j] * p.a * (1 - f) + q.c[j] * q.a * f) / a : p.c[j] * (1 - f) + q.c[j] * f;
    out[o + 3] = a;
  }
  return out;
}
