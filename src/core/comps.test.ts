import { describe, expect, it } from 'vitest';
import { applyCompProps, captureComp, compMatches, compMoves } from './comps';
import { newGroup, newPixelLayer, type Layer } from './document';

const all = { visible: true, position: true, look: true };

describe('laagcomposities', () => {
  const a = newPixelLayer('a'), b = newPixelLayer('b');
  const g = newGroup('g', [a]);
  const base: Layer[] = [g, b];

  it('zet zichtbaarheid en uiterlijk terug, ook in groepen', () => {
    const c = captureComp(base, 'een', all);
    const later: Layer[] = [{ ...g, children: [{ ...a, visible: false, opacity: 0.5 }] }, { ...b, blend: 'multiply' }];
    expect(compMatches(later, c)).toBe(false);
    const back = applyCompProps(later, c);
    expect(compMatches(back, c)).toBe(true);
    expect((back[0] as typeof g).children[0].visible).toBe(true);
  });

  it('kent alleen verschuivingen van lagen die verplaatst zijn', () => {
    const c = captureComp(base, 'een', all);
    const later: Layer[] = [g, { ...b, at: [10, -4] }];
    expect([...compMoves(later, c)]).toEqual([[b.id, [-10, 4]]]);
    expect(compMoves(later, { ...c, parts: { ...all, position: false } }).size).toBe(0);
  });

  it('laat nieuwe lagen met rust en respecteert wat bewaard wordt', () => {
    const c = captureComp(base, 'een', { visible: false, position: false, look: true });
    const n = newPixelLayer('nieuw');
    const later: Layer[] = [{ ...n, opacity: 0.2 }, { ...b, visible: false }];
    expect(applyCompProps(later, c)).toBe(later);
  });
});
