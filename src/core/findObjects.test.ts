import { describe, expect, it } from 'vitest';
import { toHalf } from './half';
import { agreement, blobs, pickBlobs } from './findObjects';

describe('voorwerpen in een grof masker', () => {
  const w = 600, h = 300, m = new Uint16Array(w * h), one = toHalf(1);
  const fill = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = one; };
  fill(300, 100, 500, 220);
  fill(30, 120, 120, 200);
  fill(580, 10, 586, 16); // spikkel
  const b = blobs(m, w, h, 1000, 50);
  it('vindt vakken en punten in fotopixels, zonder spikkels', () => {
    expect(b).toHaveLength(2);
    [1300, 150, 1500, 270].forEach((v, i) => expect(Math.abs(b[0].box[i] - v)).toBeLessThanOrEqual(3));
    expect(b[0].point[1]).toBeGreaterThan(190);
    expect(b[0].point[1]).toBeLessThan(230);
  });
  it('kiest wat de opdracht bedoelt', () => {
    expect(pickBlobs(b, 'wagen')).toEqual([b[0]]);
    expect(pickBlobs(b, 'linkse wagen')).toEqual([b[1]]);
    expect(pickBlobs(b, "auto's")).toHaveLength(2);
    expect(pickBlobs(b, 'wagens')).toHaveLength(2);
    expect(pickBlobs([], 'wagen')).toEqual([]);
    expect(agreement(b[0], b[0].box)).toBe(1);
    expect(agreement(b[0], b[1].box)).toBe(0);
  });
});
