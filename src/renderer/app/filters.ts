// De filters in het menu Filter: naam (Nederlands, met de Engelse term in de tooltip), groep en
// instellingen. De rekenkern komt uit photocraft-algo; `build` zet de schuifjes om naar de
// instellingen die de beeldmotor kent.
import { newEffect } from '../../core/galleryEffects';
import type { FilterParams } from '../doc/filterOps';
import { MORE_FILTERS } from './filtersMore';
import { ui } from './store';

export type ParamSpec =
  | { key: string; nl: string; en: string; kind?: 'num'; min: number; max: number; step?: number; unit: string; def: number }
  | { key: string; nl: string; en: string; kind: 'bool'; def: boolean }
  | { key: string; nl: string; en: string; kind: 'select'; options: { value: string; nl: string; en: string }[]; def: string }
  /** verplaatsingskaart (zie displace.ts); verborgen als een andere bron gekozen is */
  | { key: string; nl: string; en: string; kind: 'map'; def: string }
  /** kleur (#rrggbb); 'fg' en 'bg' als standaard = de voor- en achtergrondkleur van dat moment */
  | { key: string; nl: string; en: string; kind: 'color'; def: string }
  /** merktekens op de foto, een stapel effecten of 5×5 gewichten, telkens als JSON */
  | { key: string; nl: string; en: string; kind: 'marks'; mark: 'field' | 'iris' | 'spin' | 'path' | 'light'; def: string }
  | { key: string; nl: string; en: string; kind: 'gallery'; def: string }
  | { key: string; nl: string; en: string; kind: 'kernel'; def: string };

export interface FilterSpec {
  id: string;
  nl: string;
  en: string;
  group: string;
  params: ParamSpec[];
  /** het midden (cx, cy) is op de foto te verslepen */
  point?: boolean;
  build: (v: Record<string, number | boolean | string>) => FilterParams;
}

/** Een kaart als tekst: "breedte|hoogte|schaal|base64|naam" (2 bytes per punt: horizontaal, verticaal). */
export const packMap = (m: { w: number; h: number; scale: number; data: string; name: string }) => [m.w, m.h, m.scale, m.data, m.name].join('|');
export function unpackMap(s: string) {
  if (!s) throw new Error('Kies eerst een afbeelding als kaart.');
  const [w, h, scale, data] = s.split('|');
  return { mapW: Number(w), mapH: Number(h), mapScale: Number(scale), map: data };
}
export const mapName = (s: string) => s.split('|').slice(4).join('|');

type V = Record<string, number | boolean | string>;
const n = (v: V, k: string) => Number(v[k]);
const seed = () => (Math.random() * 1e9) >>> 0;
const DIST = { key: 'distribution', nl: 'Verdeling', en: 'Distribution', kind: 'select' as const, def: 'gaussian', options: [{ value: 'uniform', nl: 'Gelijkmatig', en: 'Uniform' }, { value: 'gaussian', nl: 'Gaussiaans', en: 'Gaussian' }] };

const BASE: FilterSpec[] = [
  // ---------- vervagen ----------
  { id: 'gaussianBlur', nl: 'Gaussiaans vervagen', en: 'Gaussian Blur', group: 'Vervagen', params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 0.1, max: 250, step: 0.1, unit: 'px', def: 4 }], build: (v) => ({ filter: 'gaussianBlur', radius: n(v, 'radius') }) },
  { id: 'boxBlur', nl: 'Rechthoekig vervagen', en: 'Box Blur', group: 'Vervagen', params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 1, max: 500, unit: 'px', def: 8 }], build: (v) => ({ filter: 'boxBlur', radius: n(v, 'radius') }) },
  {
    id: 'motionBlur', nl: 'Bewegingsonscherpte', en: 'Motion Blur', group: 'Vervagen',
    params: [{ key: 'angle', nl: 'Hoek', en: 'Angle', min: -90, max: 90, unit: '°', def: 0 }, { key: 'distance', nl: 'Afstand', en: 'Distance', min: 1, max: 2000, unit: 'px', def: 30 }],
    build: (v) => ({ filter: 'motionBlur', angle: n(v, 'angle'), distance: n(v, 'distance') }),
  },
  {
    id: 'radialBlur', nl: 'Radiaal vervagen', en: 'Radial Blur', group: 'Vervagen', point: true,
    params: [
      { key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: 1, max: 100, unit: '', def: 10 },
      { key: 'method', nl: 'Methode', en: 'Blur Method', kind: 'select', def: 'zoom', options: [{ value: 'spin', nl: 'Draaien', en: 'Spin' }, { value: 'zoom', nl: 'Zoomen', en: 'Zoom' }] },
      { key: 'cx', nl: 'Midden X', en: 'Center X', min: 0, max: 100, unit: '%', def: 50 },
      { key: 'cy', nl: 'Midden Y', en: 'Center Y', min: 0, max: 100, unit: '%', def: 50 },
    ],
    build: (v) => ({ filter: 'radialBlur', amount: n(v, 'amount'), method: v.method as string, quality: 'good', centerX: n(v, 'cx') / 100, centerY: n(v, 'cy') / 100 }),
  },
  {
    id: 'surfaceBlur', nl: 'Oppervlak vervagen', en: 'Surface Blur', group: 'Vervagen',
    params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 1, max: 100, unit: 'px', def: 5 }, { key: 'threshold', nl: 'Drempel', en: 'Threshold', min: 2, max: 255, unit: 'niveaus', def: 15 }],
    build: (v) => ({ filter: 'surfaceBlur', radius: n(v, 'radius'), threshold: n(v, 'threshold') }),
  },
  {
    id: 'smartBlur', nl: 'Slim vervagen', en: 'Smart Blur', group: 'Vervagen',
    params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 0.1, max: 100, step: 0.1, unit: 'px', def: 3 }, { key: 'threshold', nl: 'Drempel', en: 'Threshold', min: 0.1, max: 100, step: 0.1, unit: '', def: 25 }],
    build: (v) => ({ filter: 'smartBlur', radius: n(v, 'radius'), threshold: n(v, 'threshold'), quality: 'medium', mode: 'normal' }),
  },
  {
    id: 'lensBlur', nl: 'Lensonscherpte', en: 'Lens Blur', group: 'Vervagen',
    params: [
      { key: 'radius', nl: 'Straal', en: 'Iris Radius', min: 0, max: 100, unit: 'px', def: 15 },
      { key: 'blades', nl: 'Lamellen', en: 'Blade Count', min: 3, max: 8, unit: '', def: 6 },
      { key: 'curvature', nl: 'Ronding lamellen', en: 'Blade Curvature', min: 0, max: 100, unit: '', def: 0 },
      { key: 'rotation', nl: 'Draaiing', en: 'Rotation', min: 0, max: 360, unit: '°', def: 0 },
      { key: 'brightness', nl: 'Helderheid lichtpunten', en: 'Specular Brightness', min: 0, max: 100, unit: '', def: 0 },
      { key: 'threshold', nl: 'Drempel lichtpunten', en: 'Specular Threshold', min: 0, max: 255, unit: '', def: 255 },
    ],
    build: (v) => ({ filter: 'lensBlur', radius: n(v, 'radius'), blades: n(v, 'blades'), curvature: n(v, 'curvature'), rotation: n(v, 'rotation'), depth: 'none', focalDistance: 0, invertDepth: false, brightness: n(v, 'brightness'), threshold: n(v, 'threshold'), noise: 0, distribution: 'uniform', monochromatic: true, seed: 1 }),
  },
  {
    id: 'tiltShift', nl: 'Tilt-shift', en: 'Tilt-Shift', group: 'Vervagingsgalerie', point: true,
    params: [
      { key: 'blur', nl: 'Vervaging', en: 'Blur', min: 0, max: 500, unit: 'px', def: 15 },
      { key: 'cy', nl: 'Hoogte scherpe band', en: 'Center Y', min: 0, max: 100, unit: '%', def: 50 },
      { key: 'angle', nl: 'Hoek', en: 'Angle', min: -90, max: 90, unit: '°', def: 0 },
      { key: 'focus', nl: 'Breedte scherpe band', en: 'Focus', min: 0, max: 100, unit: '%', def: 15 },
      { key: 'transition', nl: 'Overgang', en: 'Transition', min: 0, max: 100, unit: '%', def: 20 },
    ],
    build: (v) => ({ filter: 'tiltShift', blur: n(v, 'blur'), centerX: 0.5, centerY: n(v, 'cy') / 100, angle: n(v, 'angle'), focus: n(v, 'focus') / 100, transition: n(v, 'transition') / 100 }),
  },
  // ---------- verscherpen ----------
  {
    id: 'unsharpMask', nl: 'Onscherp masker', en: 'Unsharp Mask', group: 'Verscherpen',
    params: [
      { key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: 1, max: 500, unit: '%', def: 80 },
      { key: 'radius', nl: 'Straal', en: 'Radius', min: 0.1, max: 250, step: 0.1, unit: 'px', def: 1.5 },
      { key: 'threshold', nl: 'Drempel', en: 'Threshold', min: 0, max: 255, unit: 'niveaus', def: 2 },
    ],
    build: (v) => ({ filter: 'unsharpMask', amount: n(v, 'amount'), radius: n(v, 'radius'), threshold: n(v, 'threshold') }),
  },
  {
    id: 'smartSharpen', nl: 'Slim verscherpen', en: 'Smart Sharpen', group: 'Verscherpen',
    params: [
      { key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: 1, max: 500, unit: '%', def: 150 },
      { key: 'radius', nl: 'Straal', en: 'Radius', min: 0.1, max: 64, step: 0.1, unit: 'px', def: 1 },
      { key: 'reduceNoise', nl: 'Ruis verminderen', en: 'Reduce Noise', min: 0, max: 100, unit: '%', def: 10 },
    ],
    build: (v) => ({ filter: 'smartSharpen', amount: n(v, 'amount'), radius: n(v, 'radius'), reduceNoise: n(v, 'reduceNoise') }),
  },
  { id: 'highPass', nl: 'Hoogdoorlaat', en: 'High Pass', group: 'Verscherpen', params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 0.1, max: 250, step: 0.1, unit: 'px', def: 3 }], build: (v) => ({ filter: 'highPass', radius: n(v, 'radius') }) },
  // ---------- ruis ----------
  {
    id: 'addNoise', nl: 'Korrel / ruis toevoegen', en: 'Add Noise (Grain)', group: 'Ruis',
    params: [{ key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: 0.1, max: 400, step: 0.1, unit: '%', def: 5 }, DIST, { key: 'mono', nl: 'Zwart-wit korrel', en: 'Monochromatic', kind: 'bool', def: true }],
    build: (v) => ({ filter: 'addNoise', amount: n(v, 'amount'), distribution: v.distribution as string, monochromatic: !!v.mono, seed: seed() }),
  },
  {
    id: 'reduceNoise', nl: 'Ruis verminderen', en: 'Reduce Noise', group: 'Ruis',
    params: [
      { key: 'strength', nl: 'Sterkte', en: 'Strength', min: 0, max: 10, unit: '', def: 6 },
      { key: 'preserve', nl: 'Details behouden', en: 'Preserve Details', min: 0, max: 100, unit: '%', def: 60 },
      { key: 'color', nl: 'Kleurruis verminderen', en: 'Reduce Color Noise', min: 0, max: 100, unit: '%', def: 45 },
      { key: 'sharpen', nl: 'Details verscherpen', en: 'Sharpen Details', min: 0, max: 100, unit: '%', def: 25 },
      { key: 'jpeg', nl: 'JPEG-blokjes verwijderen', en: 'Remove JPEG Artifact', kind: 'bool', def: false },
    ],
    build: (v) => ({ filter: 'reduceNoise', strength: n(v, 'strength'), preserveDetails: n(v, 'preserve'), reduceColorNoise: n(v, 'color'), sharpenDetails: n(v, 'sharpen'), removeJpegArtifact: !!v.jpeg }),
  },
  { id: 'median', nl: 'Mediaan', en: 'Median', group: 'Ruis', params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 1, max: 100, unit: 'px', def: 2 }], build: (v) => ({ filter: 'median', radius: n(v, 'radius') }) },
  {
    id: 'dustAndScratches', nl: 'Stof en krassen', en: 'Dust & Scratches', group: 'Ruis',
    params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 1, max: 100, unit: 'px', def: 2 }, { key: 'threshold', nl: 'Drempel', en: 'Threshold', min: 0, max: 255, unit: 'niveaus', def: 10 }],
    build: (v) => ({ filter: 'dustAndScratches', radius: n(v, 'radius'), threshold: n(v, 'threshold') }),
  },
  // ---------- vervormen ----------
  { id: 'twirl', nl: 'Ronddraaien', en: 'Twirl', group: 'Vervormen', params: [{ key: 'angle', nl: 'Hoek', en: 'Angle', min: -999, max: 999, unit: '°', def: 50 }], build: (v) => ({ filter: 'twirl', angle: n(v, 'angle') }) },
  { id: 'pinch', nl: 'Knijpen', en: 'Pinch', group: 'Vervormen', params: [{ key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: -100, max: 100, unit: '%', def: 50 }], build: (v) => ({ filter: 'pinch', amount: n(v, 'amount') }) },
  {
    id: 'spherize', nl: 'Bolvorm', en: 'Spherize', group: 'Vervormen',
    params: [{ key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: -100, max: 100, unit: '%', def: 50 }, { key: 'mode', nl: 'Richting', en: 'Mode', kind: 'select', def: 'normal', options: [{ value: 'normal', nl: 'Normaal', en: 'Normal' }, { value: 'horizontalOnly', nl: 'Alleen horizontaal', en: 'Horizontal Only' }, { value: 'verticalOnly', nl: 'Alleen verticaal', en: 'Vertical Only' }] }],
    build: (v) => ({ filter: 'spherize', amount: n(v, 'amount'), mode: v.mode as string }),
  },
  {
    id: 'ripple', nl: 'Rimpel', en: 'Ripple', group: 'Vervormen',
    params: [{ key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: -999, max: 999, unit: '%', def: 100 }, { key: 'size', nl: 'Grootte', en: 'Size', kind: 'select', def: 'medium', options: [{ value: 'small', nl: 'Klein', en: 'Small' }, { value: 'medium', nl: 'Middel', en: 'Medium' }, { value: 'large', nl: 'Groot', en: 'Large' }] }],
    build: (v) => ({ filter: 'ripple', amount: n(v, 'amount'), size: v.size as string }),
  },
  {
    id: 'displace', nl: 'Verplaatsen volgens kaart', en: 'Displace', group: 'Vervormen',
    params: [
      { key: 'source', nl: 'Kaart', en: 'Displacement Map', kind: 'select', def: 'below', options: [{ value: 'below', nl: 'Het beeld onder deze laag', en: 'Layers Below' }, { value: 'file', nl: 'Een afbeelding op je computer', en: 'From File' }] },
      { key: 'map', nl: 'Afbeelding', en: 'Displacement Map', kind: 'map', def: '' },
      { key: 'horizontal', nl: 'Horizontaal', en: 'Horizontal Scale', min: -500, max: 500, unit: 'px', def: 20 },
      { key: 'vertical', nl: 'Verticaal', en: 'Vertical Scale', min: -500, max: 500, unit: 'px', def: 20 },
      { key: 'smooth', nl: 'Kaart verzachten', en: 'Smooth Map', min: 0, max: 100, unit: 'px', def: 4 },
      { key: 'fit', nl: 'Kaartformaat', en: 'Displacement Map Size', kind: 'select', def: 'stretch', options: [{ value: 'stretch', nl: 'Passend maken', en: 'Stretch To Fit' }, { value: 'tile', nl: 'Naast elkaar herhalen', en: 'Tile' }] },
      { key: 'edges', nl: 'Randen', en: 'Undefined Areas', kind: 'select', def: 'repeat', options: [{ value: 'repeat', nl: 'Randpixels herhalen', en: 'Repeat Edge Pixels' }, { value: 'wrap', nl: 'Rondlopen', en: 'Wrap Around' }] },
    ],
    build: (v) => ({ filter: 'displace', ...unpackMap(v.map as string), horizontal: n(v, 'horizontal'), vertical: n(v, 'vertical'), smooth: n(v, 'smooth'), tile: v.source === 'file' && v.fit === 'tile', wrap: v.edges === 'wrap', auto: v.source === 'below' }),
  },
  // ---------- stileren en pixel ----------
  {
    id: 'emboss', nl: 'Reliëf', en: 'Emboss', group: 'Stileren',
    params: [{ key: 'angle', nl: 'Hoek', en: 'Angle', min: -180, max: 180, unit: '°', def: 135 }, { key: 'height', nl: 'Hoogte', en: 'Height', min: 1, max: 100, unit: 'px', def: 3 }, { key: 'amount', nl: 'Hoeveelheid', en: 'Amount', min: 1, max: 500, unit: '%', def: 100 }],
    build: (v) => ({ filter: 'emboss', angle: n(v, 'angle'), height: n(v, 'height'), amount: n(v, 'amount') }),
  },
  { id: 'findEdges', nl: 'Randen zoeken', en: 'Find Edges', group: 'Stileren', params: [], build: () => ({ filter: 'findEdges' }) },
  {
    id: 'oilPaint', nl: 'Olieverf', en: 'Oil Paint', group: 'Stileren',
    params: [
      { key: 'stylization', nl: 'Stilering', en: 'Stylization', min: 0.1, max: 10, step: 0.1, unit: '', def: 2.5 },
      { key: 'cleanliness', nl: 'Netheid', en: 'Cleanliness', min: 0, max: 10, step: 0.1, unit: '', def: 3 },
      { key: 'scale', nl: 'Schaal', en: 'Scale', min: 0.1, max: 10, step: 0.1, unit: '', def: 1 },
      { key: 'bristle', nl: 'Detail haren', en: 'Bristle Detail', min: 0, max: 10, step: 0.1, unit: '', def: 3 },
      { key: 'shine', nl: 'Glans', en: 'Shine', min: 0, max: 10, step: 0.1, unit: '', def: 1 },
    ],
    build: (v) => ({ filter: 'oilPaint', stylization: n(v, 'stylization'), cleanliness: n(v, 'cleanliness'), scale: n(v, 'scale'), bristleDetail: n(v, 'bristle'), lighting: n(v, 'shine') > 0, angle: -60, shine: n(v, 'shine') }),
  },
  { id: 'mosaic', nl: 'Mozaïek', en: 'Mosaic', group: 'Pixel', params: [{ key: 'cell', nl: 'Celgrootte', en: 'Cell Size', min: 2, max: 200, unit: 'px', def: 12 }], build: (v) => ({ filter: 'mosaic', cellSize: n(v, 'cell') }) },
  { id: 'crystallize', nl: 'Kristalliseren', en: 'Crystallize', group: 'Pixel', params: [{ key: 'cell', nl: 'Celgrootte', en: 'Cell Size', min: 3, max: 300, unit: 'px', def: 10 }], build: (v) => ({ filter: 'crystallize', cellSize: n(v, 'cell'), seed: seed() }) },
  // ---------- belichting ----------
  {
    id: 'relight', nl: 'Opnieuw belichten', en: 'Relight', group: 'Renderen',
    params: [
      { key: 'angle', nl: 'Richting licht', en: 'Angle', min: -180, max: 180, unit: '°', def: -45 },
      { key: 'elevation', nl: 'Hoogte licht', en: 'Elevation', min: 0, max: 90, unit: '°', def: 35 },
      { key: 'intensity', nl: 'Sterkte', en: 'Intensity', min: 0, max: 100, unit: '', def: 40 },
      { key: 'ambient', nl: 'Omgevingslicht', en: 'Ambient', min: 0, max: 100, unit: '', def: 60 },
      { key: 'warmth', nl: 'Warmte', en: 'Warmth', min: -100, max: 100, unit: '', def: 0 },
      { key: 'softness', nl: 'Zachtheid', en: 'Softness', min: 1, max: 100, unit: '', def: 50 },
    ],
    build: (v) => ({ filter: 'relight', angle: n(v, 'angle'), elevation: n(v, 'elevation'), intensity: n(v, 'intensity'), ambient: n(v, 'ambient'), warmth: n(v, 'warmth'), softness: n(v, 'softness') }),
  },
  // ---------- overig ----------
  {
    id: 'minimum', nl: 'Minimum', en: 'Minimum', group: 'Overig',
    params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 0.2, max: 500, step: 0.1, unit: 'px', def: 1 }],
    build: (v) => ({ filter: 'minimum', radius: n(v, 'radius'), preserve: 'roundness' }),
  },
  {
    id: 'maximum', nl: 'Maximum', en: 'Maximum', group: 'Overig',
    params: [{ key: 'radius', nl: 'Straal', en: 'Radius', min: 0.2, max: 500, step: 0.1, unit: 'px', def: 1 }],
    build: (v) => ({ filter: 'maximum', radius: n(v, 'radius'), preserve: 'roundness' }),
  },
];

/** Alles per groep, in de volgorde van het menu. */
export const FILTERS: FilterSpec[] = ((all) => [...new Set(all.map((f) => f.group))].flatMap((g) => all.filter((f) => f.group === g)))([...BASE, ...MORE_FILTERS]);

export const FILTER_BY_ID: Record<string, FilterSpec> = Object.fromEntries(FILTERS.map((f) => [f.id, f]));
export const FILTER_GROUPS = [...new Set(FILTERS.map((f) => f.group))];

export const defaults = (s: FilterSpec): V => Object.fromEntries(s.params.map((p) => [p.key, p.kind === 'gallery' ? JSON.stringify([newEffect('coloredPencil', ui().fg, ui().bg)]) : p.kind === 'color' && p.def.length === 2 ? (p.def === 'fg' ? ui().fg : ui().bg) : p.def]));
