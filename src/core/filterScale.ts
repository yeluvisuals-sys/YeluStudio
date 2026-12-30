// Filterinstellingen omrekenen naar een verkleind beeld, voor het voorbeeld op het scherm.

type P = Record<string, any> & { filter: string };

/** Instellingen in pixels, per filter: die schalen mee met het beeld. */
const PX: Record<string, string[]> = {
  gaussianBlur: ['radius'], boxBlur: ['radius'], motionBlur: ['distance'], surfaceBlur: ['radius'], smartBlur: ['radius'],
  lensBlur: ['radius'], tiltShift: ['blur'], shapeBlur: ['radius'],
  unsharpMask: ['radius'], smartSharpen: ['radius'], highPass: ['radius'],
  median: ['radius'], dustAndScratches: ['radius'], minimum: ['radius'], maximum: ['radius'],
  displace: ['horizontal', 'vertical', 'smooth', 'mapScale'],
  wave: ['wavelengthMin', 'wavelengthMax', 'amplitudeMin', 'amplitudeMax'],
  offset: ['horizontal', 'vertical'],
  emboss: ['height'], mosaic: ['cellSize'], crystallize: ['cellSize'], pointillize: ['cellSize'],
  colorHalftone: ['maxRadius'], extrude: ['size', 'depth'], oilPaint: ['scale'],
};
/** Hetzelfde voor merktekens op de foto. */
const PINS: Record<string, [string, string]> = { fieldBlur: ['pins', 'blur'], irisBlur: ['pins', 'blur'], pathBlur: ['paths', 'speed'] };
/** Filters waarvan de maten in delen van de foto staan, of die per pixel werken: verkleind klopt het beeld vanzelf. */
const FREE = new Set(['average', 'radialBlur', 'spinBlur', 'twirl', 'pinch', 'spherize', 'zigZag', 'polarCoordinates', 'shear', 'relight', 'lensFlare', 'lightingEffects', 'solarize', 'colorToAlpha', 'tiles', 'addNoise', 'design']);
/** Werken met hele pixels: een straal onder 1 pixel is verkleind niet te tonen. */
const WHOLE = new Set(['boxBlur', 'surfaceBlur', 'median', 'dustAndScratches', 'minimum', 'maximum', 'emboss', 'mosaic', 'crystallize', 'pointillize', 'colorHalftone', 'extrude']);
const LEAST: Record<string, number> = { mosaic: 2, crystallize: 3, pointillize: 3, colorHalftone: 4, extrude: 2, oilPaint: 0.1 };

/**
 * De instellingen voor een beeld dat 2^lod keer kleiner is. `rough`: het filter kijkt naar losse pixels,
 * dus verkleind is dit maar een benadering en is een berekening op volle grootte nodig.
 */
export function scaleFilter(params: P, lod: number): { params: P; rough: boolean } {
  if (lod <= 0) return { params, rough: false };
  const k = 1 / 2 ** lod;
  const f = params.filter;
  const out: P = { ...params };
  let rough = !PX[f] && !PINS[f] && !FREE.has(f);
  for (const key of PX[f] ?? []) {
    if (typeof out[key] !== 'number') continue;
    const v = out[key] * k;
    if (WHOLE.has(f) && v !== 0 && Math.abs(v) < (LEAST[f] ?? 1)) rough = true;
    out[key] = LEAST[f] ? Math.max(LEAST[f], v) : v;
  }
  const pin = PINS[f];
  if (pin && Array.isArray(out[pin[0]])) out[pin[0]] = out[pin[0]].map((m: Record<string, unknown>) => ({ ...m, [pin[1]]: Number(m[pin[1]]) * k }));
  // korrel: het gemiddelde van 4^lod losse pixels heeft 2^lod keer minder ruis
  if (f === 'addNoise') out.amount *= k;
  return { params: out, rough };
}
