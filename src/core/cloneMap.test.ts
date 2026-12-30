import { describe, expect, it } from 'vitest';
import { cloneMatrix, pureShift, type CloneSpec } from './cloneMap';
import { applyH } from './homography';
import { fillLoops } from './fillLoops';

const base: CloneSpec = { src: [100, 50], dst: [300, 200], scale: 1, angle: 0, flipX: false, flipY: false };
const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

describe('kloonbron', () => {
  it('verschuift, schaalt, draait en spiegelt rond het bronpunt', () => {
    expect(pureShift(base)).toEqual([-200, -150]);
    near(applyH(cloneMatrix(base)!, [310, 220]), [110, 70]);
    expect(pureShift({ ...base, scale: 2 })).toBeNull();
    near(applyH(cloneMatrix({ ...base, scale: 2 })!, [310, 220]), [105, 60]);
    // kopie 90° met de klok mee: wat in de bron rechts ligt, ligt in de kopie onder
    near(applyH(cloneMatrix({ ...base, angle: 90 })!, [300, 210]), [110, 50]);
    near(applyH(cloneMatrix({ ...base, flipX: true })!, [310, 220]), [90, 70]);
    near(applyH(cloneMatrix({ ...base, flipY: true })!, [310, 220]), [110, 30]);
  });
  it('blijft in het vlak bij perspectief', () => {
    const quad: [number, number][] = [[100, 100], [500, 200], [500, 400], [100, 500]];
    const m = cloneMatrix({ ...base, src: [150, 300], dst: [400, 300], quad })!;
    near(applyH(m, [400, 300]), [150, 300]);
    // dichter bij de kijker (links) is hetzelfde stuk groter
    const a = applyH(m, [400, 310]);
    expect(a[1] - 300).toBeGreaterThan(12);
    // evenwijdig aan het vlak blijft de horizontale middenlijn een lijn
    expect(cloneMatrix({ ...base, quad: [[0, 0], [1, 0], [2, 0], [3, 0]] })).toBeNull();
  });
});

describe('lus', () => {
  it('vult alleen wat omsloten is', () => {
    const w = 9, m = new Float32Array(81);
    for (let i = 2; i <= 6; i++) m[2 * w + i] = m[6 * w + i] = m[i * w + 2] = m[i * w + 6] = 1;
    fillLoops(m, w, 9);
    expect(m[4 * w + 4]).toBe(1);
    expect(m[0]).toBe(0);
    const open = new Float32Array(81);
    for (let i = 2; i <= 6; i++) open[2 * w + i] = open[i * w + 2] = open[i * w + 6] = 1;
    fillLoops(open, w, 9);
    expect(open[4 * w + 4]).toBe(0);
  });
});
