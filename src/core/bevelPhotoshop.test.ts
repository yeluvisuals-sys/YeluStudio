// Vergelijkt het reliëf met echte Photoshop-pixels: een dwarsdoorsnede van een rechte letterstam met
// Inner Bevel, Smooth, 1000 %, 46 px, verzachten 5, hoek 90, hoogte 32, contour Ring - Double, licht 30 %, donker 60 %.
import { expect, it } from 'vitest';
import { previewStyle } from './stylePreview';

const PS = [131, 135, 142, 150, 163, 187, 225, 252, 255, 227, 134, 121, 120, 166, 254, 255, 247, 206, 174, 159, 146, 140, 134, 131];
it('reliëf met dubbele ring heeft het verloop van Photoshop', () => {
  const w = 256, W = 110, shape = new Float32Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < W; x++) shape[y * w + 70 + x] = 1;
  const o = previewStyle({ w, h: w, shape, scale: 1, color: '#ffffff', style: { bevel: { enabled: true, kind: 'inner', technique: 'smooth', depth: 1000, size: 46, soften: 5, angle: 90, altitude: 32, highlight: 0.3, shadow: 0.6, gloss: 'ringDouble', glossAa: false } as any } });
  const at = (t: number) => o[(128 * w + 70 + Math.round(t * (W - 1))) * 4];
  // donkere rand, lichte band, donkere kern: op dezelfde plaats en even sterk
  let err = 0;
  PS.forEach((v, i) => (err += Math.abs(v - at((i + 1) / 25)) / PS.length));
  expect(err).toBeLessThan(25);
  expect(at(0.02)).toBeLessThan(140);
  expect(at(0.5)).toBeLessThan(140);
  expect(Math.max(...PS.map((_, i) => at((i + 1) / 25)))).toBeGreaterThan(245);
});
