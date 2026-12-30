import { describe, expect, it } from 'vitest';
import { placeSparkles, sparkleAt, strokeWidth } from './sparkles';

const box = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) =>
  Float32Array.from({ length: w * h }, (_, i) => { const x = i % w, y = (i / w) | 0; return x >= x0 && x < x1 && y >= y0 && y < y1 ? 1 : 0; });

describe('glinsteringen', () => {
  it('meet de dikte van een streek', () => {
    const w = strokeWidth(box(120, 500, 40, 20, 80, 480), 120, 500);
    expect(w).toBeGreaterThan(35);
    expect(w).toBeLessThan(43);
  });
  it('zet ze op de hoeken, niet op rechte randen, en niet op elkaar', () => {
    const p = placeSparkles(box(200, 300, 60, 40, 140, 260), 200, 300, 80, { count: 9, size: 1, angle: 45 });
    expect(p.length).toBe(2); // boven en onder: twee hoeken van dezelfde streek liggen te dicht bij elkaar
    for (const s of p) expect(Math.min(Math.abs(s.x - 60), Math.abs(s.x - 140)) + Math.min(Math.abs(s.y - 40), Math.abs(s.y - 260))).toBeLessThan(8);
    expect(p[0].y).toBeLessThan(100);
  });
  it('is fel in het midden en langs de stralen, en leeg ernaast', () => {
    const s = { x: 100, y: 100, r: 80, angle: 45 };
    expect(sparkleAt(s, 100, 100)).toBe(1);
    expect(sparkleAt(s, 125, 75)).toBeGreaterThan(0.3);
    expect(sparkleAt(s, 135, 100)).toBeLessThan(0.05);
    expect(sparkleAt(s, 181, 100)).toBe(0);
  });
});
