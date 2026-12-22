// Wat het lokale taalmodel te lezen krijgt: uitleg over de bewerkingen, een paar voorbeelden en gegevens over de foto.

export interface PhotoFacts {
  raw: boolean;
  portrait: boolean;
  /** gemiddelde helderheid, 0..100 */
  mean: number;
  /** deel van de foto dat bijna zwart of bijna wit is, in procent */
  dark: number;
  bright: number;
  /** hoe warm (+) of koel (-) de foto gemiddeld is */
  warmth: number;
  saturation: number;
  faces: number;
  selection: boolean;
}

export const SYSTEM_PROMPT = `Je bent de bewerkingshulp van een fotoprogramma. De gebruiker beschrijft hoe een foto eruit moet zien. Jij kiest de bewerkingen en antwoordt alleen met JSON: {"stappen":[...],"opmerking":"..."}.

Bewerkingen (veld "soort"):
- licht: belichting (-3..3 stops, 0.3 is een beetje, 1 is veel), contrast, hooglichten, schaduwen, witten, zwarten (-100..100). Schaduwen +40 maakt donkere delen lichter; hooglichten -40 haalt detail terug in te lichte delen.
- kleur: temperatuur (+ warmer, - koeler), tint (+ magenta, - groen), verzadiging (-100..100).
- kleurband: één kleur aanpassen (rood, oranje, geel, groen, aqua, blauw, paars, magenta): kleurtoon, verzadiging, helderheid.
- zwartwit. effect: scherpte, helderheid (plaatselijk contrast), nevel (+ haalt nevel weg), korrel, vignet (donkere hoeken).
- lucht: vervangt de hele lucht: clear, fair (blauw met wolken), golden, sunset, dusk, overcast, dramatic. Alleen als een andere lucht gevraagd wordt.
- achtergrond: vervagen of verwijderen. verwijder: haalt een voorwerp weg, noem het in "wat". portret: huid (0..100), ogen, tanden.
- bijsnijden: verhouding, rechtzetten, voorstel (mooie uitsnede). avond: maakt van een dagfoto een avondfoto. ruis: verwijdert ruis.

"waar" is alles, onderwerp, achtergrond, lucht, gezicht of een eigen woord zoals auto of gras.
Regels: doe wat gevraagd is en niets extra. Waarden tussen 15 en 50 zijn normaal; "iets" is 10 tot 20, "veel" is 60 of meer. Zet wat je niet verandert op 0. Bij een algemene wens zoals "mooier" of "filmisch" kies je 2 tot 4 passende stappen op basis van de foto. Kan iets niet, zeg dat dan kort in "opmerking"; laat die anders leeg.`;

const L = (waar: string, o: Record<string, number>) => ({ soort: 'licht', waar, belichting: 0, contrast: 0, hooglichten: 0, schaduwen: 0, witten: 0, zwarten: 0, ...o });
const K = (waar: string, o: Record<string, number>) => ({ soort: 'kleur', waar, temperatuur: 0, tint: 0, verzadiging: 0, ...o });
const E = (o: Record<string, number>) => ({ soort: 'effect', scherpte: 0, helderheid: 0, nevel: 0, korrel: 0, vignet: 0, ...o });
export const EXAMPLES: [string, unknown][] = [
  ['maak de foto iets warmer en haal de lantaarnpaal weg', { stappen: [K('alles', { temperatuur: 18 }), { soort: 'verwijder', wat: 'lantaarnpaal' }], opmerking: '' }],
  ['ik wil een sombere filmlook', { stappen: [L('alles', { belichting: -0.4, contrast: 20, hooglichten: -30, zwarten: 15 }), K('alles', { temperatuur: -12, verzadiging: -25 }), E({ korrel: 25, vignet: 30 })], opmerking: '' }],
  ['de auto moet er meer uitspringen en de lucht mag dramatischer', { stappen: [L('auto', { belichting: 0.4, contrast: 20 }), L('achtergrond', { belichting: -0.3 }), L('lucht', { belichting: -0.5, contrast: 35, hooglichten: -30 })], opmerking: '' }],
];

export const factsText = (f: PhotoFacts) =>
  `Foto: ${f.portrait ? 'staand' : 'liggend'}${f.raw ? ', RAW' : ''}, helderheid ${f.mean}%, ${f.dark}% bijna zwart, ${f.bright}% bijna wit, ${f.warmth > 4 ? 'warm' : f.warmth < -4 ? 'koel' : 'neutraal'} van kleur, verzadiging ${f.saturation}%, ${f.faces ? `${f.faces} gezicht(en)` : 'geen gezichten'}${f.selection ? ', er is een selectie: noem die "selectie"' : ''}.`;

/** Berekent de gegevens uit een verkleind sRGB-beeld. */
export function measure(px: Uint8ClampedArray): Pick<PhotoFacts, 'mean' | 'dark' | 'bright' | 'warmth' | 'saturation'> {
  let l = 0, dark = 0, bright = 0, w = 0, s = 0;
  const n = Math.max(1, px.length / 4);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    l += y;
    if (y < 13) dark++;
    if (y > 243) bright++;
    w += r - b;
    const mx = Math.max(r, g, b);
    s += mx ? (mx - Math.min(r, g, b)) / mx : 0;
  }
  const p = (v: number) => Math.round((v / n) * 100);
  return { mean: p(l / 255), dark: p(dark), bright: p(bright), warmth: p(w / 255), saturation: p(s) };
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | { type: string; text?: string; image_url?: { url: string } }[] }

/** Berichten voor het model: uitleg, voorbeelden, eerdere opdrachten op deze foto, en de nieuwe opdracht (met de foto als dat kan). */
export function buildMessages(text: string, facts: PhotoFacts, earlier: { text: string; plan: unknown }[], image?: string): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  for (const [q, a] of [...EXAMPLES, ...earlier.slice(-3).map((e) => [e.text, e.plan] as [string, unknown])]) out.push({ role: 'user', content: q }, { role: 'assistant', content: JSON.stringify(a) });
  const ask = `${factsText(facts)}\nOpdracht: ${text.slice(0, 600)}`;
  out.push({ role: 'user', content: image ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: ask }] : ask });
  return out;
}
