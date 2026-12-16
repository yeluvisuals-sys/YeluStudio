import { describe, expect, it } from 'vitest';
import { RAW_DEFAULTS } from '../shared/api';
import { applyPreset, lookOf } from './presets';

describe('voorinstellingen', () => {
  it('neemt alleen bekende instellingen van het juiste soort over', () => {
    const cur = { ...RAW_DEFAULTS, exposure: 1, contrast: 20 };
    const r = applyPreset(cur, {
      contrast: -30,
      hslSat: [0, -100, 0, 0, 0, 0, 0, 0],
      hslHue: [1, 2], // verkeerde lengte
      clarity: 'veel', // geen getal
      onbekend: 5,
      gradeShadows: { hue: 220, sat: 10, x: 9 },
      pointCurve: [[0, 0], [128, 160], [255, 255]],
      geometry: { upright: 'auto', guides: [{ x: 1 }], lensProfile: true },
    });
    expect(r.exposure).toBe(1);
    expect(r.contrast).toBe(-30);
    expect(r.hslSat[1]).toBe(-100);
    expect(r.hslHue).toEqual(RAW_DEFAULTS.hslHue);
    expect(r.clarity).toBe(0);
    expect((r as any).onbekend).toBeUndefined();
    expect(r.gradeShadows).toEqual({ hue: 220, sat: 10, lum: 0 });
    expect(r.pointCurve).toHaveLength(3);
    expect(r.geometry.upright).toBe('auto');
    expect(r.geometry.guides).toEqual(RAW_DEFAULTS.geometry.guides);
  });

  it('een eigen preset bewaart de look zonder lens en perspectief', () => {
    const l = lookOf({ ...RAW_DEFAULTS, exposure: 0.5 });
    expect(l.exposure).toBe(0.5);
    expect('geometry' in l).toBe(false);
    expect(applyPreset(RAW_DEFAULTS, l as any).exposure).toBe(0.5);
  });
});
