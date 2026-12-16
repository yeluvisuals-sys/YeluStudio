import { describe, expect, it } from 'vitest';
import { PulledString } from './smoothing';

describe('vloeiing (touwtje)', () => {
  it('zonder straal volgt het penseel de muis exact', () => {
    const s = new PulledString(0);
    expect(s.push([1, 2])).toEqual([1, 2]);
    expect(s.push([5, 7])).toEqual([5, 7]);
  });
  it('trilling binnen de straal wordt genegeerd', () => {
    const s = new PulledString(10);
    s.push([0, 0]);
    expect(s.push([3, 4])).toBeNull();
    expect(s.push([-6, 0])).toBeNull();
  });
  it('verder dan de straal: penseel komt tot op de straal', () => {
    const s = new PulledString(10);
    s.push([0, 0]);
    const p = s.push([30, 0])!;
    expect(p[0]).toBeCloseTo(20);
    expect(p[1]).toBeCloseTo(0);
  });
  it('een bevende lijn wordt rechter', () => {
    const s = new PulledString(8);
    const ys: number[] = [];
    s.push([0, 0]);
    for (let x = 1; x <= 200; x++) {
      const p = s.push([x, x % 2 ? 5 : -5]);
      if (p) ys.push(p[1]);
    }
    expect(Math.max(...ys.map(Math.abs))).toBeLessThan(2);
  });
});
