import { expect, test } from 'vitest';
import { drawWires, joinWires, type Wire } from './wireShapes';

const line = (x0: number, y0: number, x1: number, y1: number): Wire => ({ width: 3, points: Array.from({ length: 11 }, (_, i) => [x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10]) });

test('stukken rond een kruising worden weer twee kabels', () => {
  // twee kabels die elkaar in (500, 100) kruisen, met een gat van 80 px rond de kruising
  const out = joinWires([line(0, 80, 460, 98.4), line(540, 101.6, 1000, 120), line(1000, 80, 540, 98.4), line(460, 101.6, 0, 120)], 120);
  expect(out).toHaveLength(2);
  for (const w of out) {
    const y = w.points.map((p) => p[1]);
    expect(Math.abs(y[0] - y[y.length - 1])).toBeCloseTo(40);
  }
});

test('kabels naast elkaar blijven apart', () => {
  expect(joinWires([line(0, 100, 400, 100), line(430, 140, 900, 140)], 120)).toHaveLength(2);
});

test('masker volgt de kabel', () => {
  const m = drawWires([line(0, 10, 40, 10)], { x: 0, y: 0, w: 40, h: 20 }, 1);
  expect(m[10 * 40 + 20]).toBe(1);
  expect(m[2 * 40 + 20]).toBe(0);
});
