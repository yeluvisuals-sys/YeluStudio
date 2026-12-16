import { describe, expect, it } from 'vitest';
import { fromHalf, toHalf } from './half';

describe('half float', () => {
  it('bekende waarden', () => {
    expect(toHalf(0)).toBe(0);
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(0.5)).toBe(0x3800);
    expect(toHalf(-2)).toBe(0xc000);
    expect(fromHalf(0x3c00)).toBe(1);
    expect(fromHalf(0x3555)).toBeCloseTo(0.333, 3);
  });
  it('heen en terug binnen de nauwkeurigheid van 16 bit', () => {
    for (let i = 0; i <= 1000; i++) {
      const v = i / 1000;
      expect(Math.abs(fromHalf(toHalf(v)) - v)).toBeLessThanOrEqual(Math.max(v, 6e-5) * 0.0005 + 1e-7);
    }
  });
  it('kleine getallen (subnormaal) en overloop', () => {
    expect(fromHalf(toHalf(1e-5))).toBeCloseTo(1e-5, 6);
    expect(fromHalf(toHalf(1e6))).toBe(Infinity);
  });
});
