import { describe, expect, it } from 'vitest';
import { wordOk, wordsOf } from './spelling';

const dict = new Set(['woning', 'bouw', 'project', 'makelaar', 'kantoor', 'auto', 'België', 'huis']);
const known = (w: string) => dict.has(w);

describe('spelling', () => {
  it('haalt woorden uit de tekst, zonder adressen en maten', () => {
    expect(wordsOf('Huis te koop: 120m2, info@voorbeeld.be of www.voorbeeld.be/huis, zo’n auto').map((w) => w.word)).toEqual(['Huis', 'te', 'koop', 'of', 'zo’n', 'auto']);
    expect(wordsOf('een twee')[1].start).toBe(4);
  });
  it('kent samenstellingen, hoofdletters en koppeltekens', () => {
    for (const w of ['Woning', 'woningbouwproject', 'Makelaarskantoor', 'BELGIË', 'auto-project']) expect(wordOk(w, 'nl', known)).toBe(true);
    for (const w of ['wonnig', 'woningbauw', 'makelaarkantor']) expect(wordOk(w, 'nl', known)).toBe(false);
    expect(wordOk('woningbouw', 'en', known)).toBe(false);
  });
});
