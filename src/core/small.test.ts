import { describe, expect, it } from 'vitest';
import { evalSum } from './sum';
import { findAll } from './findText';
import { guideSplit, pxPer } from './units';

describe('kleine hulpjes', () => {
  it('rekent sommen uit', () => {
    expect(['300/2', '1920 x 2 + 10', '12,5*2', '-(3+4)*2', '10-4-3', '100:4'].map(evalSum)).toEqual([150, 3850, 25, -14, 3, 25]);
    expect(['300/', 'a', '', '1/0', '(2', '2 3a'].map(evalSum)).toEqual([null, null, null, null, null, null]);
  });
  it('zoekt tekst', () => {
    expect(findAll('Auto auto autoweg', 'auto', { match: false, whole: false })).toEqual([0, 5, 10]);
    expect(findAll('Auto auto autoweg', 'auto', { match: true, whole: true })).toEqual([5]);
    expect(findAll('aaaa', 'aa', { match: true, whole: false })).toEqual([0, 2]);
  });
  it('verdeelt hulplijnen', () => {
    expect(guideSplit(1200, 3, 30, 60)).toEqual([60, 400, 430, 770, 800, 1140]);
    expect(guideSplit(100, 0, 0, 10)).toEqual([10, 90]);
    expect(pxPer('pt', 300)).toBeCloseTo(4.1667, 3);
    expect(pxPer('cm', 254)).toBe(100);
  });
});
