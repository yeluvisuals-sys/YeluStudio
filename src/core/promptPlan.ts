// Bewerken met een tekstprompt: het plan (een lijst van bestaande YeluStudio-bewerkingen) dat het taalmodel of de
// ingebouwde woordherkenning maakt. Alles wordt hier nagekeken en begrensd voor er iets uitgevoerd wordt.

export type Where = string; // 'alles' | 'onderwerp' | 'achtergrond' | 'lucht' | 'gezicht' of een eigen woord ("de auto")
export type PromptStep =
  | { soort: 'licht'; waar: Where; belichting: number; contrast: number; hooglichten: number; schaduwen: number; witten: number; zwarten: number }
  | { soort: 'kleur'; waar: Where; temperatuur: number; tint: number; verzadiging: number }
  | { soort: 'kleurband'; waar: Where; kleur: Band; kleurtoon: number; verzadiging: number; helderheid: number }
  | { soort: 'zwartwit' }
  | { soort: 'effect'; scherpte: number; helderheid: number; nevel: number; korrel: number; vignet: number }
  | { soort: 'lucht'; soortlucht: SkyId }
  | { soort: 'achtergrond'; actie: 'vervagen' | 'verwijderen'; sterkte: number }
  | { soort: 'verwijder'; wat: string }
  | { soort: 'object'; wat: string; actie: ObjectAction }
  | { soort: 'portret'; huid: number; ogen: boolean; tanden: boolean }
  | { soort: 'bijsnijden'; verhouding: Ratio; rechtzetten: boolean; voorstel: boolean }
  | { soort: 'avond' }
  | { soort: 'ruis' };
export interface PromptPlan { stappen: PromptStep[]; opmerking: string }

/** Een genoemd voorwerp selecteren, naar een eigen laag kopiëren, of naar een eigen laag knippen. */
export type ObjectAction = 'selecteren' | 'laag' | 'knippen';

export const BANDS = ['rood', 'oranje', 'geel', 'groen', 'aqua', 'blauw', 'paars', 'magenta'] as const;
export type Band = (typeof BANDS)[number];
export const SKIES = ['clear', 'fair', 'golden', 'sunset', 'dusk', 'overcast', 'dramatic'] as const;
export type SkyId = (typeof SKIES)[number];
const SKY_NL: Record<SkyId, string> = { clear: 'helder blauw', fair: 'blauw met wolken', golden: 'gouden uur', sunset: 'zonsondergang', dusk: 'blauw uur', overcast: 'zacht bewolkt', dramatic: 'dramatisch' };
export const RATIOS = { foto: 0, '1:1': 1, '4:5': 0.8, '9:16': 9 / 16, '3:2': 1.5, '2:3': 2 / 3, '16:9': 16 / 9 } as const;
export type Ratio = keyof typeof RATIOS;

type Field = { type: 'integer' | 'number'; minimum: number; maximum: number } | { type: 'boolean' } | { type: 'string'; enum?: readonly string[]; maxLength?: number };
const pct: Field = { type: 'integer', minimum: -100, maximum: 100 };
const pos: Field = { type: 'integer', minimum: 0, maximum: 100 };
const waar: Field = { type: 'string', maxLength: 30 };
export const STEP_FIELDS: Record<PromptStep['soort'], Record<string, Field>> = {
  licht: { waar, belichting: { type: 'number', minimum: -3, maximum: 3 }, contrast: pct, hooglichten: pct, schaduwen: pct, witten: pct, zwarten: pct },
  kleur: { waar, temperatuur: pct, tint: pct, verzadiging: pct },
  kleurband: { waar, kleur: { type: 'string', enum: BANDS }, kleurtoon: pct, verzadiging: pct, helderheid: pct },
  zwartwit: {},
  effect: { scherpte: pos, helderheid: pct, nevel: pct, korrel: pos, vignet: pos },
  lucht: { soortlucht: { type: 'string', enum: SKIES } },
  achtergrond: { actie: { type: 'string', enum: ['vervagen', 'verwijderen'] }, sterkte: pos },
  verwijder: { wat: { type: 'string', maxLength: 40 } },
  object: { wat: { type: 'string', maxLength: 40 }, actie: { type: 'string', enum: ['selecteren', 'laag', 'knippen'] } },
  portret: { huid: pos, ogen: { type: 'boolean' }, tanden: { type: 'boolean' } },
  bijsnijden: { verhouding: { type: 'string', enum: Object.keys(RATIOS) }, rechtzetten: { type: 'boolean' }, voorstel: { type: 'boolean' } },
  avond: {},
  ruis: {},
};
export const MAX_STEPS = 8;

/** JSON-schema waar het taalmodel zich aan moet houden. Getallen mag het weglaten (= 0): korter antwoord, dus sneller. */
export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    stappen: {
      type: 'array',
      maxItems: MAX_STEPS,
      items: {
        anyOf: Object.entries(STEP_FIELDS).map(([soort, f]) => ({ type: 'object', properties: { soort: { const: soort }, ...f }, required: ['soort', ...Object.keys(f).filter((k) => f[k].type === 'string')], additionalProperties: false })),
      },
    },
    opmerking: { type: 'string', maxLength: 200 },
  },
  required: ['stappen', 'opmerking'],
  additionalProperties: false,
};

/** Voegt stappen van dezelfde soort op dezelfde plaats samen; bij een herhaald veld telt de eerste waarde. */
function mergeSteps(list: PromptStep[]): PromptStep[] {
  const seen = new Map<string, any>();
  const out: PromptStep[] = [];
  for (const s of list as any[]) {
    const id = `${s.soort}|${s.waar ?? ''}|${s.kleur ?? ''}|${s.wat ?? ''}|${s.actie ?? ''}`;
    const prev = seen.get(id);
    if (!prev) {
      seen.set(id, s);
      out.push(s);
    } else for (const [k, v] of Object.entries(s)) if (!prev[k] || (k === 'verhouding' && prev[k] === 'foto')) prev[k] = v;
  }
  return out;
}

const bare = (w: string) => w.toLowerCase().replace(/^(de|het|een|die|dat|deze|dit)\s+/, '').trim();
/** Is dit hetzelfde voorwerp? ("de wagen" en "auto") */
const same = (a: string, b: string) => { const n = (w: string) => bare(w).replace(/\bwagen\b/, 'auto'); return n(a) === n(b); };

/** "Selecteer de wagen" is overbodig als de wagen ook naar een laag gaat of verwijderd wordt. */
function tidyObjects(list: PromptStep[]): PromptStep[] {
  return list.filter((s) => s.soort !== 'object' || s.actie !== 'selecteren' || !list.some((o) => o !== s && ((o.soort === 'object' && o.actie !== 'selecteren') || o.soort === 'verwijder') && same(o.wat, s.wat)));
}

/** Kijkt een plan na: onbekende stappen weg, getallen binnen de grenzen, stappen die niets doen weg. */
export function cleanPlan(raw: unknown): PromptPlan {
  const o = (raw ?? {}) as { stappen?: unknown; opmerking?: unknown };
  const stappen: PromptStep[] = [];
  for (const s of Array.isArray(o.stappen) ? o.stappen.slice(0, MAX_STEPS) : []) {
    const soort = (s as any)?.soort as PromptStep['soort'];
    if (!Object.hasOwn(STEP_FIELDS, soort ?? '')) continue;
    const fields = STEP_FIELDS[soort];
    const out: Record<string, unknown> = { soort };
    let ok = true, any = Object.keys(fields).length === 0;
    for (const [k, f] of Object.entries(fields)) {
      const v = (s as any)[k];
      if (f.type === 'boolean') {
        out[k] = v === true;
        any ||= v === true;
      } else if (f.type === 'string') {
        const t = typeof v === 'string' ? v.trim().slice(0, f.maxLength ?? 100) : '';
        if (f.enum ? !f.enum.includes(t) : !t && k !== 'waar') ok = false;
        out[k] = t || 'alles';
        if (k !== 'waar' && k !== 'kleur' && !(soort === 'bijsnijden' && t === 'foto')) any = true;
      } else {
        const n = typeof v === 'number' && Number.isFinite(v) ? Math.max(f.minimum, Math.min(f.maximum, v)) : 0;
        out[k] = f.type === 'integer' ? Math.round(n) : Math.round(n * 100) / 100;
        any ||= out[k] !== 0;
      }
    }
    // weggelaten sterkte = gewoon; een portretstap zonder keuze = huid iets gladder
    if (soort === 'achtergrond' && !out.sterkte) out.sterkte = 45;
    if (soort === 'portret' && !any) any = !!(out.huid = 40);
    if (soort === 'object') out.wat = bare(String(out.wat)) || 'selectie';
    if (ok && any) stappen.push(out as PromptStep);
  }
  return { stappen: tidyObjects(mergeSteps(stappen)), opmerking: typeof o.opmerking === 'string' ? o.opmerking.trim().slice(0, 200) : '' };
}

/** Ingrepen die veel veranderen alleen als de opdracht er echt om vraagt (het taalmodel is soms te gul). */
export function guardPlan(text: string, plan: PromptPlan): PromptPlan {
  const t = text.toLowerCase();
  const blur = /vervag|vaag|wazig|onscherp|bokeh|scherptediepte|blur/.test(t);
  const remove = /\bweg|verwijder|\bhaal|zonder|\bwis|uitgum|gum |knip|vrijstaand|doorzichtig|transparant|losmaken|vrijstell|\bmoet(en)? er ?uit/.test(t);
  const object = /selecte|\blaa?g(en)?\b|\blayers?\b|knip|isole|\blos/.test(t);
  const stappen = plan.stappen.filter((s) => (s.soort === 'object' ? object : s.soort === 'achtergrond' ? (s.actie === 'vervagen' ? blur : remove) : s.soort === 'verwijder' ? remove && !/valt weg|vallen weg/.test(t) : true));
  return stappen.length === plan.stappen.length ? plan : { ...plan, stappen };
}

const sign = (n: number, u = '') => `${n > 0 ? '+' : ''}${n.toLocaleString('nl-BE')}${u}`;
/** Leesbare omschrijving van een stap. */
export function describeStep(s: PromptStep): string {
  const parts = (o: Record<string, [number, string?]>) => Object.entries(o).filter(([, [v]]) => v).map(([k, [v, u]]) => `${k} ${sign(v, u)}`).join(', ');
  const at = 'waar' in s && s.waar !== 'alles' ? ` (${s.waar})` : '';
  switch (s.soort) {
    case 'licht': return `Licht${at}: ${parts({ belichting: [s.belichting, ' EV'], contrast: [s.contrast], hooglichten: [s.hooglichten], schaduwen: [s.schaduwen], witten: [s.witten], zwarten: [s.zwarten] })}`;
    case 'kleur': return `Kleur${at}: ${parts({ [s.temperatuur > 0 ? 'warmer' : 'koeler']: [Math.abs(s.temperatuur)], tint: [s.tint], verzadiging: [s.verzadiging] })}`;
    case 'kleurband': return `Kleur ${s.kleur}${at}: ${parts({ kleurtoon: [s.kleurtoon], verzadiging: [s.verzadiging], helderheid: [s.helderheid] })}`;
    case 'zwartwit': return 'Zwart-wit';
    case 'effect': return `Effect: ${parts({ scherpte: [s.scherpte], helderheid: [s.helderheid], 'nevel verwijderen': [s.nevel], korrel: [s.korrel], vignet: [s.vignet] })}`;
    case 'lucht': return `Lucht vervangen: ${SKY_NL[s.soortlucht]}`;
    case 'achtergrond': return s.actie === 'vervagen' ? `Achtergrond vervagen (${s.sterkte})` : 'Achtergrond verwijderen';
    case 'verwijder': return `Verwijderen: ${s.wat}`;
    case 'object': return s.actie === 'selecteren' ? `Selecteren: ${s.wat}` : `Op een aparte laag${s.actie === 'knippen' ? ' (uitgeknipt)' : ''}: ${s.wat}`;
    case 'portret': return `Portret: ${[s.huid && `huid gladder (${s.huid})`, s.ogen && 'ogen ophelderen', s.tanden && 'tanden witter'].filter(Boolean).join(', ')}`;
    case 'bijsnijden': return [s.rechtzetten && 'Rechtzetten', (s.voorstel || s.verhouding !== 'foto') && `Bijsnijden${s.verhouding !== 'foto' ? ` naar ${s.verhouding}` : ''}`].filter(Boolean).join(' en ').replace(' en B', ' en b');
    case 'avond': return 'Dag naar avond';
    case 'ruis': return 'Ruis verwijderen met AI';
  }
}

// ---------- woordherkenning zonder taalmodel ----------

const L0 = { soort: 'licht', waar: 'alles', belichting: 0, contrast: 0, hooglichten: 0, schaduwen: 0, witten: 0, zwarten: 0 } as const;
const K0 = { soort: 'kleur', waar: 'alles', temperatuur: 0, tint: 0, verzadiging: 0 } as const;
const E0 = { soort: 'effect', scherpte: 0, helderheid: 0, nevel: 0, korrel: 0, vignet: 0 } as const;
const BAND_WORDS: [RegExp, Band][] = [[/\brod?e?\b|\brood\b|\brode\b/, 'rood'], [/\boranje\b/, 'oranje'], [/\bgeel\b|\bgele\b/, 'geel'], [/\bgroene?n?\b|\bgras\b/, 'groen'], [/\bturquoise\b|\bcyaan\b/, 'aqua'], [/\bblauwe?\b/, 'blauw'], [/\bpaarse?\b/, 'paars'], [/\broze\b|\bmagenta\b/, 'magenta']];

const LAYER = /\b(aparte?|nieuwe?|eigen|afzonderlijke?|losse?|andere)\s+(laag|layer)\b|\b(op|naar|in|als|tot)\s+(een\s+)?(laag|layer)\b/;
function objectAction(c: string): ObjectAction | null {
  if (LAYER.test(c)) return /\b(knip|knippen|uitknippen|verplaats)\b/.test(c) ? 'knippen' : /aanpassingslaag|tekstlaag|lege/.test(c) ? null : 'laag';
  return /\b(selecteer|selecteren|isoleer)\b/.test(c) ? 'selecteren' : null;
}
/** Het voorwerp uit de zin: alles zonder werkwoorden, lidwoorden en de laag zelf. */
const objectWords = (c: string) =>
  c
    .replace(LAYER, ' ')
    .replace(/\b(selecteer|selecteren|isoleer|maak|maken|zet|zetten|plaats|plaatsen|kopieer|knip|knippen|uitknippen|verplaats|neem|kun|kan|wil|je|jij|ik|graag|even|eens|alleen|enkel|ook|nu|van|uit|op|naar|in|als|er|hem|haar|ze|dit|dat|die|deze|de|het|een|foto|gewoon|a\.?u\.?b)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Eenvoudige Nederlandse opdrachten zonder taalmodel ("iets warmer, schaduwen lichter en de lucht donkerder"). */
export function parsePrompt(text: string): PromptPlan {
  const steps: PromptStep[] = [];
  const missed: string[] = [];
  let lastWhere: Where = 'alles';
  type Obj = Extract<PromptStep, { soort: 'object' }>;
  let last = null as Obj | null; // het voorwerp waar "hem" of "er" naar verwijst
  const clauses = text.toLowerCase().replace(/[!?]/g, '.').split(/[.;,\n]|\ben\b|\bmaar\b|\bdaarna\b|\bdan\b/).map((c) => c.trim()).filter(Boolean);
  for (let i = 0; i < clauses.length; i++) {
    let c = clauses[i];
    // "zet de wagen en de boom op een aparte laag": het werkwoord staat in het ene deel, de laag in het andere
    if (/^(zet|plaats|kopieer|kopieër|knip|maak van)\s+(de|het)\s+\S+(\s+\S+)?$/.test(c) && LAYER.test(clauses[i + 1] ?? '')) c += ' op een aparte laag';
    const has = (r: RegExp) => r.test(c);
    const k = has(/\b(iets|beetje|lichtjes|subtiel|tikje|een klein)\b/) ? 0.5 : has(/\b(veel|flink|sterk|sterke|heel|erg|extra|fors|echt)\b/) ? 1.7 : 1;
    const less = has(/\b(minder|weniger|verminder|verlaag|lager|omlaag|terug|zachter|dempen|temper)\b/) ? -1 : 1;
    const n = (v: number) => Math.round(Math.max(-100, Math.min(100, v * k)));
    const count = steps.length;
    const sky = has(/\b(lucht|hemel)\b/), bg = has(/\bachtergrond\b/);
    let where: Where = sky ? 'lucht' : bg ? 'achtergrond' : has(/\b(gezicht|gezichten)\b/) ? 'gezicht' : has(/\b(onderwerp|persoon|model|auto|wagen|product)\b/) ? 'onderwerp' : 'alles';
    // "… en donkerder": hoort bij het onderdeel van net ervoor als de zin zelf niets noemt
    if (where === 'alles' && clauses.length > 1 && c.split(/\s+/).length === 1) where = lastWhere;
    lastWhere = where;

    // ontkenningen begrijpt deze eenvoudige herkenning niet: liever niets doen dan het omgekeerde
    if (has(/\b(niet|geen|zonder|nooit|behalve|tenzij)\b/)) {
      missed.push(c);
      continue;
    }
    // "te donker" vraagt om lichter, "te warm" om koeler, "te veel contrast" om minder
    const over = has(/\bte (veel |hard |erg )?(donker|licht|helder|fel|warm|koel|koud|kil|scherp|bont|schreeuwerig|contrast|verzadigd)/);

    // een voorwerp selecteren of op een eigen laag zetten
    const action = objectAction(c);
    if (action) {
      const wat = objectWords(c);
      last = { soort: 'object', wat: wat || last?.wat || 'selectie', actie: action };
      steps.push(last);
      continue;
    }
    // "selecteer de wagen en de boom"
    if (last && i > 0 && objectAction(clauses[i - 1]) && /^(de|het|een)\s+\S+(\s+\S+)?$/.test(c)) {
      steps.push((last = { ...last, wat: objectWords(c) }));
      clauses[i] = `selecteer ${c}`;
      continue;
    }
    if (last && where === 'alles' && has(/\b(hem|ze|die|haar)\b/)) lastWhere = where = last.wat;

    // grote bewerkingen eerst
    const gone = !has(/detail/) && has(/\b(verwijder|verwijderen|weg|weghalen|wegwerken|haal|wissen)\b/);
    const skyKind: SkyId | null = has(/zonsondergang|avondrood/) ? 'sunset' : has(/gouden uur/) ? 'golden' : has(/blauw uur|schemer/) ? 'dusk' : has(/dramatisch|dreigend/) ? 'dramatic' : has(/bewolkt|grijze/) ? 'overcast' : has(/wolk/) ? 'fair' : has(/blauwe|helder/) ? 'clear' : null;
    if (has(/\b(ruis)\b/)) steps.push({ soort: 'ruis' });
    else if (has(/zwart.?wit|monochroom/)) steps.push({ soort: 'zwartwit' });
    else if (skyKind === 'sunset' && has(/maak er een/)) steps.push({ soort: 'lucht', soortlucht: skyKind });
    else if (sky && skyKind && has(/\b(vervang|vervangen|andere|nieuwe|maak|zet|geef|met|een)\b/) && !has(/donkerder|lichter|blauwer|verzadig/)) steps.push({ soort: 'lucht', soortlucht: skyKind });
    else if (bg && has(/vervaag|vervagen|wazig|onscherp|bokeh|blur/)) steps.push({ soort: 'achtergrond', actie: 'vervagen', sterkte: Math.max(10, Math.min(100, Math.round(45 * k))) });
    else if (bg && gone) steps.push({ soort: 'achtergrond', actie: 'verwijderen', sterkte: 100 });
    else if (has(/\b(dag naar avond|avondfoto|avondsfeer|nacht)\b/)) steps.push({ soort: 'avond' });
    else if (gone && !has(/\b(nevel|mist|waas|schaduw|schaduwen|kleur|kleuren|hooglichten|licht)\b/)) {
      const wat = c.replace(/\b(verwijder|verwijderen|weg|weghalen|wegwerken|haal|wissen|de|het|een|alle|maak|uit|foto|deze|die|dit|op|ook|even|graag)\b/g, ' ').replace(/\s+/g, ' ').trim();
      if (wat) steps.push({ soort: 'verwijder', wat: last && /^(hem|ze|haar|er)$/.test(wat) ? last.wat : wat });
    }
    if (steps.length > count && steps[steps.length - 1].soort !== 'zwartwit') continue;

    const portrait = { huid: has(/\bhuid|rimpel|puistje/) ? Math.min(100, Math.round(50 * k)) : 0, ogen: has(/\bogen\b/), tanden: has(/\btanden\b/) };
    if (portrait.huid || portrait.ogen || portrait.tanden) steps.push({ soort: 'portret', ...portrait });
    const ratio: Ratio = has(/vierkant|1\s*:\s*1/) ? '1:1' : has(/4\s*:\s*5|instagram/) ? '4:5' : has(/9\s*:\s*16|story|reel|tiktok/) ? '9:16' : has(/16\s*:\s*9|breedbeeld/) ? '16:9' : has(/3\s*:\s*2/) ? '3:2' : has(/2\s*:\s*3/) ? '2:3' : 'foto';
    const crop = has(/bijsnijden|snijd|uitsnede|crop/), level = has(/rechtzet|\brecht\b|waterpas|horizon/);
    if (crop || level || ratio !== 'foto') steps.push({ soort: 'bijsnijden', verhouding: ratio, rechtzetten: level, voorstel: crop });
    if (portrait.huid || portrait.ogen || portrait.tanden) continue;

    const l = { ...L0, waar: where } as Extract<PromptStep, { soort: 'licht' }>;
    if (over && has(/\bte (veel |hard |erg )?donker/)) l.belichting = Math.round(0.6 * k * 100) / 100;
    else if (over && has(/\bte (veel |hard |erg )?(licht|helder)/)) l.belichting = Math.round(-0.5 * k * 100) / 100;
    else if (has(/schaduw/)) l.schaduwen = n(has(/donkerder|dieper/) ? -40 : has(/lichter|ophalen|open|op\b|meer detail/) ? 40 : 40 * less);
    else if (has(/hooglicht|uitgebeten|overbelicht/)) l.hooglichten = n(has(/lichter|\bop\b|verhoog/) ? 40 : -50);
    else if (has(/\blichter\b|\bhelderder\b|\bophelderen\b|\bbelichting\b|\blicht op\b|onderbelicht/)) l.belichting = Math.round(0.6 * k * less * 100) / 100;
    else if (has(/donkerder|donker maken|\bdonker\b/)) l.belichting = Math.round(-0.6 * k * 100) / 100;
    if (has(/contrast/)) l.contrast = n(30 * (over ? -1 : less));
    if (has(/diepe? zwart|dieper zwart/)) l.zwarten = n(-35);
    if (cleanPlan({ stappen: [l] }).stappen.length) steps.push(l);

    const w = { ...K0, waar: where } as Extract<PromptStep, { soort: 'kleur' }>;
    if (has(/\bwarmer|\bwarme?\b|gezellig/)) w.temperatuur = n(over || has(/minder/) ? -25 : 30);
    if (has(/\bkoeler|\bkouder|\bkoele?\b|\bkoud\b|\bkil(le)?\b/)) w.temperatuur = n(over || has(/minder/) ? 25 : -30);
    const band = has(/donkerder|lichter|verzadig|kleur|feller|blauwer|groener|roder|geler|intenser|minder|meer/) ? (has(/blauwer/) ? 'blauw' : has(/groener/) ? 'groen' : has(/\broder/) ? 'rood' : has(/geler/) ? 'geel' : BAND_WORDS.find(([r]) => r.test(c))?.[1]) : undefined;
    // "te blauw" is een kleurzweem: de tegenkleur erbij
    const cast = c.match(/\bte (?:veel |hard |erg )?(blauw|geel|oranje|groen|roze|magenta|paars)\b/)?.[1];
    if (cast && where === 'alles') {
      if (cast === 'blauw') w.temperatuur = n(25);
      else if (cast === 'geel' || cast === 'oranje') w.temperatuur = n(-25);
      else w.tint = n(cast === 'groen' ? 20 : -20);
    } else if (band && !sky) {
      steps.push({ soort: 'kleurband', waar: where, kleur: band, kleurtoon: 0, verzadiging: n(has(/donkerder|lichter/) ? 0 : 35 * less), helderheid: n(has(/donkerder/) ? -30 : has(/lichter/) ? 30 : 0) });
      const at = steps.findIndex((s) => s === (l as PromptStep));
      if (at >= 0) steps.splice(at, 1);
    } else if (has(/verzadig|kleurrijk|levendig|\bfel\b|feller|\bbont|schreeuwerig|kleur|blauwer|intenser/) && !has(/zwart/)) w.verzadiging = n(30 * (over ? -1 : less));
    if (cleanPlan({ stappen: [w] }).stappen.length) steps.push(w);

    const e = { ...E0 } as Extract<PromptStep, { soort: 'effect' }>;
    if (has(/scherper|verscherp|scherpte/)) e.scherpte = Math.max(0, n(45));
    if (has(/detail|structuur|punch|pit\b/) && !has(/schaduw/)) e.helderheid = n(30 * less);
    if (has(/nevel|mist|waas/)) e.nevel = n(has(/meer|voeg/) ? -35 : 40);
    if (has(/korrel|filmisch|filmlook|analoog|vintage/)) e.korrel = Math.max(0, n(25));
    if (has(/vignet|randen donkerder|hoeken donkerder/)) e.vignet = Math.max(0, n(35));
    if (e.vignet) {
      const i = steps.indexOf(l);
      if (i >= 0) steps.splice(i, 1);
    }
    if (cleanPlan({ stappen: [e] }).stappen.length) steps.push(e);
    if (steps.length === count) missed.push(c);
  }
  return cleanPlan({ stappen: steps, opmerking: missed.length ? `Niet begrepen: ${missed.map((m) => `"${m}"`).join(', ')}.` : '' });
}

/** Woorden die de woordherkenning hierboven echt begrijpt, met de vulwoorden die niets aan de betekenis veranderen. */
const KNOWN = new Set(
  `de het een deze die dit dat er uit alles klaar hem ze hij zij haar mijn foto beeld afbeelding is zijn ik wil graag even eens aub alsjeblieft maak maken zet geef mag moet kan je jij in op van voor met en ook dan daarna aan bij naar tot door wat meer
  iets beetje lichtjes subtiel tikje klein veel flink sterk sterke heel erg extra fors echt te hard minder verminder verlaag lager omlaag terug zachter dempen temper verhoog
  lucht hemel achtergrond gezicht gezichten onderwerp persoon auto wagen product
  ruis zwart wit zwartwit zwart-wit zwart-witfoto zwartwitfoto monochroom zonsondergang avondrood gouden blauw uur schemer dramatisch dramatische dreigend dreigende bewolkt bewolkte grijze wolken blauwe helderblauwe vervang vervangen andere nieuwe
  vervaag vervagen wazig wazige onscherp onscherpe bokeh blur dag avond avondfoto avondsfeer nacht verwijder verwijderen weg weghalen wegwerken haal wissen
  huid rimpels puistjes gladder egaler ogen tanden witter lichter helderder vierkant vierkante instagram story reel tiktok breedbeeld bijsnijden snijd uitsnede crop bij recht rechtzetten waterpas horizon
  schaduw schaduwen donkerder dieper ophalen open hooglicht hooglichten uitgebeten overbelicht onderbelicht ophelderen belichting licht donker contrast diep diepe
  warmer warm warme koeler kouder koel koele koud kil kille verzadiging verzadigd kleurrijk kleurrijker levendig levendiger fel feller bont schreeuwerig schreeuwerige kleur kleuren blauwer groener roder geler intenser
  rood rode oranje geel gele groen groene turquoise cyaan paars paarse roze magenta
  scherper scherp verscherp verscherpen scherpte detail details structuur punch nevel mist korrel filmisch filmlook analoog vintage vignet randen hoeken
  selecteer selecteren isoleer aparte apart nieuwe eigen afzonderlijke losse laag layer knip knippen uitknippen kopieer plaats`.split(/\s+/),
);
/** Woorden waardoor een zin meer zegt dan de losse woorden: "enkel de auto", "de rest", "alles behalve". */
const TRICKY = /\b(enkel|alleen|rest|behalve|zonder|niet|geen|laat|zoals|alsof|elk|elke|ieder|tegen|zodat|waar|tussen)\b/;

/**
 * Is een opdracht zo eenvoudig dat de woordherkenning ze helemaal begrijpt? Bij één onbekend woord ("te
 * schreeuwerig", "de koplampen feller") kan ze het omgekeerde doen: dan beslist beter het taalmodel.
 */
export function plainOrder(text: string, plan: PromptPlan): boolean {
  if (!plan.stappen.length || plan.opmerking) return false;
  let t = text.toLowerCase();
  if (TRICKY.test(t)) return false;
  // namen van voorwerpen mogen onbekend zijn, zolang het gewone korte namen zijn
  for (const s of plan.stappen) {
    if (s.soort !== 'verwijder' && s.soort !== 'object') continue;
    if (s.wat.split(' ').length > 3) return false;
    for (const w of s.wat.toLowerCase().split(' ')) t = t.replace(w, ' ');
  }
  const words = t.replace(/\d+\s*:\s*\d+/g, ' ').split(/[^a-zà-ÿ-]+/).filter(Boolean);
  // een waas kan nevel zijn, maar ook een kleurzweem
  if (/\bwaas\b/.test(t)) return /^\W*(verwijder|haal|minder)?\s*(de|het)?\s*waas( weg)?\W*$/.test(t.trim());
  return words.every((w) => KNOWN.has(w));
}
