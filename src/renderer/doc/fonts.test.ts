import { expect, test } from 'vitest';
import { FONT_GROUPS, similarFonts } from './fonts';

test('zoeken op Helvetica geeft vrije alternatieven die echt in de app zitten', () => {
  const all = new Set(FONT_GROUPS.flatMap((g) => g.fonts));
  for (const q of ['helv', 'Helvetica', 'helvetica neue', 'montserrat', 'archivo']) {
    const s = similarFonts(q);
    expect(s?.fonts.length).toBeGreaterThan(5);
    for (const f of s!.fonts) expect(all.has(f), f).toBe(true);
  }
  expect(similarFonts('he')).toBeNull();
  expect(similarFonts('lobster')).toBeNull();
});
