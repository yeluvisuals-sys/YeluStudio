// OpenType-functies van een lettertype: naam in het Nederlands, en lezen/schrijven als korte tekst ("liga=0 ss01").

export const FEATURE_NAMES: Record<string, [string, string]> = {
  liga: ['Ligaturen', 'Standard Ligatures'],
  dlig: ['Sierligaturen', 'Discretionary Ligatures'],
  calt: ['Contextuele varianten', 'Contextual Alternates'],
  kern: ['Tekenspatiëring', 'Kerning'],
  swsh: ['Sierkrullen', 'Swash'],
  salt: ['Andere lettervormen', 'Stylistic Alternates'],
  titl: ['Titelvarianten', 'Titling Alternates'],
  onum: ['Mediëvale cijfers', 'Oldstyle Figures'],
  lnum: ['Hoge cijfers', 'Lining Figures'],
  tnum: ['Cijfers even breed', 'Tabular Figures'],
  pnum: ['Cijfers op maat', 'Proportional Figures'],
  zero: ['Nul met streep', 'Slashed Zero'],
  frac: ['Breuken', 'Fractions'],
  ordn: ['Rangtelwoorden', 'Ordinals'],
  case: ['Leestekens bij hoofdletters', 'Case-sensitive Forms'],
  hist: ['Historische vormen', 'Historical Forms'],
};

/** Functies die altijd aanstaan tenzij je ze uitzet. */
export const DEFAULT_ON = new Set(['liga', 'calt', 'kern']);

export const isChoice = (tag: string) => tag in FEATURE_NAMES || /^(ss\d\d|cv\d\d)$/.test(tag);

export function featureName(tag: string): string {
  if (FEATURE_NAMES[tag]) return FEATURE_NAMES[tag][0];
  return tag.startsWith('ss') ? `Stijlset ${Number(tag.slice(2))}` : `Tekenvariant ${Number(tag.slice(2))}`;
}

export function parseFeatures(s: string | undefined): [string, number][] {
  return (s ?? '').split(/\s+/).filter((x) => /^[a-z0-9]{4}(=\d+)?$/i.test(x)).map((x) => {
    const [t, v] = x.split('=');
    return [t, v === undefined ? 1 : Number(v)];
  });
}

export const featureOn = (s: string | undefined, tag: string) => (parseFeatures(s).find(([t]) => t === tag)?.[1] ?? (DEFAULT_ON.has(tag) ? 1 : 0)) > 0;

/** Zet één functie aan of uit; wat gelijk is aan de standaard, blijft weg. */
export function setFeature(s: string | undefined, tag: string, on: boolean): string | undefined {
  const rest = parseFeatures(s).filter(([t]) => t !== tag);
  if (on !== DEFAULT_ON.has(tag)) rest.push([tag, on ? 1 : 0]);
  return rest.map(([t, v]) => (v === 1 ? t : `${t}=${v}`)).sort().join(' ') || undefined;
}

export const cssFeatures = (s: string | undefined) => parseFeatures(s).map(([t, v]) => `"${t}" ${v}`).join(', ') || 'normal';
