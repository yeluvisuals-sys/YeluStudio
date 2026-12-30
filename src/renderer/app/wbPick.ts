// Pipet voor de witbalans in het RAW-venster (White Balance Selector).
import { decode } from '../../core/color';
import { fromHalf } from '../../core/half';
import { solveNeutral } from '../../core/neutral';
import { RAW_DEFAULTS, type RawSettings } from '../../shared/api';

const api = () => window.yelu;

/** u en v: de aangeklikte plek in de voorvertoning, 0…1. null = de plek is te licht of te donker om iets te meten. */
export async function neutralAt(path: string, s: RawSettings, temperature: number, tint: number, u: number, v: number) {
  const base: RawSettings = { ...RAW_DEFAULTS, geometry: s.geometry };
  let bad = false;
  const look = async (t: number, k: number): Promise<[number, number, number]> => {
    const r = await api().rawRender(path, { ...base, temperature: Math.round(t), tint: Math.round(k * 10) / 10 }, 'srgb', 700);
    const px = new Uint16Array(r.pixels), x = Math.floor(u * r.w), y = Math.floor(v * r.h), sum = [0, 0, 0];
    let n = 0;
    for (let j = Math.max(0, y - 2); j <= Math.min(r.h - 1, y + 2); j++)
      for (let i = Math.max(0, x - 2); i <= Math.min(r.w - 1, x + 2); i++, n++) for (let c = 0; c < 3; c++) sum[c] += fromHalf(px[(j * r.w + i) * 4 + c]);
    const c = sum.map((q) => q / n);
    if (Math.max(...c) > 0.985 || Math.max(...c) < 0.02) bad = true;
    return c.map((q) => decode({ kind: 'srgb' }, q)) as [number, number, number];
  };
  const first = await look(temperature, tint);
  if (bad) return null;
  let used = false;
  return solveNeutral((t, k) => (used ? look(t, k) : ((used = true), Promise.resolve(first))), temperature, tint);
}
