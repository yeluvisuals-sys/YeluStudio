// Witbalans uit één plek die grijs hoort te zijn: zoek de temperatuur en tint waarbij rood, groen en blauw gelijk uitkomen.
type RGB = [number, number, number];

/** `look` geeft de lineaire kleur van de plek bij een temperatuur en tint. */
export async function solveNeutral(look: (temperature: number, tint: number) => Promise<RGB>, temperature: number, tint: number) {
  // rekenen in mired: daar is een stap overal ongeveer even groot
  let u = [1e4 / temperature, tint / 100];
  const lim = (v: number[]) => [Math.min(1e4 / 2000, Math.max(1e4 / 12000, v[0])), Math.min(1.5, Math.max(-1.5, v[1]))];
  const at = async (v: number[]) => {
    const c = (await look(1e4 / v[0], v[1] * 100)).map((q) => Math.max(q, 1e-5));
    return [Math.log(c[0] / c[1]), Math.log(c[2] / c[1])];
  };
  u = lim(u);
  let f = await at(u);
  const h0 = u[0] > 3 ? -0.2 : 0.2, h1 = u[1] > 0 ? -0.15 : 0.15;
  const a = await at([u[0] + h0, u[1]]), b = await at([u[0], u[1] + h1]);
  let J = [(a[0] - f[0]) / h0, (b[0] - f[0]) / h1, (a[1] - f[1]) / h0, (b[1] - f[1]) / h1];
  let best = { u, e: Math.hypot(...f) };
  for (let i = 0; i < 6 && best.e > 0.004; i++) {
    const det = J[0] * J[3] - J[1] * J[2];
    if (Math.abs(det) < 1e-9) break;
    const n = lim([u[0] - (J[3] * f[0] - J[1] * f[1]) / det, u[1] - (J[0] * f[1] - J[2] * f[0]) / det]);
    const s = [n[0] - u[0], n[1] - u[1]], ss = s[0] * s[0] + s[1] * s[1];
    if (ss < 1e-8) break;
    const g = await at(n);
    // Broyden: de helling bijstellen met wat er echt gebeurde
    const r = [g[0] - f[0] - (J[0] * s[0] + J[1] * s[1]), g[1] - f[1] - (J[2] * s[0] + J[3] * s[1])];
    J = [J[0] + (r[0] * s[0]) / ss, J[1] + (r[0] * s[1]) / ss, J[2] + (r[1] * s[0]) / ss, J[3] + (r[1] * s[1]) / ss];
    u = n;
    f = g;
    const e = Math.hypot(...f);
    if (e < best.e) best = { u, e };
  }
  return { temperature: Math.round(1e4 / best.u[0] / 10) * 10, tint: Math.round(best.u[1] * 100), error: best.e };
}
