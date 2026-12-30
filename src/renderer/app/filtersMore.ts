// De overige filters van Photoshop (fase 10, blok 5): vervagingsgalerie, wolken, lensflits, wind, golf, …
import { GALLERY_BY_ID, type GalleryEffect } from '../../core/galleryEffects';
import type { FilterSpec, ParamSpec } from './filters';

type V = Record<string, number | boolean | string>;
const n = (v: V, k: string) => Number(v[k]);
const seed = () => (Math.random() * 1e9) >>> 0;
const num = (key: string, nl: string, en: string, min: number, max: number, def: number, unit = '', step = 1): ParamSpec => ({ key, nl, en, min, max, def, unit, step });
const sel = (key: string, nl: string, en: string, ...options: [string, string, string][]): ParamSpec => ({ key, nl, en, kind: 'select', def: options[0][0], options: options.map(([value, a, b]) => ({ value, nl: a, en: b })) });
const col = (key: string, nl: string, en: string, def: string): ParamSpec => ({ key, nl, en, kind: 'color', def });
const FG = col('fg', 'Kleur 1', 'Foreground Color', 'fg'), BG = col('bg', 'Kleur 2', 'Background Color', 'bg');
const EDGE = sel('edges', 'Randen', 'Undefined Areas', ['repeat', 'Randpixels herhalen', 'Repeat Edge Pixels'], ['wrap', 'Rondlopen', 'Wrap Around'], ['transparent', 'Doorzichtig', 'Transparent']);
export const rgba = (hex: string): [number, number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).concat(1) as [number, number, number, number];
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

// ---------- merktekens op de foto ----------

/** Eén merkteken; plaats en straal als deel van de foto (straal: van de korte zijde). */
export type Mark = Record<string, number | string | [number, number][]>;
export type MarkKind = 'point' | 'field' | 'iris' | 'spin' | 'path' | 'light';
interface MarkDef {
  nl: string;
  fresh: (x: number, y: number) => Mark;
  /** schuifjes van het gekozen merkteken; `k` = factor tussen schuif en opgeslagen waarde */
  params: (m: Mark) => { key: string; nl: string; en: string; min: number; max: number; unit: string; k?: number }[];
}
const deg = (x: number, y: number) => ({ x, y });
export const MARKS: Record<Exclude<MarkKind, 'point'>, MarkDef> = {
  field: { nl: 'Punt', fresh: (x, y) => ({ ...deg(x, y), blur: 15 }), params: () => [{ key: 'blur', nl: 'Vervaging hier', en: 'Blur', min: 0, max: 200, unit: 'px' }] },
  iris: {
    nl: 'Scherp vlak',
    fresh: (x, y) => ({ ...deg(x, y), radiusX: 0.35, radiusY: 0.25, angle: 0, roundness: 0, feather: 0.5, blur: 15 }),
    params: () => [{ key: 'blur', nl: 'Vervaging erbuiten', en: 'Blur', min: 0, max: 200, unit: 'px' }, { key: 'feather', nl: 'Scherpe kern', en: 'Feather', min: 0, max: 100, unit: '%', k: 0.01 }, { key: 'roundness', nl: 'Hoekiger', en: 'Roundness', min: 0, max: 100, unit: '%' }, { key: 'angle', nl: 'Hoek', en: 'Angle', min: -180, max: 180, unit: '°' }],
  },
  spin: {
    nl: 'Draaiend vlak',
    fresh: (x, y) => ({ ...deg(x, y), radiusX: 0.2, radiusY: 0.2, angle: 0, blurAngle: 15 }),
    params: () => [{ key: 'blurAngle', nl: 'Draaiing', en: 'Blur Angle', min: 0, max: 180, unit: '°' }, { key: 'angle', nl: 'Hoek', en: 'Angle', min: -180, max: 180, unit: '°' }],
  },
  path: {
    nl: 'Bewegingslijn',
    fresh: (x, y) => ({ points: [[Math.max(0, x - 0.15), y], [Math.min(1, x + 0.15), y]], speed: 50, taper: 0 }),
    params: () => [{ key: 'speed', nl: 'Snelheid', en: 'Speed', min: 0, max: 500, unit: 'px' }, { key: 'taper', nl: 'Uitlopen', en: 'Taper', min: 0, max: 100, unit: '%' }],
  },
  light: {
    nl: 'Lamp',
    fresh: (x, y) => ({ kind: 'spot', x, y, z: 0.5, tx: Math.min(1, x + 0.2), ty: Math.min(1, y + 0.2), angle: 45, elevation: 45, color: '#ffffff', intensity: 60, cone: 35, hotspot: 50, radius: 0.5 }),
    params: (m) => [
      { key: 'intensity', nl: 'Sterkte', en: 'Intensity', min: -100, max: 100, unit: '' },
      ...(m.kind === 'spot' ? [{ key: 'cone', nl: 'Bundel', en: 'Cone', min: 5, max: 85, unit: '°' }, { key: 'hotspot', nl: 'Volle kern', en: 'Hotspot', min: 0, max: 100, unit: '%' }] : []),
      ...(m.kind === 'infinite' ? [{ key: 'angle', nl: 'Richting', en: 'Angle', min: -180, max: 180, unit: '°' }, { key: 'elevation', nl: 'Hoogte', en: 'Elevation', min: 0, max: 90, unit: '°' }] : [{ key: 'z', nl: 'Hoogte', en: 'Height', min: 5, max: 200, unit: '%', k: 0.01 }]),
      ...(m.kind === 'point' ? [{ key: 'radius', nl: 'Bereik', en: 'Radius', min: 5, max: 200, unit: '%', k: 0.01 }] : []),
    ],
  },
};
const marks = (mark: Exclude<MarkKind, 'point'>, first: Mark[]): ParamSpec => ({ key: 'marks', nl: MARKS[mark].nl, en: 'Pins', kind: 'marks', mark, def: JSON.stringify(first) });
export const readMarks = (s: unknown): Mark[] => {
  try {
    return JSON.parse(String(s));
  } catch {
    return [];
  }
};
const CX = num('cx', 'Midden X', 'Center X', 0, 100, 50, '%'), CY = num('cy', 'Midden Y', 'Center Y', 0, 100, 50, '%');

const KERNEL = [0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, -1, 5, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0];

export const MORE_FILTERS: FilterSpec[] = [
  // ---------- vervagen ----------
  { id: 'average', nl: 'Gemiddelde kleur', en: 'Average', group: 'Vervagen', params: [], build: () => ({ filter: 'average' }) },
  {
    id: 'shapeBlur', nl: 'Vervagen in een vorm', en: 'Shape Blur', group: 'Vervagen',
    params: [num('radius', 'Straal', 'Radius', 5, 300, 20, 'px'), sel('shape', 'Vorm', 'Shape', ['hexagon', 'Zeshoek', 'Hexagon'], ['circle', 'Cirkel', 'Circle'], ['ring', 'Ring', 'Ring'], ['square', 'Vierkant', 'Square'], ['diamond', 'Ruit', 'Diamond'], ['triangle', 'Driehoek', 'Triangle'], ['star', 'Ster', 'Star'], ['heart', 'Hart', 'Heart'], ['cross', 'Kruis', 'Cross'])],
    build: (v) => ({ filter: 'shapeBlur', radius: n(v, 'radius'), shape: v.shape }),
  },
  // ---------- vervagingsgalerie ----------
  { id: 'fieldBlur', nl: 'Veldvervaging', en: 'Field Blur', group: 'Vervagingsgalerie', params: [marks('field', [{ x: 0.25, y: 0.5, blur: 0 }, { x: 0.75, y: 0.5, blur: 25 }])], build: (v) => ({ filter: 'fieldBlur', pins: readMarks(v.marks) }) },
  { id: 'irisBlur', nl: 'Irisvervaging', en: 'Iris Blur', group: 'Vervagingsgalerie', params: [marks('iris', [MARKS.iris.fresh(0.5, 0.5)])], build: (v) => ({ filter: 'irisBlur', pins: readMarks(v.marks) }) },
  { id: 'pathBlur', nl: 'Padvervaging', en: 'Path Blur', group: 'Vervagingsgalerie', params: [marks('path', [MARKS.path.fresh(0.5, 0.5)])], build: (v) => ({ filter: 'pathBlur', paths: readMarks(v.marks) }) },
  { id: 'spinBlur', nl: 'Draaivervaging', en: 'Spin Blur', group: 'Vervagingsgalerie', params: [marks('spin', [MARKS.spin.fresh(0.5, 0.5)])], build: (v) => ({ filter: 'spinBlur', pins: readMarks(v.marks) }) },
  // ---------- vervormen ----------
  {
    id: 'wave', nl: 'Golf', en: 'Wave', group: 'Vervormen',
    params: [num('gen', 'Aantal golven', 'Number of Generators', 1, 50, 5), num('wmin', 'Kortste golf', 'Wavelength Min', 1, 999, 10, 'px'), num('wmax', 'Langste golf', 'Wavelength Max', 1, 999, 120, 'px'), num('amin', 'Kleinste uitslag', 'Amplitude Min', 1, 500, 5, 'px'), num('amax', 'Grootste uitslag', 'Amplitude Max', 1, 500, 35, 'px'), sel('type', 'Soort', 'Type', ['sine', 'Sinus', 'Sine'], ['triangle', 'Driehoek', 'Triangle'], ['square', 'Blok', 'Square']), EDGE],
    build: (v) => ({ filter: 'wave', generators: n(v, 'gen'), wavelengthMin: Math.min(n(v, 'wmin'), n(v, 'wmax')), wavelengthMax: Math.max(n(v, 'wmin'), n(v, 'wmax')), amplitudeMin: Math.min(n(v, 'amin'), n(v, 'amax')), amplitudeMax: Math.max(n(v, 'amin'), n(v, 'amax')), waveType: v.type, undefined: v.edges, seed: 7 }),
  },
  { id: 'zigzag', nl: 'Zigzag', en: 'ZigZag', group: 'Vervormen', params: [num('amount', 'Hoeveelheid', 'Amount', -100, 100, 10), num('ridges', 'Golven', 'Ridges', 0, 20, 5), sel('style', 'Stijl', 'Style', ['pondRipples', 'Kringen in water', 'Pond Ripples'], ['outFromCenter', 'Vanuit het midden', 'Out From Center'], ['aroundCenter', 'Rond het midden', 'Around Center'])], build: (v) => ({ filter: 'zigZag', amount: n(v, 'amount'), ridges: n(v, 'ridges'), style: v.style }) },
  { id: 'polar', nl: 'Poolcoördinaten', en: 'Polar Coordinates', group: 'Vervormen', params: [sel('mode', 'Richting', 'Mode', ['rectangularToPolar', 'Recht naar rond', 'Rectangular to Polar'], ['polarToRectangular', 'Rond naar recht', 'Polar to Rectangular'])], build: (v) => ({ filter: 'polarCoordinates', mode: v.mode }) },
  {
    id: 'shear', nl: 'Schuin trekken', en: 'Shear', group: 'Vervormen',
    params: [num('p0', 'Boven', 'Top', -100, 100, 0, '%'), num('p1', 'Een kwart', 'Upper Quarter', -100, 100, 10, '%'), num('p2', 'Midden', 'Middle', -100, 100, 0, '%'), num('p3', 'Drie kwart', 'Lower Quarter', -100, 100, -10, '%'), num('p4', 'Onder', 'Bottom', -100, 100, 0, '%'), EDGE],
    build: (v) => ({ filter: 'shear', points: [0, 1, 2, 3, 4].map((i) => [i / 4, n(v, 'p' + i) / 100]), undefined: v.edges }),
  },
  // ---------- stileren ----------
  { id: 'wind', nl: 'Wind', en: 'Wind', group: 'Stileren', params: [sel('method', 'Methode', 'Method', ['wind', 'Wind', 'Wind'], ['blast', 'Rukwind', 'Blast'], ['stagger', 'Verspringend', 'Stagger']), sel('from', 'Van', 'Direction', ['right', 'Rechts', 'From the Right'], ['left', 'Links', 'From the Left'])], build: (v) => ({ filter: 'wind', method: v.method, fromRight: v.from === 'right', seed: seed() }) },
  { id: 'diffuse', nl: 'Verstrooien', en: 'Diffuse', group: 'Stileren', params: [sel('mode', 'Modus', 'Mode', ['normal', 'Normaal', 'Normal'], ['darkenOnly', 'Alleen donkerder', 'Darken Only'], ['lightenOnly', 'Alleen lichter', 'Lighten Only'], ['anisotropic', 'Langs de vormen', 'Anisotropic'])], build: (v) => ({ filter: 'diffuse', mode: v.mode, seed: seed() }) },
  {
    id: 'extrude', nl: 'Uitstulpen', en: 'Extrude', group: 'Stileren',
    params: [sel('type', 'Soort', 'Type', ['blocks', 'Blokken', 'Blocks'], ['pyramids', 'Piramides', 'Pyramids']), num('size', 'Grootte', 'Size', 2, 255, 30, 'px'), num('depth', 'Diepte', 'Depth', 1, 255, 30), { key: 'level', nl: 'Lichter is hoger', en: 'Level-based', kind: 'bool', def: false }, { key: 'solid', nl: 'Effen voorkant', en: 'Solid Front Faces', kind: 'bool', def: false }, { key: 'mask', nl: 'Onvolledige blokken weglaten', en: 'Mask Incomplete Blocks', kind: 'bool', def: false }],
    build: (v) => ({ filter: 'extrude', kind: v.type, size: n(v, 'size'), depth: n(v, 'depth'), levelBased: !!v.level, solidFront: !!v.solid, maskIncomplete: !!v.mask, seed: seed() }),
  },
  {
    id: 'tiles', nl: 'Tegels', en: 'Tiles', group: 'Stileren',
    params: [num('count', 'Aantal tegels', 'Number of Tiles', 1, 99, 10), num('offset', 'Grootste verschuiving', 'Maximum Offset', 1, 99, 10, '%'), sel('fill', 'Lege plekken', 'Fill Empty Area With', ['background', 'Kleur 2', 'Background Color'], ['foreground', 'Kleur 1', 'Foreground Color'], ['inverse', 'Omgekeerd beeld', 'Inverse Image'], ['unaltered', 'Het beeld zelf', 'Unaltered Image']), FG, BG],
    build: (v) => ({ filter: 'tiles', count: n(v, 'count'), maxOffset: n(v, 'offset'), fill: v.fill, foreground: rgba(String(v.fg)), background: rgba(String(v.bg)), seed: seed() }),
  },
  { id: 'traceContour', nl: 'Contour volgen', en: 'Trace Contour', group: 'Stileren', params: [num('level', 'Niveau', 'Level', 0, 255, 128), sel('edge', 'Rand', 'Edge', ['upper', 'Boven het niveau', 'Upper'], ['lower', 'Onder het niveau', 'Lower'])], build: (v) => ({ filter: 'traceContour', level: n(v, 'level'), upper: v.edge === 'upper' }) },
  { id: 'solarize', nl: 'Solariseren', en: 'Solarize', group: 'Stileren', params: [], build: () => ({ filter: 'solarize' }) },
  // ---------- pixel ----------
  { id: 'colorHalftone', nl: 'Kleurenraster', en: 'Color Halftone', group: 'Pixel', params: [num('radius', 'Grootste punt', 'Max. Radius', 4, 127, 8, 'px'), num('a0', 'Hoek 1', 'Channel 1', 0, 360, 108, '°'), num('a1', 'Hoek 2', 'Channel 2', 0, 360, 162, '°'), num('a2', 'Hoek 3', 'Channel 3', 0, 360, 90, '°')], build: (v) => ({ filter: 'colorHalftone', maxRadius: n(v, 'radius'), angles: [n(v, 'a0'), n(v, 'a1'), n(v, 'a2'), 45] }) },
  { id: 'pointillize', nl: 'Pointilleren', en: 'Pointillize', group: 'Pixel', params: [num('cell', 'Celgrootte', 'Cell Size', 3, 300, 8, 'px'), col('bg', 'Achtergrond', 'Background Color', 'bg')], build: (v) => ({ filter: 'pointillize', cellSize: n(v, 'cell'), seed: seed(), background: rgba(String(v.bg)) }) },
  { id: 'mezzotint', nl: 'Mezzotint', en: 'Mezzotint', group: 'Pixel', params: [sel('type', 'Soort', 'Type', ['fineDots', 'Fijne punten', 'Fine Dots'], ['mediumDots', 'Punten', 'Medium Dots'], ['grainyDots', 'Korrelige punten', 'Grainy Dots'], ['coarseDots', 'Grove punten', 'Coarse Dots'], ['shortLines', 'Korte lijnen', 'Short Lines'], ['mediumLines', 'Lijnen', 'Medium Lines'], ['longLines', 'Lange lijnen', 'Long Lines'], ['shortStrokes', 'Korte streken', 'Short Strokes'], ['mediumStrokes', 'Streken', 'Medium Strokes'], ['longStrokes', 'Lange streken', 'Long Strokes'])], build: (v) => ({ filter: 'mezzotint', kind: v.type, seed: seed() }) },
  { id: 'facet', nl: 'Facetten', en: 'Facet', group: 'Pixel', params: [], build: () => ({ filter: 'facet' }) },
  { id: 'fragment', nl: 'Fragment', en: 'Fragment', group: 'Pixel', params: [], build: () => ({ filter: 'fragment' }) },
  // ---------- renderen ----------
  { id: 'clouds', nl: 'Wolken', en: 'Clouds', group: 'Renderen', params: [FG, BG, num('seed', 'Variant', 'Randomize', 1, 999, 1)], build: (v) => ({ filter: 'clouds', difference: false, seed: n(v, 'seed'), foreground: rgba(String(v.fg)), background: rgba(String(v.bg)) }) },
  { id: 'diffClouds', nl: 'Wolken, verschil', en: 'Difference Clouds', group: 'Renderen', params: [FG, BG, num('seed', 'Variant', 'Randomize', 1, 999, 1)], build: (v) => ({ filter: 'clouds', difference: true, seed: n(v, 'seed'), foreground: rgba(String(v.fg)), background: rgba(String(v.bg)) }) },
  { id: 'fibers', nl: 'Vezels', en: 'Fibers', group: 'Renderen', params: [num('variance', 'Variatie', 'Variance', 1, 64, 16), num('strength', 'Sterkte', 'Strength', 1, 64, 4), FG, BG, num('seed', 'Variant', 'Randomize', 1, 999, 1)], build: (v) => ({ filter: 'fibers', variance: n(v, 'variance'), strength: n(v, 'strength'), seed: n(v, 'seed'), foreground: rgba(String(v.fg)), background: rgba(String(v.bg)) }) },
  {
    id: 'lensFlare', nl: 'Lensflits', en: 'Lens Flare', group: 'Renderen', point: true,
    params: [num('brightness', 'Helderheid', 'Brightness', 10, 300, 100, '%'), sel('lens', 'Lens', 'Lens Type', ['zoom', '50-300 mm zoom', '50-300mm Zoom'], ['prime35', '35 mm', '35mm Prime'], ['prime105', '105 mm', '105mm Prime'], ['moviePrime', 'Filmlens', 'Movie Prime']), { ...CX, def: 30 } as ParamSpec, { ...CY, def: 30 } as ParamSpec],
    build: (v) => ({ filter: 'lensFlare', brightness: n(v, 'brightness'), centerX: n(v, 'cx') / 100, centerY: n(v, 'cy') / 100, lens: v.lens }),
  },
  {
    id: 'lighting', nl: 'Belichtingseffecten', en: 'Lighting Effects', group: 'Renderen',
    params: [marks('light', [MARKS.light.fresh(0.25, 0.2)]), num('ambience', 'Omgevingslicht', 'Ambience', -100, 100, 20), num('exposure', 'Belichting', 'Exposure', -100, 100, 0), num('gloss', 'Glans', 'Gloss', -100, 100, 0), num('metallic', 'Metaal', 'Metallic', -100, 100, 0), sel('texture', 'Reliëf uit', 'Texture', ['none', 'Geen', 'None'], ['luminance', 'Helderheid', 'Luminance'], ['red', 'Rood', 'Red'], ['green', 'Groen', 'Green'], ['blue', 'Blauw', 'Blue'], ['alpha', 'Doorzichtigheid', 'Alpha']), num('height', 'Reliëfhoogte', 'Height', 0, 100, 20)],
    build: (v) => ({
      filter: 'lightingEffects',
      lights: readMarks(v.marks).map(({ tx, ty, color, ...m }) => ({ ...m, targetX: tx, targetY: ty, color: rgba(String(color)).slice(0, 3).map(linear) })),
      gloss: n(v, 'gloss'), metallic: n(v, 'metallic'), exposure: n(v, 'exposure'), ambience: n(v, 'ambience'), texture: v.texture, height: n(v, 'height'), whiteIsHigh: true,
    }),
  },
  // ---------- overig ----------
  { id: 'offset', nl: 'Verschuiven', en: 'Offset', group: 'Overig', params: [num('h', 'Horizontaal', 'Horizontal', -5000, 5000, 100, 'px'), num('v', 'Verticaal', 'Vertical', -5000, 5000, 100, 'px'), { ...EDGE, def: 'wrap' } as ParamSpec], build: (v) => ({ filter: 'offset', horizontal: n(v, 'h'), vertical: n(v, 'v'), undefined: v.edges }) },
  {
    id: 'colorToAlpha', nl: 'Kleur doorzichtig maken', en: 'Color to Alpha', group: 'Overig',
    params: [col('color', 'Kleur', 'Color', '#ffffff'), num('low', 'Helemaal weg tot', 'Transparency Threshold', 0, 100, 0, '%'), num('high', 'Helemaal dicht vanaf', 'Opacity Threshold', 0, 100, 100, '%')],
    build: (v) => ({ filter: 'colorToAlpha', color: rgba(String(v.color)), transparencyThreshold: n(v, 'low') / 100, opacityThreshold: n(v, 'high') / 100 }),
  },
  {
    id: 'custom', nl: 'Eigen filter', en: 'Custom', group: 'Overig',
    params: [{ key: 'kernel', nl: 'Gewichten', en: 'Kernel', kind: 'kernel', def: JSON.stringify(KERNEL) }, num('scale', 'Delen door', 'Scale', 1, 999, 1), num('offset', 'Optellen', 'Offset', -255, 255, 0)],
    build: (v) => ({ filter: 'custom', kernel: JSON.parse(String(v.kernel)), scale: n(v, 'scale'), offset: n(v, 'offset') }),
  },
  // ---------- filtergalerie ----------
  {
    id: 'gallery', nl: 'Filtergalerie', en: 'Filter Gallery', group: 'Filtergalerie',
    params: [{ key: 'effects', nl: 'Effecten', en: 'Effects', kind: 'gallery', def: '' }],
    build: (v) => ({
      filter: 'filterGallery',
      // onderaan in de lijst = eerst
      effects: (JSON.parse(String(v.effects) || '[]') as GalleryEffect[]).filter((e) => !e.off && GALLERY_BY_ID[e.filter]).reverse()
        .map((e) => ({ filter: e.filter, values: e.values, ...(e.fg ? { foreground: rgba(e.fg) } : {}), ...(e.bg ? { background: rgba(e.bg) } : {}), ...(e.glow ? { color: rgba(e.glow) } : {}) })),
    }),
  },
];

/** Filters die zelf beeld maken: die werken ook op een lege laag. */
export const GENERATES = new Set(['clouds', 'fibers']);
