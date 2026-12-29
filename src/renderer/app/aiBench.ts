// Meet één keer op deze computer of AI op de videokaart (DirectML) sneller is dan op de processor, met de twee
// meegeleverde modellen. Alleen bij duidelijke winst én hetzelfde resultaat gaat de videokaart aan.
import { fromHalf, toHalf } from '../../core/half';
import type { AiGpuTest, Prefs } from '../../shared/api';
import { setUi, ui } from './store';

declare const __APP_VERSION__: string;

const op = (o: 'ai_config' | 'ai_denoise', p: Record<string, unknown>, b = new ArrayBuffer(0)) => window.yelu.engineOp(o, p, b);
export const MIN_GAIN = 1.3;

/** Besluit uit de metingen (milliseconden; gpu null = werkte niet). */
export const gpuWins = (cpu: number, gpu: number | null, diff: number) => gpu !== null && diff < 0.02 && cpu / gpu >= MIN_GAIN;

async function measureGpu(): Promise<AiGpuTest> {
  const version = __APP_VERSION__;
  const model = (await window.yelu.aiModels()).find((m) => m.id === 'scunet')!;
  const n = 256, px = new Uint16Array(n * n * 4);
  for (let y = 0, o = 0; y < n; y++)
    for (let x = 0; x < n; x++, o += 4) {
      const v = 0.5 + 0.3 * Math.sin(x / 9) * Math.cos(y / 13) + 0.08 * (((x * 7919 + y * 104729) % 101) / 101 - 0.5);
      px[o] = toHalf(v);
      px[o + 1] = toHalf(v * 0.9);
      px[o + 2] = toHalf(v * 0.7);
      px[o + 3] = toHalf(1);
    }
  const time = async (gpu: boolean) => {
    await op('ai_config', { gpu });
    let ms = Infinity, out = new Uint16Array(0);
    // de eerste keer telt het openen van het model mee: die niet meetellen
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      out = new Uint16Array(await op('ai_denoise', { w: n, h: n, model: model.dir }, px.slice().buffer));
      if (i) ms = Math.min(ms, performance.now() - t);
    }
    return { ms, out };
  };
  const cpu = await time(false);
  // loopt de computer hierop vast, dan blijft dit staan en proberen we het niet opnieuw
  await window.yelu.setPrefs({ aiGpuTest: { version, cpu: Math.round(cpu.ms), gpu: null, on: false } });
  const gpu = await time(true).catch(() => null);
  let diff = 0;
  if (gpu) for (let i = 0; i < gpu.out.length; i += 4) diff += Math.abs(fromHalf(gpu.out[i]) - fromHalf(cpu.out[i])) / (n * n);
  if (!Number.isFinite(diff)) diff = 1;
  const on = gpuWins(cpu.ms, gpu?.ms ?? null, diff);
  await op('ai_config', { gpu: on });
  return { version, cpu: Math.round(cpu.ms), gpu: gpu && Math.round(gpu.ms), on };
}

let busy: Promise<void> | null = null;
/** Meet (opnieuw) en bewaart de uitkomst. */
export const runGpuTest = () =>
  (busy ??= (async () => {
    const aiGpuTest = await measureGpu();
    setUi({ prefs: await window.yelu.setPrefs({ aiGpuTest }) });
    // de proefmodellen niet laten staan: samen ruim 800 MB
    await window.yelu.engineOp('ai_unload', {}, new ArrayBuffer(0)).catch(() => undefined);
  })().finally(() => (busy = null)));

export const wantsGpu = (p: Prefs) => (p.aiGpuMode ?? 'auto') === 'on' || ((p.aiGpuMode ?? 'auto') === 'auto' && !!p.aiGpuTest?.on);
export const setGpu = (p: Prefs) => op('ai_config', { gpu: wantsGpu(p) }).then(() => undefined, () => undefined);

/** Zo lang moet je niets gedaan hebben: de meting houdt de beeldmotor telkens tot 3 seconden bezig. */
export const IDLE_MS = 60_000;
/** Hoe lang nog wachten (0 = meten mag), gegeven wanneer er het laatst iets gebeurde. */
export const waitForIdle = (now: number, last: number, bezig: boolean) => (bezig ? IDLE_MS : Math.max(0, last + IDLE_MS - now));

/** Bij het opstarten: de keuze toepassen, en als er nog niet gemeten is dat doen als je even niets doet. */
export function startGpuChoice(p: Prefs) {
  if (wantsGpu(p)) void setGpu(p);
  if ((p.aiGpuMode ?? 'auto') !== 'auto' || p.aiGpuTest?.version === __APP_VERSION__ || !navigator.userAgent.includes('Windows')) return;
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'];
  let last = performance.now();
  const seen = () => void (last = performance.now());
  events.forEach((e) => window.addEventListener(e, seen, { capture: true, passive: true }));
  const check = () => {
    const ms = waitForIdle(performance.now(), last, !!ui().task || !!ui().dialog);
    if (ms > 0) return void setTimeout(check, ms);
    events.forEach((e) => window.removeEventListener(e, seen, { capture: true }));
    void runGpuTest().catch(() => undefined);
  };
  check();
}
