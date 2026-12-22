import { describe, expect, it } from 'vitest';
import { frameMap, type Frame } from './frame';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const f = (h: number[], zoom: number, center: [number, number] = [0, 0]): Frame => ({ h, zoom, center, aspect: 1 });

describe('plaatsing', () => {
  it('zoom rond het midden', () => {
    const m = frameMap(f(I, 1), f(I, 2), 300, 200);
    expect(m([0.5, 0.5])).toEqual([0.5, 0.5]);
    expect(m([0.6, 0.5])[0]).toBeCloseTo(0.7);
  });
  it('heen en terug met draaiing en verschuiving', () => {
    const a = 0.2, R = [Math.cos(a), -Math.sin(a), 0.02, Math.sin(a), Math.cos(a), 0, 0.05, 0, 1];
    const A = f(I, 1), B = f(R, 1.3, [0.05, -0.02]);
    const p = frameMap(B, A, 300, 200)(frameMap(A, B, 300, 200)([0.3, 0.7]));
    expect(p[0]).toBeCloseTo(0.3, 6);
    expect(p[1]).toBeCloseTo(0.7, 6);
  });
});
