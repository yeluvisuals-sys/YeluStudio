import { describe, expect, it } from 'vitest';
import { cropPoint, inside, largest, roundRect, shrinkToFit, suggestCrop, toward, uncropPoint } from './crop';

describe('bijsnijden', () => {
  it('punten gaan heen en terug, ook gedraaid', () => {
    const c = { angle: 7, x: 40, y: 30, w: 300, h: 200, W: 600, H: 400 };
    const p = uncropPoint(c, cropPoint(c, [123, 77]));
    expect(p[0]).toBeCloseTo(123, 6);
    expect(p[1]).toBeCloseTo(77, 6);
    // met de klok mee: een punt rechts van het midden zakt
    expect(cropPoint({ ...c, x: 0, y: 0 }, [600, 200])[1]).toBeGreaterThan(200);
  });
  it('grootste kader zonder lege hoeken', () => {
    expect(largest(600, 400, 0)).toEqual({ x: 0, y: 0, w: 600, h: 400 });
    const r = largest(600, 400, 5);
    expect(inside(600, 400, 5, r)).toBe(true);
    expect(inside(600, 400, 5, { x: r.x - 3, y: r.y - 3, w: r.w + 6, h: r.h + 6 })).toBe(false);
    expect(r.w / r.h).toBeCloseTo(1.5, 5);
    const q = largest(600, 400, 0, 1);
    expect([q.w, q.h]).toEqual([400, 400]);
  });
  it('slepen stopt aan de rand en afronden blijft binnen de foto', () => {
    const r = toward(600, 400, 0, { x: 100, y: 100, w: 200, h: 200 }, { x: 500, y: 100, w: 200, h: 200 });
    expect(r.x + r.w).toBeCloseTo(600, 1);
    expect(roundRect(600, 400, 0, r)).toEqual({ x: 400, y: 100, w: 200, h: 200 });
    expect(inside(600, 400, 12, shrinkToFit(600, 400, 12, { x: 0, y: 0, w: 600, h: 400 }))).toBe(true);
  });
  it('voorstel houdt een gezicht heel in beeld, dicht bij een derdelijn', () => {
    const f = { x: 700, y: 250, w: 100, h: 130, weight: 1, face: true };
    const r = suggestCrop(1500, 1000, 0, 1.5, [f]);
    expect(inside(1500, 1000, 0, r)).toBe(true);
    expect(r.x < f.x && r.x + r.w > f.x + f.w && r.y < f.y && r.y + r.h > f.y + f.h).toBe(true);
    const py = (f.y + f.h * 0.4 - r.y) / r.h;
    expect(Math.abs(py - 1 / 3)).toBeLessThan(0.05);
    expect(suggestCrop(1500, 1000, 0, 1.5, [])).toEqual({ x: 0, y: 0, w: 1500, h: 1000 });
  });
});
