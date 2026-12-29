// Snellere AI: op een rustig moment meet een apart proces per model welke rekenmotor hier het snelst is (videokaart of
// processor) en hetzelfde beeld geeft. Daarna gebruikt de beeldmotor die vanzelf.
import type { AiMotor, Prefs } from '../../shared/api';
import { ui } from './store';

/** Zo lang moet je niets gedaan hebben voor er gemeten wordt. */
export const IDLE_MS = 60_000;
/** Hoe lang nog wachten (0 = meten mag), gegeven wanneer er het laatst iets gebeurde. */
export const waitForIdle = (now: number, last: number, bezig: boolean) => (bezig ? IDLE_MS : Math.max(0, last + IDLE_MS - now));

let busy: Promise<number> | null = null;
/** Eén model meten. Loopt dat mis, dan blijft de gewone motor voor dat model in gebruik. */
const one = () => (busy ??= window.yelu.aiPrepare().catch(() => 1).finally(() => (busy = null)));

/** Alles nu meten (knop in Voorkeuren). */
export async function prepareAll(step: (left: number) => void) {
  for (let i = 0; i < 60; i++) {
    const left = await one();
    step(left);
    if (!left) return;
  }
}

/** Samenvatting voor Voorkeuren. */
export function summary(list: AiMotor[]): string {
  const done = list.filter((m) => m.tried);
  if (!done.length) return 'YeluStudio meet op een rustig moment welke rekenmotor het snelst is.';
  const gain = done.flatMap((m) => {
    const a = m.tried!.ort?.ms, b = m.engine && m.engine !== 'ort' ? m.tried![m.engine]?.ms : undefined;
    return a && b ? [a / b] : [];
  });
  const nl = (v: number) => v.toLocaleString('nl-BE', { maximumFractionDigits: 1 });
  const wait = list.length - done.length;
  const rest = wait ? ` Nog te meten: ${wait}.` : '';
  if (!gain.length) return `Gemeten: de gewone motor is hier het snelst.${rest}`;
  const lo = nl(Math.min(...gain)), hi = nl(Math.max(...gain));
  return `Gemeten: ${gain.length} van ${done.length} berekeningen lopen ${lo === hi ? lo : `${lo} tot ${hi}`} keer sneller.${rest}`;
}

/** Bij het opstarten: telkens als je even niets doet één model meten, tot alles gemeten is. */
export function startAiPrepare(p: Prefs) {
  if (p.aiGpuMode === 'off' || !navigator.userAgent.includes('Windows')) return;
  let last = performance.now();
  const seen = () => void (last = performance.now());
  ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach((e) => window.addEventListener(e, seen, { capture: true, passive: true }));
  const check = async () => {
    const ms = waitForIdle(performance.now(), last, !!ui().task || !!ui().dialog);
    if (ms > 0) return void setTimeout(check, ms);
    if (ui().prefs.aiGpuMode === 'off') return void setTimeout(check, 10 * IDLE_MS);
    const left = await one();
    // later kan er een model bij komen (nieuwe download, andere fotomaat)
    setTimeout(check, left ? 1000 : 10 * IDLE_MS);
  };
  void check();
}
