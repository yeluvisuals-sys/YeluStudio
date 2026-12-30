import { expect, test } from 'vitest';
import { adjustmentsFor, rawWith, toneCurve } from './promptApply';
import { adjustFn } from './adjust';
import { RAW_DEFAULTS } from '../shared/api';
import type { PromptStep } from './promptPlan';

const run = (s: PromptStep, c: [number, number, number]) => adjustmentsFor(s).reduce((v, a) => adjustFn(a.adjust, 'srgb')(v), c);
const licht = { soort: 'licht', waar: 'alles', belichting: 0, contrast: 0, hooglichten: 0, schaduwen: 0, witten: 0, zwarten: 0 } as const;

test('tooncurve stijgt altijd, ook bij uitersten', () => {
  for (const c of [-100, 100]) for (const h of [-100, 100]) for (const s of [-100, 100]) for (const w of [-100, 100]) {
    const p = toneCurve({ contrast: c, hooglichten: h, schaduwen: s, witten: w, zwarten: -w });
    for (let i = 1; i < p.length; i++) expect(p[i][1] > p[i - 1][1] && p[i][0] > p[i - 1][0]).toBe(true);
  }
});
test('lagen doen wat de stap zegt', () => {
  expect(run({ ...licht, schaduwen: 50 }, [0.2, 0.2, 0.2])[0]).toBeGreaterThan(0.22);
  expect(run({ ...licht, belichting: -1 }, [0.5, 0.5, 0.5])[0]).toBeLessThan(0.4);
  const w = run({ soort: 'kleur', waar: 'alles', temperatuur: 40, tint: 0, verzadiging: 0 }, [0.5, 0.5, 0.5]);
  expect(w[0]).toBeGreaterThan(w[2] + 0.05);
  const b = run({ soort: 'kleurband', waar: 'alles', kleur: 'blauw', kleurtoon: 0, verzadiging: 0, helderheid: -50 }, [0.2, 0.2, 0.8]);
  expect(b[2]).toBeLessThan(0.75);
  expect(run({ soort: 'effect', scherpte: 0, helderheid: 0, nevel: 50, korrel: 0, vignet: 0 }, [0.2, 0.2, 0.2])[0]).toBeLessThan(0.18);
});
test('RAW: telt op bij wat er staat en laat de basis met rust', () => {
  const base = { ...RAW_DEFAULTS, exposure: 0.5, hslSat: [...RAW_DEFAULTS.hslSat] };
  const steps: PromptStep[] = [{ ...licht, belichting: 0.6, schaduwen: 40 }, { soort: 'kleur', waar: 'alles', temperatuur: 30, tint: 0, verzadiging: 0 }, { soort: 'kleurband', waar: 'alles', kleur: 'blauw', kleurtoon: 0, verzadiging: 35, helderheid: 0 }];
  const r = rawWith(base, steps, { temperature: 5500, tint: 4 });
  expect(r.exposure).toBeCloseTo(1.1);
  expect(r.shadows).toBe(40);
  expect(r.temperature).toBeGreaterThan(6000);
  expect(r.tint).toBe(4);
  expect(r.hslSat[5]).toBe(35);
  expect(base.hslSat[5]).toBe(0);
});
