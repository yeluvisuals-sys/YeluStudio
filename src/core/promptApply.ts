// Vertaalt stappen van een tekstopdracht naar aanpassingslagen of naar RAW-instellingen (altijd bovenop wat er al staat).
import { defaultAdjustment, type Adjustment, type Pt } from './adjust';
import { BANDS, type PromptStep } from './promptPlan';
import type { RawSettings } from '../shared/api';

type Of<K extends PromptStep['soort']> = Extract<PromptStep, { soort: K }>;
const lim = (v: number, a = -100, b = 100) => Math.max(a, Math.min(b, v));

/** Tooncurve voor contrast, hooglichten, schaduwen, witten en zwarten (elk -100..100), altijd stijgend. */
export function toneCurve(s: Pick<Of<'licht'>, 'contrast' | 'hooglichten' | 'schaduwen' | 'witten' | 'zwarten'>): Pt[] {
  const c = s.contrast / 100, h = s.hooglichten / 100, d = s.schaduwen / 100, w = s.witten / 100, z = s.zwarten / 100;
  const pts: Pt[] = [
    [z < 0 ? -z * 0.08 : 0, z > 0 ? z * 0.08 : 0],
    [0.25, 0.25 + 0.1 * d - 0.08 * c + 0.02 * z],
    [0.5, 0.5],
    [0.75, 0.75 + 0.1 * h + 0.08 * c + 0.02 * w],
    [w > 0 ? 1 - w * 0.08 : 1, w < 0 ? 1 + w * 0.08 : 1],
  ];
  for (let i = 1; i < pts.length; i++) pts[i][1] = Math.min(1, Math.max(pts[i][1], pts[i - 1][1] + 0.01));
  return pts;
}

/** De aanpassingslagen (onderste eerst) voor een stap over licht of kleur. */
export function adjustmentsFor(s: PromptStep): { name: string; adjust: Adjustment }[] {
  const out: { name: string; adjust: Adjustment }[] = [];
  const hsl = () => defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
  if (s.soort === 'licht') {
    if (s.belichting) out.push({ name: 'Belichting', adjust: { type: 'exposure', exposure: s.belichting, offset: 0, gamma: 1 } });
    if (s.contrast || s.hooglichten || s.schaduwen || s.witten || s.zwarten) {
      const a = defaultAdjustment('curves') as Extract<Adjustment, { type: 'curves' }>;
      a.curves.rgb = toneCurve(s);
      out.push({ name: 'Licht en contrast', adjust: a });
    }
  } else if (s.soort === 'kleur') {
    if (s.temperatuur || s.tint) {
      const t = s.temperatuur * 0.6, g = -s.tint * 0.4;
      const mid: [number, number, number] = [lim(t), lim(g), lim(-t)];
      const half = mid.map((v) => Math.round(v / 2)) as [number, number, number];
      out.push({ name: s.temperatuur > 0 ? 'Warmer' : s.temperatuur < 0 ? 'Koeler' : 'Tint', adjust: { type: 'colorBalance', shadows: half, midtones: mid.map(Math.round) as [number, number, number], highlights: [...half], preserveLum: true } });
    }
    if (s.verzadiging) {
      const a = hsl();
      a.master.sat = s.verzadiging;
      out.push({ name: 'Verzadiging', adjust: a });
    }
  } else if (s.soort === 'kleurband') {
    const a = hsl(), i = BANDS.indexOf(s.kleur);
    a.hue[i] = s.kleurtoon;
    a.sat[i] = s.verzadiging;
    a.lum[i] = s.helderheid;
    out.push({ name: `Kleur ${s.kleur}`, adjust: a });
  } else if (s.soort === 'zwartwit') out.push({ name: 'Zwart-wit', adjust: defaultAdjustment('blackWhite') });
  else if (s.soort === 'effect' && s.nevel) {
    const n = s.nevel / 100, a = defaultAdjustment('curves') as Extract<Adjustment, { type: 'curves' }>;
    a.curves.rgb = n > 0 ? [[0.1 * n, 0], [0.4, 0.4 - 0.07 * n], [1, 1]] : [[0, -0.15 * n], [0.4, 0.4 - 0.08 * n], [1, 1]];
    out.push({ name: n > 0 ? 'Nevel verwijderen' : 'Nevel', adjust: a });
    const h = hsl();
    h.master.sat = Math.round(s.nevel * 0.2);
    if (h.master.sat) out.push({ name: 'Verzadiging (nevel)', adjust: h });
  }
  return out;
}

/** Kan deze stap in de RAW-instellingen zelf (beste kwaliteit)? */
export const fitsRaw = (s: PromptStep) =>
  ((s.soort === 'licht' || s.soort === 'kleur' || s.soort === 'kleurband') && s.waar === 'alles') || s.soort === 'effect' || s.soort === 'ruis';

/** RAW-instellingen met de stappen erbij opgeteld. `asShot` = kleurtemperatuur en tint van de opname. */
export function rawWith(base: RawSettings, steps: PromptStep[], asShot: { temperature: number; tint: number }): RawSettings {
  const r = structuredClone(base);
  const add = (k: keyof RawSettings, v: number, a = -100, b = 100) => {
    (r[k] as number) = lim((r[k] as number) + v, a, b);
  };
  for (const s of steps) {
    if (s.soort === 'licht') {
      add('exposure', s.belichting, -5, 5);
      add('contrast', s.contrast);
      add('highlights', s.hooglichten);
      add('shadows', s.schaduwen);
      add('whites', s.witten);
      add('blacks', s.zwarten);
    } else if (s.soort === 'kleur') {
      if (s.temperatuur || s.tint) {
        // 0 = zoals opgenomen: van daaruit verder rekenen, in mired zodat elke stap even warm oogt
        const own = r.temperature > 0;
        const k = own ? r.temperature : asShot.temperature || 5500;
        r.tint = lim((own ? r.tint : asShot.tint) + s.tint * 0.6, -150, 150);
        r.temperature = Math.round(lim(1e6 / Math.max(20, 1e6 / k - s.temperatuur * 0.8), 2000, 50000));
      }
      add('saturation', s.verzadiging);
    } else if (s.soort === 'kleurband') {
      const i = BANDS.indexOf(s.kleur);
      r.hslHue[i] = lim(r.hslHue[i] + s.kleurtoon);
      r.hslSat[i] = lim(r.hslSat[i] + s.verzadiging);
      r.hslLum[i] = lim(r.hslLum[i] + s.helderheid);
    } else if (s.soort === 'effect') {
      add('sharpenAmount', s.scherpte, 0, 150);
      add('clarity', s.helderheid);
      add('dehaze', s.nevel);
      add('grainAmount', s.korrel, 0, 100);
      add('vignetteAmount', -s.vignet);
    } else if (s.soort === 'ruis') r.aiDenoise = Math.max(r.aiDenoise, 80);
  }
  return r;
}
