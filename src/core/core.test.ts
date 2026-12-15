import { describe, it, expect } from 'vitest';
import { blendColor, composite, BLEND_MODES } from './blend';
import { newDocument, newPixelLayer, newGroup, moveLayer, find, removeLayer, tileIds, clipBaseIndex, updateLayer } from './document';
import { History } from './history';
import { zoomAt, screenToDoc, docToScreen, fitView, lodForZoom, nextZoom } from './viewport';
import { convertColor, linearMatrix, apply } from './color';
import { eventToChord, effectiveKeymap, conflicts } from './keymap';

describe('overvloeimodi', () => {
  it('heeft 27 unieke modi met Nederlandse en Engelse naam', () => {
    expect(BLEND_MODES.length).toBe(27);
    expect(new Set(BLEND_MODES.map((b) => b.code)).size).toBe(27);
    for (const b of BLEND_MODES) expect(b.nl && b.en).toBeTruthy();
  });
  it('klassieke formules', () => {
    expect(blendColor('multiply', [0.5, 0.5, 0.5], [0.5, 1, 0])).toEqual([0.25, 0.5, 0]);
    expect(blendColor('screen', [0.5, 0.5, 0.5], [0.5, 1, 0])).toEqual([0.75, 1, 0.5]);
    expect(blendColor('difference', [0.2, 0.8, 0.5], [0.5, 0.5, 0.5])[0]).toBeCloseTo(0.3);
    expect(blendColor('overlay', [0.25, 0.75, 0.5], [0.5, 0.5, 0.5])[0]).toBeCloseTo(0.25);
  });
  it('lichtsterkte behoudt kleurtoon van de achtergrond', () => {
    const r = blendColor('luminosity', [1, 0, 0], [0.5, 0.5, 0.5]);
    expect(0.3 * r[0] + 0.59 * r[1] + 0.11 * r[2]).toBeCloseTo(0.5, 4);
  });
  it('alfa-compositing: normaal met halve dekking', () => {
    const r = composite('normal', [0, 0, 0], 1, [1, 1, 1], 0.5);
    expect(r.a).toBe(1);
    expect(r.c[0]).toBeCloseTo(0.5);
    const t = composite('multiply', [0, 0, 0], 0, [0.7, 0.7, 0.7], 1);
    expect(t.c[0]).toBeCloseTo(0.7); // op transparant werkt een modus als normaal
  });
  it('normaal laat waarden boven wit door (HDR)', () => {
    expect(composite('normal', [0, 0, 0], 1, [2, 1, 1], 1).c[0]).toBe(2);
  });
});

describe('documentmodel', () => {
  it('nieuw document met witte achtergrond als effen tegels', () => {
    const d = newDocument({ title: 't', width: 1200, height: 600, space: 'adobergb', background: [1, 1, 1, 1] });
    expect(d.layers.length).toBe(1);
    const bg = d.layers[0];
    expect(bg.kind === 'pixel' && Object.keys(bg.tiles).length).toBe(3 * 2);
    expect(tileIds(d).size).toBe(0);
  });
  it('lagen verplaatsen, ook in en uit groepen, nooit in zichzelf', () => {
    let d = newDocument({ title: 't', width: 10, height: 10, space: 'srgb', background: null });
    const a = newPixelLayer('A');
    const b = newPixelLayer('B');
    const g = newGroup('G', [b]);
    d = { ...d, layers: [a, g, ...d.layers] };
    d = moveLayer(d, a.id, g.id, 0);
    expect(find(d.layers, a.id)!.parent!.id).toBe(g.id);
    const before = d;
    d = moveLayer(d, g.id, g.id, 0);
    expect(d).toBe(before);
    d = moveLayer(d, a.id, null, 0);
    expect(d.layers[0].id).toBe(a.id);
    expect(removeLayer(d.layers, b.id).find((l) => l.id === g.id)).toBeTruthy();
  });
  it('uitknipmasker vindt de basislaag eronder', () => {
    const l = [newPixelLayer('a'), newPixelLayer('b'), newPixelLayer('c')];
    l[0].clipped = true;
    l[1].clipped = true;
    expect(clipBaseIndex(l, 0)).toBe(2);
    expect(clipBaseIndex(l, 2)).toBe(null);
  });
});

describe('geschiedenis', () => {
  it('ongedaan maken, opnieuw en tegels vrijgeven', () => {
    const released: string[] = [];
    const h = new History({ release: (ids) => released.push(...ids) });
    let d = newDocument({ title: 't', width: 600, height: 600, space: 'srgb', background: null });
    h.reset(d, 'Nieuw');
    const id = d.layers[0].id;
    d = updateLayer(d, id, { tiles: { '0,0': 'tA' } });
    h.push(d, 'Penseel');
    d = updateLayer(d, id, { tiles: { '0,0': 'tB' } });
    h.push(d, 'Penseel');
    expect(h.historyOnlyTiles()).toEqual(new Set(['tA']));
    h.undo();
    expect(h.current.layers[0].kind === 'pixel' && h.current.layers[0].tiles['0,0']).toBe('tA');
    h.undo();
    h.push(updateLayer(h.current, id, { opacity: 0.5 }), 'Dekking');
    expect(released.sort()).toEqual(['tA', 'tB']);
    expect(h.canRedo).toBe(false);
    expect(h.entries.map((e) => e.label)).toEqual(['Nieuw', 'Dekking']);
  });
});

describe('weergave', () => {
  it('scherm <-> document is omkeerbaar, ook gedraaid', () => {
    const v = { zoom: 0.37, rotation: 0.6, cx: 1000, cy: 700 };
    const [sx, sy] = docToScreen(v, 1200, 800, 123, 456);
    const [x, y] = screenToDoc(v, 1200, 800, sx, sy);
    expect(x).toBeCloseTo(123, 6);
    expect(y).toBeCloseTo(456, 6);
  });
  it('zoomen houdt het punt onder de muis vast', () => {
    const v = fitView(7008, 4672, 1400, 900);
    const before = screenToDoc(v, 1400, 900, 300, 200);
    const nv = zoomAt(v, 1400, 900, 300, 200, v.zoom * 3);
    const after = screenToDoc(nv, 1400, 900, 300, 200);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });
  it('detailniveau en zoomstappen', () => {
    expect(lodForZoom(1)).toBe(0);
    expect(lodForZoom(0.5)).toBe(1);
    expect(lodForZoom(0.2)).toBe(2);
    expect(nextZoom(1, 1)).toBe(2);
    expect(nextZoom(1, -1)).toBe(0.6667);
  });
});

describe('kleur', () => {
  it('sRGB-rood in Adobe RGB is ongeveer 0.858', () => {
    const r = convertColor([1, 0, 0], 'srgb', 'adobergb');
    expect(r[0]).toBeCloseTo(0.8584, 3);
    expect(Math.abs(r[1])).toBeLessThan(1e-3);
  });
  it('wit blijft wit, ook naar ProPhoto (D50)', () => {
    const w = convertColor([1, 1, 1], 'srgb', 'prophoto');
    for (const v of w) expect(v).toBeCloseTo(1, 4);
    const m = linearMatrix('prophoto', 'displayp3');
    const p = apply(m, [1, 1, 1]);
    for (const v of p) expect(v).toBeCloseTo(1, 4);
  });
  it('heen en terug geeft dezelfde kleur', () => {
    const c: [number, number, number] = [0.2, 0.6, 0.9];
    const back = convertColor(convertColor(c, 'displayp3', 'prophoto'), 'prophoto', 'displayp3');
    back.forEach((v, i) => expect(v).toBeCloseTo(c[i], 5));
  });
});

describe('sneltoetsen', () => {
  it('toetsen worden eenduidig genoteerd', () => {
    expect(eventToChord({ key: 'z', code: 'KeyZ', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toBe('Ctrl+Shift+Z');
    expect(eventToChord({ key: ']', code: 'BracketRight', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })).toBe(']');
    expect(eventToChord({ key: 'Shift', code: 'ShiftLeft', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBe(null);
  });
  it('conflicten worden gevonden', () => {
    const m = effectiveKeymap({ 'tool.brush': ['E'] });
    expect(conflicts(m, 'E', 'tool.brush')).toEqual(['tool.eraser']);
  });
});
