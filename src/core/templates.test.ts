import { describe, expect, it } from 'vitest';
import { TEMPLATES, templateById } from './templateList';
import { formatFor, framePath, reflow, subBounds, TEMPLATE_FORMATS, templateFields, type TemplateLayer } from './templates';

const numbers = (v: unknown): number[] => (typeof v === 'number' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(numbers) : []);

describe('kant-en-klare ontwerpen', () => {
  it('zijn er 55, elk met een eigen id, naam en indeling', () => {
    expect(TEMPLATES).toHaveLength(55);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(55);
    expect(new Set(TEMPLATES.map((t) => t.nl)).size).toBe(55);
    for (const c of ['poster', 'post', 'story'] as const) expect(TEMPLATES.some((t) => t.cat === c)).toBe(true);
  });
  it('hebben minstens één tekst om in te vullen, en elk veld maar één keer', () => {
    for (const t of TEMPLATES) {
      const f = templateFields(t);
      expect(f.texts.length, t.id).toBeGreaterThan(0);
      expect(new Set(f.texts.map((x) => x.id)).size).toBe(f.texts.length);
      for (const x of f.texts) expect(x.text.trim(), `${t.id} ${x.id}`).not.toBe('');
    }
  });
  it('geven in elk formaat geldige maten', () => {
    for (const t of TEMPLATES) for (const f of TEMPLATE_FORMATS) {
      const list = reflow(t.layers(), t, f);
      expect(numbers(list).every(Number.isFinite), `${t.id} ${f.id}`).toBe(true);
      for (const l of list) if (l.k === 'photo') expect(Math.min(l.w, l.h), `${t.id} ${f.id}`).toBeGreaterThan(10);
    }
  });
  it('veranderen niet in hun eigen formaat', () => {
    const t = templateById('te-koop')!, f = formatFor(t.cat), k = f.w / t.w;
    const a = t.layers().find((l) => l.k === 'photo')!, b = reflow(t.layers(), t, f).find((l) => l.k === 'photo')!;
    expect(b.k === 'photo' && a.k === 'photo' && Math.abs(b.w - a.w * k)).toBeLessThan(2);
  });
});

describe('reflow', () => {
  const from = { w: 1000, h: 1000 }, to = { w: 1000, h: 2000 };
  const text = (y: number): TemplateLayer => ({ k: 'text', t: 'a', x: 50, y, size: 40 });
  it('houdt de afstand tot de randen', () => {
    const [a, b] = reflow([text(50), text(950)], from, to) as { y: number }[];
    expect(a.y).toBeCloseTo(50);
    expect(b.y).toBeCloseTo(1950);
  });
  it('houdt een groep met hetzelfde punt bij elkaar', () => {
    const [a, b] = reflow([{ ...text(480), pin: [500, 500] }, { ...text(560), pin: [500, 500] }] as TemplateLayer[], from, to) as { y: number }[];
    expect(b.y - a.y).toBeCloseTo(80);
  });
  it('rekt een vlak van rand tot rand mee', () => {
    const sq = (x: number, y: number) => ({ p: [x, y], i: [x, y], o: [x, y] }) as never;
    const [l] = reflow([{ k: 'shape', subs: [{ closed: true, anchors: [sq(0, 0), sq(1000, 0), sq(1000, 1000), sq(0, 1000)] }] }], from, to);
    expect(l.k === 'shape' && subBounds(l.subs)).toEqual({ x: 0, y: 0, w: 1000, h: 2000 });
  });
  it('zet een eigen kadervorm om naar pixels', () => {
    const p = framePath({ w: 200, h: 100, subs: [{ closed: true, anchors: [{ p: [0.5, 0.5], i: [0.5, 0.5], o: [1, 1] }] }] })!;
    expect(p[0].anchors[0]).toEqual({ p: [100, 50], i: [100, 50], o: [200, 100] });
  });
});
