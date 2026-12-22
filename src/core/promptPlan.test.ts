import { describe, expect, it } from 'vitest';
import { cleanPlan, describeStep, MAX_STEPS, parsePrompt } from './promptPlan';

const p = (t: string) => parsePrompt(t).stappen.map((s) => describeStep(s));

describe('tekstprompt', () => {
  it('begrenst en schoont een plan van het model', () => {
    const r = cleanPlan({ stappen: [{ soort: 'licht', waar: 'alles', belichting: 99, contrast: 'x' }, { soort: 'wis_alles' }, { soort: 'constructor' }, { soort: 'kleur', waar: 'alles', temperatuur: 0, tint: 0, verzadiging: 0 }, { soort: 'lucht', soortlucht: 'mars' }, null], opmerking: 5 });
    expect(r.stappen).toHaveLength(1);
    expect(r.stappen[0]).toMatchObject({ soort: 'licht', belichting: 3, contrast: 0 });
    expect(r.opmerking).toBe('');
    expect(cleanPlan('onzin').stappen).toEqual([]);
    expect(cleanPlan({ stappen: Array(50).fill({ soort: 'zwartwit' }) }).stappen).toHaveLength(MAX_STEPS);
  });
  it('begrijpt gewone opdrachten zonder model', () => {
    expect(p('Maak de foto iets warmer en meer contrast')).toEqual(['Kleur: warmer +15', 'Licht: contrast +30']);
    expect(p('schaduwen lichter, hooglichten terug')).toEqual(['Licht: schaduwen +40', 'Licht: hooglichten -50']);
    expect(p('de lucht donkerder')).toEqual(['Licht (lucht): belichting -0,6 EV']);
    expect(p('vervang de lucht door een zonsondergang')).toEqual(['Lucht vervangen: zonsondergang']);
    expect(p('achtergrond wazig en zwart-wit')).toEqual(['Achtergrond vervagen (45)', 'Zwart-wit']);
    expect(p('haal de prullenbak weg')).toEqual(['Verwijderen: prullenbak']);
    expect(p('zet de horizon recht en snijd vierkant bij')).toEqual(['Rechtzetten', 'Bijsnijden naar 1:1']);
    expect(p('maak het gezicht lichter')).toEqual(['Licht (gezicht): belichting +0,6 EV']);
    expect(p('minder groen')).toEqual(['Kleur groen: verzadiging -35']);
    expect(p('huid iets gladder en tanden witter')).toEqual(['Portret: huid gladder (25)', 'Portret: tanden witter']);
    expect(p('veel donkerder')).toEqual(['Licht: belichting -1,02 EV']);
  });
  it('zegt wat het niet begreep', () => {
    expect(parsePrompt('warmer, voeg een draak toe').opmerking).toContain('draak');
  });
});
