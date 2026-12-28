// Welke filters de videokaart zelf kan berekenen, en met welke getallen. De formules zijn die van de
// beeldmotor (photocraft-algo), zodat het resultaat hetzelfde blijft; wat hier niet past, gaat naar de motor.

/** Na het vervagen met het origineel mengen (verscherpen, hoogdoorlaat). */
export type SharpenMix = { op: 'unsharp' | 'smart' | 'highPass'; amount: number; t: number };
/** `boxes` = breedtes (oneven) van opeenvolgende gemiddelden; `kernel` = gewichten van één doorgang. */
export type BlurSpec = ({ boxes: number[] } | { kernel: number[] }) & { mix?: SharpenMix };
/** Elke pixel is een gemiddelde van punten eromheen: langs een boog, een straal of een lijn, of in een vierkant. */
export type GatherSpec =
  | { kind: 'radial'; spin: boolean; extent: number; max: number; cx: number; cy: number }
  | { kind: 'motion'; dx: number; dy: number; steps: number }
  | { kind: 'surface'; r: number; t: number };

/** Meer gewichten dan dit gaat in de beeldmotor sneller. */
const MAX_TAPS = 131;
/** Grootste straal van Oppervlak vervagen op de videokaart: daarboven telt hij te veel pixels. */
export const MAX_SURFACE = 40;

export function gaussKernel(sigma: number): number[] {
  if (sigma < 0.05) return [1];
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const s = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / s);
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

export function sharpenSpec(p: Record<string, unknown>): BlurSpec | null {
  const radius = num(p.radius), amount = num(p.amount) / 100;
  if (!(radius >= 0 && Math.ceil(radius * 3) * 2 + 1 <= MAX_TAPS)) return null;
  const kernel = gaussKernel(radius);
  if (p.filter === 'highPass') return { kernel, mix: { op: 'highPass', amount: 0, t: 0 } };
  const t = p.filter === 'unsharpMask' ? num(p.threshold) / 255 : Math.min(1, Math.max(0, num(p.reduceNoise) / 100));
  if (Number.isNaN(amount) || Number.isNaN(t)) return null;
  if (p.filter === 'unsharpMask') return { kernel, mix: { op: 'unsharp', amount, t } };
  return p.filter === 'smartSharpen' ? { kernel, mix: { op: 'smart', amount, t } } : null;
}

export function gatherSpec(p: Record<string, unknown>): GatherSpec | null {
  if (p.filter === 'radialBlur') {
    const amount = Math.min(100, Math.max(0, num(p.amount))), cx = num(p.centerX), cy = num(p.centerY);
    const max = p.quality === 'good' ? 256 : p.quality === 'draft' ? 64 : 0;
    if (!max || [amount, cx, cy].some(Number.isNaN) || (p.method !== 'spin' && p.method !== 'zoom')) return null;
    const spin = p.method === 'spin';
    return { kind: 'radial', spin, extent: spin ? (amount * Math.PI) / 180 : amount / 200, max, cx, cy };
  }
  if (p.filter === 'motionBlur') {
    const d = Math.abs(num(p.distance)), a = (num(p.angle) * Math.PI) / 180;
    if (!(d >= 0.5 && d <= 512) || Number.isNaN(a)) return null;
    return { kind: 'motion', dx: Math.cos(a) * d, dy: -Math.sin(a) * d, steps: Math.ceil(d) };
  }
  if (p.filter === 'surfaceBlur') {
    const r = Math.round(Math.max(0, num(p.radius))), t = (Math.max(1, num(p.threshold)) / 255) * 2.5;
    return r <= MAX_SURFACE && t > 0 ? { kind: 'surface', r, t } : null;
  }
  return null;
}
