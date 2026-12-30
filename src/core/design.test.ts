import { describe, expect, it } from 'vitest';
import { DESIGN, DESIGN_SLOTS, designMargin, designNumbers, newDesign, paramsFor, styleOf } from './design';
import { scaleFilter } from './filterScale';

describe('designstijlen', () => {
  it('elke stijl klopt: eigen nummer, bekende regelaars, waarden binnen het bereik', () => {
    for (const f of DESIGN) {
      expect(new Set(f.styles.map((s) => s.n)).size).toBe(f.styles.length);
      expect(new Set(f.params.map((p) => p.slot)).size).toBe(f.params.length);
      for (const p of f.params) expect(p.slot).toBeLessThan(DESIGN_SLOTS);
      for (const s of f.styles) {
        expect(s.bg).toMatch(/^#[0-9a-f]{6}$/);
        expect(s.colors.length).toBeLessThanOrEqual(4);
        for (const [k, v] of Object.entries(s.set)) {
          const p = f.params.find((x) => x.key === k);
          expect(p, `${f.id}/${s.id}/${k}`).toBeTruthy();
          expect(v).toBeGreaterThanOrEqual(p!.min);
          expect(v).toBeLessThanOrEqual(p!.max);
        }
      }
    }
  });
  it('ontbrekende of foute getallen vallen terug op de beginstand', () => {
    const d = newDesign('paper', 'sticker');
    delete d.values.border;
    d.values.shadow = NaN;
    d.values.lift = 9999;
    const n = designNumbers(d);
    expect(n[0]).toBe(4);
    expect(n[4]).toBe(0);
    expect(n[5]).toBe(100);
  });
  it('een nieuwe stijl deelt niets met de tabel, en toont alleen haar eigen regelaars', () => {
    const d = newDesign('neon', 'tube');
    d.values.glow = 1;
    d.colors[0] = '#000000';
    expect(styleOf('neon', 'tube').set.glow).toBe(65);
    expect(styleOf('neon', 'tube').colors[0].hex).toBe('#ff2bd6');
    expect(paramsFor(d).map((p) => p.key)).toEqual(['thick', 'glow', 'reach']);
  });
  it('de marge is altijd eindig en de stijl verandert niet met de zoom', () => {
    for (const f of DESIGN) for (const s of f.styles) {
      const d = newDesign(f.id, s.id), m = designMargin(d);
      expect(m.ref).toBeGreaterThan(0);
      expect(Number.isFinite(m.long)).toBe(true);
      expect(scaleFilter(d as never, 3).params).toEqual(d);
    }
  });
});
