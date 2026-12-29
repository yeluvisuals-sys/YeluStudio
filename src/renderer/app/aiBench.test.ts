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
