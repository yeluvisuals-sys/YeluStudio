import { describe, expect, it } from 'vitest';
import { bez, corner, flatten, hitTest, insertAnchor, moveHandle, segments, toggleCorner, type Anchor, type SubPath, type VectorPath } from './path';

const K = 0.5522847498;
function circle(cx: number, cy: number, r: number): SubPath {
  const a = (x: number, y: number, ix: number, iy: number, ox: number, oy: number): Anchor => ({ p: [x, y], i: [ix, iy], o: [ox, oy] });
  return {
    closed: true,
    anchors: [
      a(cx + r, cy, cx + r, cy - K * r, cx + r, cy + K * r),
      a(cx, cy + r, cx + K * r, cy + r, cx - K * r, cy + r),
      a(cx - r, cy, cx - r, cy + K * r, cx - r, cy - K * r),
      a(cx, cy - r, cx - K * r, cy - r, cx + K * r, cy - r),
    ],
  };
}
const area = (p: [number, number][]) => Math.abs(p.reduce((s, q, k) => { const n = p[(k + 1) % p.length]; return s + q[0] * n[1] - n[0] * q[1]; }, 0) / 2);

describe('paden', () => {
  it('benadert een cirkel nauwkeurig', () => {
    const pts = flatten(circle(200, 200, 100));
    expect(Math.abs(area(pts) - Math.PI * 1e4) / (Math.PI * 1e4)).toBeLessThan(0.002);
    for (const q of pts) expect(Math.abs(Math.hypot(q[0] - 200, q[1] - 200) - 100)).toBeLessThan(0.35);
  });
  it('rechte lijnen tussen hoekpunten blijven exact', () => {
    const sp: SubPath = { closed: true, anchors: [corner([0, 0]), corner([10, 0]), corner([10, 10])] };
    expect(flatten(sp)).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect(area(flatten(sp))).toBe(50);
  });
  it('een punt invoegen verandert de vorm niet', () => {
    const sp = circle(0, 0, 50);
    const ins = insertAnchor(sp, 1, 0.3);
    expect(ins.anchors.length).toBe(5);
    const before = segments(sp)[1];
    const mid = bez(before, 0.3);
    expect(ins.anchors[2].p[0]).toBeCloseTo(mid[0], 6);
    expect(ins.anchors[2].p[1]).toBeCloseTo(mid[1], 6);
    const s2 = segments(ins);
    const q = bez(s2[2], 0.5); // ligt nog op dezelfde kromme
    expect(Math.hypot(q[0], q[1])).toBeCloseTo(50, 0);
  });
  it('raakt handgrepen, ankers en segmenten', () => {
    const path: VectorPath = { id: 'p', name: 'Pad 1', subpaths: [circle(100, 100, 50)] };
    expect(hitTest(path, [150, 100], 3)).toEqual({ kind: 'anchor', sub: 0, idx: 0 });
    expect(hitTest(path, [150, 100 + K * 50], 3, [{ sub: 0, idx: 0 }])).toEqual({ kind: 'out', sub: 0, idx: 0 });
    const h = hitTest(path, [100 + 50 * Math.SQRT1_2, 100 + 50 * Math.SQRT1_2], 2);
    expect(h?.kind).toBe('segment');
    expect(hitTest(path, [100, 100], 3)).toBeNull();
  });
  it('gekoppelde handgrepen blijven in lijn', () => {
    const a: Anchor = { p: [0, 0], i: [-10, 0], o: [10, 0] };
    const m = moveHandle(a, 'out', [0, 20], true);
    expect(m.i[0]).toBeCloseTo(0, 9);
    expect(m.i[1]).toBeCloseTo(-10, 9);
    expect(moveHandle(a, 'out', [0, 20], false).i).toEqual([-10, 0]);
  });
  it('hoekpunt en glad punt wisselen', () => {
    const sp: SubPath = { closed: false, anchors: [corner([0, 0]), corner([30, 0]), corner([60, 0])] };
    const s = toggleCorner(sp, 1);
    expect(s.anchors[1].o[0]).toBeGreaterThan(30);
    expect(toggleCorner(s, 1).anchors[1]).toEqual(corner([30, 0]));
  });
});

import { fitFreehand, simplifyPoints, throughPoints, flatten as flat2 } from './path';

describe('vrije pen en krommingspen', () => {
  it('vereenvoudigt een rechte lijn tot twee punten', () => {
    const pts: [number, number][] = Array.from({ length: 50 }, (_, k) => [k, 2 * k + (k % 2) * 0.1]);
    expect(simplifyPoints(pts, 0.5)).toHaveLength(2);
  });
  it('krommingspen gaat door alle punten', () => {
    const pts: [number, number][] = [[0, 0], [100, 50], [200, 0], [300, 60]];
    const a = throughPoints(pts, false);
    expect(a.map((x) => x.p)).toEqual(pts);
    // glad: in- en uitgaande handgreep op één lijn
    const m = a[1];
    const cross = (m.i[0] - m.p[0]) * (m.o[1] - m.p[1]) - (m.i[1] - m.p[1]) * (m.o[0] - m.p[0]);
    expect(Math.abs(cross)).toBeLessThan(1e-6);
  });
  it('vrije hand: een cirkel wordt een gesloten pad dat dicht bij de cirkel blijft', () => {
    const pts: [number, number][] = Array.from({ length: 200 }, (_, k) => [100 + 50 * Math.cos((k / 200) * Math.PI * 2), 100 + 50 * Math.sin((k / 200) * Math.PI * 2)]);
    const sp = fitFreehand(pts, 1, true)!;
    expect(sp.closed).toBe(true);
    expect(sp.anchors.length).toBeLessThan(40);
    for (const p of flat2(sp, 0.5)) expect(Math.abs(Math.hypot(p[0] - 100, p[1] - 100) - 50)).toBeLessThan(2.5);
  });
});
