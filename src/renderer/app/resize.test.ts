import { describe, expect, it, vi } from 'vitest';
vi.mock('../doc/cropOps', () => ({ resizeDocument: vi.fn(), canvasDocument: vi.fn() }));
import { canvasTarget, resizeTarget } from './resize';
import { cropPoint, uncropPoint } from '../../core/crop';

const base = { type: 'resize' as const, nl: '', interp: 'auto', ppi: 300 };
describe('beeldgrootte', () => {
  it('rekent procent, lange zijde en vaste maten om', () => {
    expect(resizeTarget({ ...base, percent: [50, 25] }, 4000, 2000)).toEqual([2000, 500]);
    expect(resizeTarget({ ...base, long: 1000 }, 2000, 4000)).toEqual([500, 1000]);
    expect(resizeTarget({ ...base, size: [10.4, 20.6] }, 1, 1)).toEqual([10, 21]);
  });
  it('schaalt punten heen en terug', () => {
    const c = { angle: 0, x: 0, y: 0, w: 200, h: 50, W: 100, H: 100, scale: 'auto' };
    expect(cropPoint(c, [50, 50])).toEqual([100, 25]);
    expect(uncropPoint(c, [100, 25])).toEqual([50, 50]);
  });
});
describe('canvasgrootte', () => {
  it('plaatst het oude beeld volgens het ankerpunt', () => {
    expect(canvasTarget({ size: [200, 100], anchor: [0.5, 1] }, 100, 80)).toEqual({ w: 200, h: 100, ox: 50, oy: 20 });
    expect(canvasTarget({ size: [50, 40], anchor: [0, 0.5] }, 100, 80)).toEqual({ w: 50, h: 40, ox: 0, oy: -20 });
  });
  it('voegt een rand toe', () => {
    expect(canvasTarget({ pad: [10, 20, 30, 40], anchor: [0, 0] }, 100, 80)).toEqual({ w: 140, h: 140, ox: 10, oy: 20 });
  });
});
