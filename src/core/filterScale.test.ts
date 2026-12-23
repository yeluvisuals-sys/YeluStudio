import { describe, expect, it } from 'vitest';
import { scaleFilter } from './filterScale';

describe('filterinstellingen voor een verkleind voorbeeld', () => {
  it('laat alles staan op volle grootte', () => {
    const p = { filter: 'gaussianBlur', radius: 8 };
    expect(scaleFilter(p, 0)).toEqual({ params: p, rough: false });
  });
  it('schaalt maten in pixels en laat de rest met rust', () => {
    expect(scaleFilter({ filter: 'unsharpMask', radius: 8, amount: 80, threshold: 2 }, 2)).toEqual({ params: { filter: 'unsharpMask', radius: 2, amount: 80, threshold: 2 }, rough: false });
    expect(scaleFilter({ filter: 'offset', horizontal: -400, vertical: 0 }, 3).params).toMatchObject({ horizontal: -50, vertical: 0 });
  });
  it('schaalt merktekens zonder het origineel te wijzigen', () => {
    const p = { filter: 'fieldBlur', pins: [{ x: 0.5, y: 0.5, blur: 40 }] };
    expect(scaleFilter(p, 2).params.pins).toEqual([{ x: 0.5, y: 0.5, blur: 10 }]);
    expect(p.pins[0].blur).toBe(40);
  });
  it('meldt wanneer verkleind maar een benadering is', () => {
    expect(scaleFilter({ filter: 'findEdges' }, 1).rough).toBe(true);
    expect(scaleFilter({ filter: 'median', radius: 2 }, 2).rough).toBe(true);
    expect(scaleFilter({ filter: 'median', radius: 20 }, 2).rough).toBe(false);
    expect(scaleFilter({ filter: 'mosaic', cellSize: 4 }, 2)).toEqual({ params: { filter: 'mosaic', cellSize: 2 }, rough: true });
    expect(scaleFilter({ filter: 'twirl', angle: 50 }, 3).rough).toBe(false);
  });
  it('verzwakt korrel zoals verkleinen dat doet', () => {
    expect(scaleFilter({ filter: 'addNoise', amount: 40 }, 2).params.amount).toBe(10);
  });
});
