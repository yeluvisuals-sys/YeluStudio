import { describe, expect, it } from 'vitest';
import { blurSpec, gatherSpec, sharpenSpec } from './filterSpec';

const spread = (k: number[]) => k.reduce((s, w, i) => s + w * (i - (k.length >> 1)) ** 2, 0);

describe('filters op de videokaart', () => {
  it('kiest dezelfde gewichten en gemiddelden als de beeldmotor', () => {
    // uit de motor (filter_halo) overgenomen
    expect(blurSpec({ filter: 'gaussianBlur', radius: 8 })).toEqual({ boxes: [15, 15, 17] });
    expect(blurSpec({ filter: 'boxBlur', radius: 2.7 })).toEqual({ boxes: [5] });
    const small = blurSpec({ filter: 'gaussianBlur', radius: 0.5 }) as { kernel: number[] };
    expect(small.kernel).toHaveLength(7);
    expect(spread(small.kernel)).toBeCloseTo(0.25, 5);
    expect((blurSpec({ filter: 'gaussianBlur', radius: 4 }) as { kernel: number[] }).kernel).toHaveLength(25);
  });
  it('laat te grote of onbekende filters aan de motor', () => {
    expect(sharpenSpec({ filter: 'unsharpMask', amount: 100, radius: 200, threshold: 0 })).toBeNull();
    expect(gatherSpec({ filter: 'surfaceBlur', radius: 90, threshold: 15 })).toBeNull();
    expect(gatherSpec({ filter: 'median', radius: 3 }) ?? blurSpec({ filter: 'median', radius: 3 }) ?? sharpenSpec({ filter: 'median', radius: 3 })).toBeNull();
  });
});
