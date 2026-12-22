import { describe, expect, it } from 'vitest';
import { cm, measure, rgbToHsb, snap45 } from './measure';

describe('meetlat', () => {
  it('meet lengte, hoek en de draaiing om recht te zetten', () => {
    const m = measure([0, 0], [100, 10]);
    expect(m.length).toBeCloseTo(100.5, 1);
    expect(m.angle).toBeCloseTo(-5.71, 2);
    expect(m.level).toBeCloseTo(-5.71, 2);
    // bijna loodrecht, van onder naar boven getrokken
    expect(measure([0, 100], [5, 0]).level).toBeCloseTo(-2.86, 2);
    expect(measure([10, 0], [0, 0]).level).toBeCloseTo(0);
  });
  it('klikt met Shift vast op 45 graden', () => {
    const p = snap45([0, 0], [10, 1]);
    expect(p[1]).toBeCloseTo(0);
  });
  it('rekent om naar centimeter en HSB', () => {
    expect(cm(300, 300)).toBeCloseTo(2.54);
    expect(rgbToHsb([1, 0.5, 0]).map(Math.round)).toEqual([30, 100, 100]);
    expect(rgbToHsb([0.2, 0.2, 0.2]).map(Math.round)).toEqual([0, 0, 20]);
  });
});
