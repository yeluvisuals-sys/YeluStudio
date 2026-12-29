import { describe, expect, it, vi } from 'vitest';
vi.mock('./store', () => ({ ui: () => ({}), setUi: () => undefined }));
import { IDLE_MS, waitForIdle } from './aiBench';

describe('AI-snelheidstest', () => {
  it('begint pas als er een tijdje niets gebeurd is', () => {
    expect(waitForIdle(1000, 0, false)).toBe(IDLE_MS - 1000);
    expect(waitForIdle(IDLE_MS + 5, 0, false)).toBe(0);
    expect(waitForIdle(IDLE_MS * 3, 0, true)).toBe(IDLE_MS);
  });
});

describe('samenvatting van de meting', () => {
  it('telt alleen wat echt sneller is', async () => {
    const { summary } = await import('./aiBench');
    const m = (engine: 'ort' | 'ov-gpu' | 'ov-cpu', tried: Record<string, { ms: number }>) => ({ model: 'x', engine, tried, version: '1' });
    expect(summary([])).toContain('rustig moment');
    expect(summary([m('ov-gpu', { ort: { ms: 1459 }, 'ov-gpu': { ms: 505 } }), m('ov-cpu', { ort: { ms: 2147 }, 'ov-cpu': { ms: 1589 } }), m('ort', { ort: { ms: 300 } })])).toBe('Gemeten: 2 van 3 berekeningen lopen 1,4 tot 2,9 keer sneller.');
    expect(summary([m('ort', { ort: { ms: 300 } }), { model: 'y', engine: null, tried: null, version: null }])).toBe('Gemeten: de gewone motor is hier het snelst. Nog te meten: 1.');
  });
});
