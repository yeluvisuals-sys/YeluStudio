import { describe, expect, it } from 'vitest';
import { cleanBlendIf, FULL_RANGE, moveHandle, packBlendIf, rangeAt } from './blendIf';

describe('overvloeien op helderheid', () => {
  it('harde grens en zachte overgang', () => {
    expect(rangeAt([0.3, 0.3, 1, 1], 0.29)).toBe(0);
    expect(rangeAt([0.3, 0.3, 1, 1], 0.3)).toBe(1);
    expect(rangeAt([0.2, 0.4, 1, 1], 0.3)).toBeCloseTo(0.5);
    expect(rangeAt([0, 0, 0.6, 0.8], 0.7)).toBeCloseTo(0.5);
    expect(rangeAt(FULL_RANGE, 1.4)).toBe(1);
  });
  it('schuifjes blijven in volgorde', () => {
    expect(moveHandle([0, 0, 0.5, 1], 0, 0.7, false)).toEqual([0.5, 0.5, 0.5, 1]);
    expect(moveHandle([0.1, 0.3, 1, 1], 0, 0.9, true)).toEqual([0.3, 0.3, 1, 1]);
    expect(moveHandle([0.1, 0.3, 0.8, 1], 2, 0.1, true)).toEqual([0.1, 0.3, 0.3, 1]);
  });
  it('kanalen die niets doen vallen weg', () => {
    expect(cleanBlendIf({ gray: { self: [0, 0, 1, 1], under: [0, 0, 1, 1] } })).toBeUndefined();
    const r = cleanBlendIf({ r: { self: [0, 0, 1, 1], under: [0, 0.2, 1, 1] } });
    expect(r).toBeDefined();
    expect([...packBlendIf(r!).slice(12, 16)].map((v) => +v.toFixed(2))).toEqual([0, 0.2, 1, 1]);
  });
});
