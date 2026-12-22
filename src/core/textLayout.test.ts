import { describe, expect, it } from 'vitest';
import type { TextInfo } from './document';
import { corner } from './path';
import { layoutLines, nearestOnPath, placeText, replaceText, styleAt, styleRange, type Measure } from './textLayout';

// elk teken is precies half zo breed als de lettergrootte
const m: Measure = { width: (t, s) => t.length * (s.size / 2 + s.tracking), metrics: (s) => ({ asc: s.size * 0.8, desc: s.size * 0.2 }) };
const T = (content: string, x: Partial<TextInfo> = {}): TextInfo => ({ font: 'Arial', size: 20, bold: false, italic: false, color: '#ffffff', align: 'left', leading: 1, tracking: 0, content, x: 0, y: 0, vertical: false, ...x });
const parts = (i: TextInfo) => layoutLines(i, m).map((l) => i.content.slice(l.start, l.end));

describe('opmaak per stuk', () => {
  it('geldt alleen voor het gekozen woord en verdwijnt weer', () => {
    const a = styleRange(T('een twee drie'), 4, 8, { bold: true, color: '#ff0000' });
    expect(a.runs).toEqual([{ n: 4 }, { n: 4, s: { bold: true, color: '#ff0000' } }, { n: 5 }]);
    expect(styleAt(a, 5).bold).toBe(true);
    expect(styleAt(a, 8).bold).toBe(false);
    expect(styleRange(styleRange(a, 4, 8, { bold: false }), 4, 8, { color: '#ffffff' }).runs).toBeUndefined();
    expect(styleRange(a, 0, 0, { bold: false, color: '#00ff00' }).runs).toBeUndefined();
  });
  it('schuift mee bij typen en wissen', () => {
    const a = styleRange(T('een twee drie'), 4, 8, { size: 40 });
    expect(replaceText(a, 8, 8, 'X').runs).toEqual([{ n: 4 }, { n: 5, s: { size: 40 } }, { n: 5 }]);
    expect(replaceText(a, 0, 4, '').runs).toEqual([{ n: 4, s: { size: 40 } }, { n: 5 }]);
    expect(replaceText(a, 3, 9, '').runs).toBeUndefined();
  });
  it('de grootste letter bepaalt de regelhoogte', () => {
    const l = layoutLines(styleRange(T('ab\ncd'), 0, 1, { size: 40 }), m);
    expect(l.map((x) => x.lh)).toEqual([40, 20]);
    expect(l[0].base).toBe(32);
    expect(l[1].top).toBe(40);
    expect(l[0].pieces[1].x).toBe(20);
  });
});

describe('terugloop', () => {
  it('breekt op woorden en houdt alle tekens', () => {
    const i = T('een twee drie\nvier', { box: 75 });
    expect(parts(i)).toEqual(['een ', 'twee ', 'drie', 'vier']);
    expect(parts(T('een twee drie', { box: 90 }))).toEqual(['een twee ', 'drie']);
  });
  it('breekt een te lang woord af en loopt niet vast in een heel smal vak', () => {
    expect(parts(T('abcdefgh', { box: 30 }))).toEqual(['abc', 'def', 'gh']);
    expect(parts(T('abc', { box: 1 }))).toEqual(['a', 'b', 'c']);
  });
  it('lijnt uit binnen het vak zonder de spatie op het einde mee te tellen', () => {
    const p = placeText(T('een twee', { box: 60, align: 'right' }), m);
    expect(p.glyphs.map((g) => g.x)).toEqual([30, 20]);
  });
});

describe('tekst op een pad', () => {
  const line = { closed: false, anchors: [corner([0, 0]), corner([100, 0]), corner([100, 100])] };
  it('volgt de richting van het pad en laat weg wat er niet op past', () => {
    const p = placeText(T('abcdefghijklmnopqrstuvwxyz', { path: { sp: line, start: 0 } }), m);
    expect(p.glyphs.length).toBe(20);
    expect(p.glyphs[0]).toMatchObject({ x: 5, y: 0, a: 0 });
    expect(p.glyphs[10].x).toBe(100);
    expect(p.glyphs[10].a).toBeCloseTo(Math.PI / 2);
  });
  it('vindt de dichtste plaats en loopt rond op een gesloten pad', () => {
    expect(nearestOnPath(line, [103, 40])).toEqual({ at: 140, dist: 3 });
    const sq = { closed: true, anchors: [corner([0, 0]), corner([100, 0]), corner([100, 100]), corner([0, 100])] };
    expect(placeText(T('abcd', { path: { sp: sq, start: 390 } }), m).glyphs.map((g) => Math.round(g.x + g.y))).toEqual([5, 5, 15, 25]);
  });
});
