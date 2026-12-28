import { describe, expect, it } from 'vitest';
import { joinStops, plainStops, splitStops } from '../../core/gradient';
import { aimFx, fxList, patchFx, putFx, turn } from '../doc/styleLive';
import { parseAcv, writeAcv } from './psFiles';

describe('curvebestanden (.acv)', () => {
  it('gaat heen en terug', () => {
    const c = { rgb: [[0, 0], [0.4, 0.8], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0.2], [1, 1]], b: [[0, 0], [1, 1]] } as any;
    const back = parseAcv(writeAcv(c)) as any;
    expect(back.rgb).toHaveLength(3);
    for (let i = 0; i < 3; i++) for (const j of [0, 1]) expect(back.rgb[i][j]).toBeCloseTo(c.rgb[i][j], 2);
    expect(back.g[0][1]).toBeCloseTo(0.2, 2);
  });
  it('weigert andere bestanden zonder vast te lopen', () => {
    expect(() => parseAcv(new Uint8Array([1, 2, 3]).buffer)).toThrow();
    expect(() => parseAcv(new Uint8Array([0, 4, 0, 1, 0, 9, 0, 0]).buffer)).toThrow();
  });
});

describe('verlooppunten', () => {
  const colors = [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }];
  const alphas = [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 0.5, hex: '#000000', alpha: 0 }, { pos: 1, hex: '#000000', alpha: 1 }];
  it('kleur en dekking blijven apart', () => {
    const s = splitStops(joinStops(colors, alphas));
    expect(s.colors.map((x) => x.pos)).toEqual([0, 1]);
    expect(s.alphas.map((x) => x.alpha)).toEqual([1, 0, 1]);
  });
  it('wordt voor eenvoudige verlopen herleid tot hoogstens zoveel punten', () => {
    const p = plainStops(joinStops(colors, alphas), 8);
    expect(p.length).toBeLessThanOrEqual(8);
    expect(p.some((x) => x.alpha < 0.05)).toBe(true);
    expect(p.every((x) => !x.k)).toBe(true);
  });
});

describe('effecten aanpassen', () => {
  it('houdt een tweede effect apart van het eerste', () => {
    let s = putFx({}, 'dropShadow', 0, { enabled: true, distance: 5 } as any);
    s = putFx(s, 'dropShadow', 1, { enabled: true, distance: 9 } as any);
    s = patchFx(s, 'dropShadow', 1, { distance: 20 });
    expect(fxList(s, 'dropShadow').map((f) => f.distance)).toEqual([5, 20]);
  });
  it('globaal licht draait mee, eigen licht niet', () => {
    let s = putFx({}, 'dropShadow', 0, { enabled: true, global: true, angle: 10 } as any);
    s = putFx(s, 'innerShadow', 0, { enabled: true, global: true, angle: 10 } as any);
    s = putFx(s, 'bevel', 0, { enabled: true, angle: 10, altitude: 30 } as any);
    s = aimFx(s, 'dropShadow', 0, 77);
    expect([s.dropShadow!.angle, s.innerShadow!.angle, s.bevel!.angle]).toEqual([77, 77, 10]);
  });
  it('hoeken blijven tussen -180 en 180', () => expect([turn(270), turn(-190), turn(45)]).toEqual([-90, 170, 45]));
});
