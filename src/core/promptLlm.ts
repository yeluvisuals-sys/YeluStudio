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
- licht: belichting (-3..3 stops, 0.3 is een beetje, 1 is veel), contrast, hooglichten, schaduwen, witten, zwarten (-100..100). Schaduwen +40 maakt donkere delen lichter; hooglichten -40 haalt detail terug in te lichte, uitgebeten of te harde delen, dus herstellen is altijd een negatief getal. Een lamp of licht laten schijnen of feller laten branden is belichting + op die lamp.
- kleur: temperatuur (+ warmer, - koeler), tint (+ magenta, - groen), verzadiging (-100..100, -100 is zonder kleur). Een gele, oranje of te warme zweem haal je weg met temperatuur -, een blauwe met +, een groene met tint +.
- kleurband: één kleur aanpassen (rood, oranje, geel, groen, aqua, blauw, paars, magenta): kleurtoon, verzadiging, helderheid.
- zwartwit: de hele foto. Moet één ding in kleur blijven, gebruik dan kleur op "achtergrond" met verzadiging -100. effect: scherpte, helderheid (plaatselijk contrast), nevel (+ haalt mist weg, niet voor kleurzwemen), korrel (voegt korrel toe), vignet (donkere hoeken).
- lucht: vervangt de hele lucht: clear, fair (blauw met wolken), golden, sunset, dusk, overcast, dramatic. Alleen als een andere lucht gevraagd wordt.
- achtergrond: vervagen of verwijderen. verwijder: haalt een voorwerp weg, noem het in "wat". object: zoekt een voorwerp ("wat") en doet "actie": selecteren, laag (kopie op een aparte laag) of knippen (uit de foto naar een aparte laag). portret: huid (0..100), ogen, tanden.
- bijsnijden: verhouding, rechtzetten, voorstel (mooie uitsnede). avond: maakt van een dagfoto een avondfoto. ruis: verwijdert ruis en korreligheid.

"waar" is alles, onderwerp, achtergrond, lucht, gezicht of een eigen woord zoals auto of gras.
Regels: doe wat gevraagd is en niets extra. Vervaag of verwijder de achtergrond alleen als dat letterlijk gevraagd wordt. Aandacht naar iets trekken doe je door dat voorwerp lichter te maken en de achtergrond wat donkerder. "minder", "zachter" en "te veel" zijn negatieve getallen, "te licht" is donkerder, "te donker" is lichter. Vierkant is verhouding 1:1. Elke soort hoogstens één keer per plaats. Waarden tussen 15 en 50 zijn normaal; "iets" is 10 tot 20, "veel" is 60 of meer. Schrijf alleen wat je verandert, laat de rest weg. Bij een algemene wens zoals "mooier" of "filmisch" kies je 2 tot 4 passende stappen op basis van de foto. Kan iets niet, zeg dat dan kort in "opmerking"; laat die anders leeg.`;

const L = (waar: string, o: Record<string, number>) => ({ soort: 'licht', waar, ...o });
const K = (waar: string, o: Record<string, number>) => ({ soort: 'kleur', waar, ...o });
const E = (o: Record<string, number>) => ({ soort: 'effect', ...o });
export const EXAMPLES: [string, unknown][] = [
  ['maak de foto iets warmer en haal de lantaarnpaal weg', { stappen: [K('alles', { temperatuur: 18 }), { soort: 'verwijder', wat: 'lantaarnpaal' }], opmerking: '' }],
  ['ik wil een sombere filmlook', { stappen: [L('alles', { belichting: -0.4, contrast: 20, hooglichten: -30, zwarten: 15 }), K('alles', { temperatuur: -12, verzadiging: -25 }), E({ korrel: 25, vignet: 30 })], opmerking: '' }],
  ['de auto moet er meer uitspringen en de lucht mag dramatischer', { stappen: [L('auto', { belichting: 0.4, contrast: 20 }), L('achtergrond', { belichting: -0.3 }), L('lucht', { belichting: -0.5, contrast: 35, hooglichten: -30 })], opmerking: '' }],
  ['minder schaduw onder de bomen, blauw feller en zet de foto recht', { stappen: [L('alles', { schaduwen: 35 }), { soort: 'kleurband', waar: 'alles', kleur: 'blauw', verzadiging: 35 }, { soort: 'bijsnijden', verhouding: 'foto', rechtzetten: true, voorstel: false }], opmerking: '' }],
  ['selecteer de rode fiets en maak er een aparte layer van', { stappen: [{ soort: 'object', wat: 'rode fiets', actie: 'laag' }], opmerking: '' }],
  ['verwijder de voorbijgangers', { stappen: [{ soort: 'verwijder', wat: 'mensen' }], opmerking: '' }],
  ['de muren zijn te licht en alles is te bont', { stappen: [L('muur', { belichting: -0.4, hooglichten: -30 }), K('alles', { verzadiging: -30 })], opmerking: '' }],
  ['de kamer is te donker maar buiten mag niet te wit worden', { stappen: [L('alles', { belichting: 0.4, schaduwen: 45, hooglichten: -45 })], opmerking: '' }],
  ['maak er een vierkante foto van met minder contrast', { stappen: [L('alles', { contrast: -25 }), { soort: 'bijsnijden', verhouding: '1:1', voorstel: true }], opmerking: '' }],
  ['de binnenkant heeft een oranje schijn en de gevel is overbelicht', { stappen: [K('alles', { temperatuur: -25 }), L('gevel', { belichting: -0.3, hooglichten: -50 })], opmerking: '' }],
  ['alleen haar jurk mag nog kleur hebben', { stappen: [K('achtergrond', { verzadiging: -100 })], opmerking: '' }],
  ['laat het straatlicht harder schijnen, maak de banden iets donkerder en haal de korrel eruit', { stappen: [L('straatlicht', { belichting: 0.8 }), L('banden', { belichting: -0.3 }), { soort: 'ruis' }], opmerking: '' }],
  ['trek de aandacht naar de motor', { stappen: [L('motor', { belichting: 0.4, contrast: 15 }), L('achtergrond', { belichting: -0.4 })], opmerking: '' }],
  ['geef hem een andere, dreigende lucht en maak de achtergrond onscherp', { stappen: [{ soort: 'lucht', soortlucht: 'dramatic' }, { soort: 'achtergrond', actie: 'vervagen', sterkte: 45 }], opmerking: '' }],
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

/** Een plan zonder de velden die niets doen, zoals in de voorbeelden. */
const compact = (plan: unknown) => JSON.parse(JSON.stringify(plan, (_k, v) => (v === 0 ? undefined : v)));

/** Het vaste begin van elk gesprek (om vooraf in te lezen). */
export const warmMessages = (): ChatMessage[] => [{ role: 'system', content: SYSTEM_PROMPT }, ...EXAMPLES.flatMap(([q, a]): ChatMessage[] => [{ role: 'user', content: q }, { role: 'assistant', content: JSON.stringify(a) }]), { role: 'user', content: 'Foto:' }];

/** Berichten voor het model: uitleg, voorbeelden, eerdere opdrachten op deze foto, en de nieuwe opdracht (met de foto als dat kan). */
export function buildMessages(text: string, facts: PhotoFacts, earlier: { text: string; plan: unknown }[], image?: string): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  for (const [q, a] of [...EXAMPLES, ...earlier.slice(-3).map((e) => [e.text, compact(e.plan)] as [string, unknown])]) out.push({ role: 'user', content: q }, { role: 'assistant', content: JSON.stringify(a) });
  const ask = `${factsText(facts)}\nOpdracht: ${text.slice(0, 600)}`;
  out.push({ role: 'user', content: image ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: ask }] : ask });
  return out;
}
