// Voorinstellingen toepassen in het RAW-venster: alleen bekende instellingen met het juiste soort
// waarde worden overgenomen, zodat een vreemd of beschadigd bestand niets kan breken.
import { RAW_DEFAULTS, type GeometrySettings, type RawSettings } from '../shared/api';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function sameShape(def: unknown, v: unknown): boolean {
  if (isNum(def)) return isNum(v);
  if (typeof def === 'string') return typeof v === 'string';
  if (typeof def === 'boolean') return typeof v === 'boolean';
  if (Array.isArray(def)) {
    if (!Array.isArray(v)) return false;
    // vaste lengte (kleurmixer, kalibratie, splitsingen) of een lijst punten/kleuren
    if (def.length > 0 && def.every(isNum)) return v.length === def.length && v.every(isNum);
    return v.length <= 64 && v.every((x) => (Array.isArray(x) ? x.length === 2 && x.every(isNum) : x && typeof x === 'object'));
  }
  if (def && typeof def === 'object') return !!v && typeof v === 'object' && !Array.isArray(v);
  return false;
}

/** Zet de instellingen van een preset over de huidige; wat de preset niet noemt, blijft. */
export function applyPreset(cur: RawSettings, preset: Record<string, unknown>): RawSettings {
  const next: any = { ...cur };
  for (const [k, v] of Object.entries(preset)) {
    if (k === 'geometry' || !(k in RAW_DEFAULTS)) continue;
    const def = (RAW_DEFAULTS as any)[k];
    if (!sameShape(def, v)) continue;
    if (def && typeof def === 'object' && !Array.isArray(def)) {
      const o: any = { ...(cur as any)[k] };
      for (const [kk, vv] of Object.entries(v as object)) if (kk in def && sameShape(def[kk], vv)) o[kk] = vv;
      next[k] = o;
    } else next[k] = v;
  }
  const g = preset.geometry;
  if (g && typeof g === 'object' && !Array.isArray(g)) {
    const geo: any = { ...cur.geometry };
    for (const [kk, vv] of Object.entries(g)) {
      if (kk === 'guides' || !(kk in RAW_DEFAULTS.geometry)) continue;
      if (kk === 'upright' && !['off', 'auto', 'vertical', 'full'].includes(vv as string)) continue;
      if (sameShape((RAW_DEFAULTS.geometry as any)[kk], vv)) geo[kk] = vv;
    }
    next.geometry = geo as GeometrySettings;
  }
  return next;
}

/**
 * Wat een eigen preset bewaart: de hele look, zonder lens en perspectief
 * (die horen bij één foto of lens) en zonder witbalans als die "zoals opgenomen" is.
 */
export function lookOf(s: RawSettings): Partial<RawSettings> {
  const { geometry: _g, ...rest } = s;
  return JSON.parse(JSON.stringify(rest));
}
