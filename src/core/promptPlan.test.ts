import { describe, expect, it } from 'vitest';
import { cleanPlan, describeStep, guardPlan, MAX_STEPS, parsePrompt, plainOrder } from './promptPlan';

const p = (t: string) => parsePrompt(t).stappen.map((s) => describeStep(s));

describe('tekstprompt', () => {
  it('begrenst en schoont een plan van het model', () => {
    const r = cleanPlan({ stappen: [{ soort: 'licht', waar: 'alles', belichting: 99, contrast: 'x' }, { soort: 'wis_alles' }, { soort: 'constructor' }, { soort: 'kleur', waar: 'alles', temperatuur: 0, tint: 0, verzadiging: 0 }, { soort: 'lucht', soortlucht: 'mars' }, null], opmerking: 5 });
    expect(r.stappen).toHaveLength(1);
    expect(r.stappen[0]).toMatchObject({ soort: 'licht', belichting: 3, contrast: 0 });
    expect(r.opmerking).toBe('');
    expect(cleanPlan('onzin').stappen).toEqual([]);
    expect(cleanPlan({ stappen: Array.from({ length: 50 }, (_, i) => ({ soort: 'verwijder', wat: `ding ${i}` })) }).stappen).toHaveLength(MAX_STEPS);
  });
  it('voorwerp selecteren of op een aparte laag', () => {
    const o = (t: string) => { const r = parsePrompt(t); return r.stappen.map(describeStep).join(' | ') + (r.opmerking ? ' ?' : ''); };
    expect(o('selecteer de wagen en maak van de wagen een aparte layer')).toBe('Op een aparte laag: wagen');
    expect(o('Selecteer de wagen, en maak er een nieuwe laag van.')).toBe('Op een aparte laag: wagen');
    expect(o('zet de rode auto op een aparte laag')).toBe('Op een aparte laag: rode auto');
    expect(o('selecteer de lantaarnpaal')).toBe('Selecteren: lantaarnpaal');
    expect(o('knip de stoel uit naar een nieuwe laag')).toBe('Op een aparte laag (uitgeknipt): stoel');
    expect(o('selecteer de wagen en de boom')).toBe('Selecteren: wagen | Selecteren: boom');
    expect(o('zet de wagen en de boom op een aparte laag')).toBe('Op een aparte laag: wagen | Op een aparte laag: boom');
    expect(o('zet de wagen op een eigen laag en maak hem lichter')).toBe('Op een aparte laag: wagen | Licht (wagen): belichting +0,6 EV');
    expect(o('selecteer de hond en verwijder hem')).toBe('Verwijderen: hond');
    expect(o('zet dit op een nieuwe laag')).toBe('Op een aparte laag: selectie');
    expect(o('maak het contrast laag')).not.toMatch(/laag:/);
    // antwoord van het taalmodel: dubbel werk samen, en alleen als erom gevraagd is
    const plan = cleanPlan({ stappen: [{ soort: 'object', wat: 'de auto', actie: 'selecteren' }, { soort: 'object', wat: 'wagen', actie: 'laag' }] });
    expect(plan.stappen).toEqual([{ soort: 'object', wat: 'wagen', actie: 'laag' }]);
    expect(guardPlan('maak de wagen lichter', plan).stappen).toEqual([]);
    expect(guardPlan('de wagen op een layer aub', plan).stappen).toHaveLength(1);
  });
  it('te veel, te donker en ontkenningen', () => {
    const p = (t: string) => { const r = parsePrompt(t); return [r.stappen.map(describeStep).join(' | '), !!r.opmerking]; };
    expect(p('de foto is te donker')).toEqual(['Licht: belichting +0,6 EV', false]);
    expect(p('de lucht is te licht')).toEqual(['Licht (lucht): belichting -0,5 EV', false]);
    expect(p('te warm')).toEqual(['Kleur: koeler +25', false]);
    expect(p('de kleuren zijn te schreeuwerig')).toEqual(['Kleur: verzadiging -30', false]);
    expect(p('minder fel en zachter contrast')).toEqual(['Kleur: verzadiging -30 | Licht: contrast -30', false]);
    expect(p('de lucht niet donkerder')).toEqual(['', true]);
    expect(p('een zwart-witfoto met veel contrast en wat korrel')).toEqual(['Zwart-wit | Licht: contrast +51 | Effect: korrel +25', false]);
    expect(p('maak er een zonsondergang van')).toEqual(['Lucht vervangen: zonsondergang', false]);
    expect(p('haal daar meer detail uit')[0]).not.toMatch(/Verwijderen/);
  });
  it('begrijpt gewone opdrachten zonder model', () => {
    expect(p('Maak de foto iets warmer en meer contrast')).toEqual(['Kleur: warmer +15', 'Licht: contrast +30']);
    expect(p('schaduwen lichter, hooglichten terug')).toEqual(['Licht: hooglichten -50, schaduwen +40']);
    expect(p('de lucht donkerder')).toEqual(['Licht (lucht): belichting -0,6 EV']);
    expect(p('vervang de lucht door een zonsondergang')).toEqual(['Lucht vervangen: zonsondergang']);
    expect(p('achtergrond wazig en zwart-wit')).toEqual(['Achtergrond vervagen (45)', 'Zwart-wit']);
    expect(p('haal de prullenbak weg')).toEqual(['Verwijderen: prullenbak']);
    expect(p('zet de horizon recht en snijd vierkant bij')).toEqual(['Rechtzetten en bijsnijden naar 1:1']);
    expect(p('maak het gezicht lichter')).toEqual(['Licht (gezicht): belichting +0,6 EV']);
    expect(p('minder groen')).toEqual(['Kleur groen: verzadiging -35']);
    expect(p('huid iets gladder en tanden witter')).toEqual(['Portret: huid gladder (25), tanden witter']);
    expect(p('veel donkerder')).toEqual(['Licht: belichting -1,02 EV']);
  });
  it('haalt een kleurzweem weg', () => {
    expect(p('de foto is te blauw')).toEqual(['Kleur: warmer +25']);
    expect(p('te geel')).toEqual(['Kleur: koeler +25']);
    expect(p('de foto is te groen')).toEqual(['Kleur: tint +20']);
  });
  it('laat het model niet ongevraagd vervagen of weghalen', () => {
    const plan = cleanPlan({ stappen: [{ soort: 'verwijder', wat: 'auto' }, { soort: 'achtergrond', actie: 'vervagen', sterkte: 40 }, { soort: 'licht', waar: 'auto', contrast: 20 }] });
    const kinds = (t: string) => guardPlan(t, plan).stappen.map((s) => s.soort);
    expect(kinds('de auto valt weg tegen de achtergrond')).toEqual(['licht']);
    expect(kinds('haal de auto weg en maak de achtergrond wazig')).toEqual(['verwijder', 'achtergrond', 'licht']);
  });
  it('zegt wat het niet begreep', () => {
    expect(parsePrompt('warmer, voeg een draak toe').opmerking).toContain('draak');
  });
});

describe('plainOrder: wanneer het taalmodel niet nodig is', () => {
  const sure = (t: string) => plainOrder(t, parsePrompt(t));
  it('gewone opdrachten gaan meteen', () => {
    for (const t of ['iets warmer en meer contrast', 'schaduwen lichter, hooglichten terug', 'haal de prullenbak weg', 'de lucht donkerder', 'te geel', 'maak het gezicht lichter', 'achtergrond wazig en zwart-wit', 'zet de wagen en de boom op een aparte laag', 'snijd bij naar 4:5', 'haal de kabels en de vuilbak weg en maak alles wat lichter'])
      expect([t, sure(t)]).toEqual([t, true]);
  });
  it('bij twijfel beslist het taalmodel', () => {
    for (const t of ['er zit een vieze gele waas over de foto', 'ik wil enkel de auto in kleur, de rest zwart-wit', 'de koplampen moeten feller branden', 'ik wil een cinematische look met blauwe schaduwen', 'haal alle voorbijgangers weg maar laat de fietser staan', 'bestel een pizza'])
      expect([t, sure(t)]).toEqual([t, false]);
  });
});
