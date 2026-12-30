// Designstijlen: papiercollage, 3D-letters, druklook, neon en retro, vloeibaar en glitch. Elke stijl is een
// slim filter op een laag: de tekst of foto zelf blijft bewaard en de stijl blijft aan te passen.
// Hier staan de stijlen en hun regelaars; het beeld zelf rekent de videokaart uit (renderer/gpu/design.ts).

export type DesignFamily = 'paper' | 'solid' | 'print' | 'neon' | 'liquid' | 'glitch' | 'optic';

/** Een regelaar. `slot` is de plaats in de lijst getallen voor de videokaart: nooit verschuiven. */
export interface DesignParam {
  key: string;
  slot: number;
  nl: string;
  en: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** aan of uit in plaats van een schuif */
  bool?: boolean;
}

export interface DesignStyle {
  id: string;
  /** nummer in de shader: nooit veranderen */
  n: number;
  nl: string;
  en: string;
  /** beginstand van elke regelaar die bij deze stijl hoort; de andere worden niet getoond */
  set: Record<string, number>;
  /** kleuren met hun naam */
  colors: { nl: string; hex: string }[];
  /** achtergrond waarop de stijl het best uitkomt */
  bg: string;
}

export interface DesignFamilyInfo {
  id: DesignFamily;
  nl: string;
  en: string;
  hint: string;
  /** heeft een vorm nodig (tekst, logo, uitgeknipte foto); een foto die het hele beeld vult heeft geen rand */
  shape: boolean;
  /** "Andere vorm" heeft hier zin */
  random: boolean;
  params: DesignParam[];
  styles: DesignStyle[];
}

/** De instellingen zoals ze in een slim filter bewaard worden. */
export interface DesignParams {
  filter: 'design';
  family: DesignFamily;
  style: string;
  seed: number;
  values: Record<string, number>;
  colors: string[];
}

const p = (slot: number, key: string, nl: string, en: string, max = 100, min = 0, unit?: string, step?: number): DesignParam => ({ slot, key, nl, en, min, max, unit, step });
const b = (slot: number, key: string, nl: string, en: string): DesignParam => ({ slot, key, nl, en, min: 0, max: 1, bool: true });
const col = (...c: [string, string][]) => c.map(([nl, hex]) => ({ nl, hex }));

export const DESIGN: DesignFamilyInfo[] = [
  {
    id: 'paper', nl: 'Papier', en: 'Paper Collage', shape: true, random: true,
    hint: 'Je foto, tekst of logo als sticker of gescheurd papier.',
    params: [
      p(0, 'border', 'Rand', 'Border', 20, 0, undefined, 0.5), p(1, 'rough', 'Grilligheid', 'Roughness'), p(2, 'tex', 'Papierstructuur', 'Paper Texture'),
      p(3, 'crumple', 'Kreukels', 'Wrinkles'), p(4, 'shadow', 'Schaduw', 'Shadow'), p(5, 'lift', 'Hoogte', 'Lift'),
      p(6, 'angle', 'Lichthoek', 'Light Angle', 180, -180, '°'), p(7, 'dots', 'Rasterpunten', 'Halftone'), b(8, 'tape', 'Plakband', 'Tape'),
    ],
    styles: [
      { id: 'sticker', n: 0, nl: 'Sticker', en: 'Sticker', set: { border: 4, tex: 0, crumple: 0, shadow: 45, lift: 25, angle: 120, tape: 0 }, colors: col(['Rand', '#ffffff']), bg: '#f3c9d6' },
      { id: 'scissors', n: 1, nl: 'Uitgeknipt', en: 'Scissor Cut', set: { border: 4.5, rough: 50, tex: 35, crumple: 12, shadow: 50, lift: 25, angle: 120, tape: 0 }, colors: col(['Papier', '#fbf8f1']), bg: '#e8b04a' },
      { id: 'torn', n: 2, nl: 'Gescheurd', en: 'Torn Paper', set: { border: 6, rough: 55, tex: 55, crumple: 25, shadow: 55, lift: 25, angle: 120, tape: 0 }, colors: col(['Papier', '#f4efe4']), bg: '#7d8f69' },
      { id: 'news', n: 3, nl: 'Krant', en: 'Newspaper', set: { border: 7, rough: 40, tex: 50, crumple: 25, dots: 45, shadow: 50, lift: 25, angle: 120, tape: 0 }, colors: col(['Papier', '#e9e0c9'], ['Inkt', '#1d1b1a']), bg: '#c8412b' },
      { id: 'kraft', n: 4, nl: 'Karton', en: 'Kraft', set: { border: 5, rough: 45, tex: 70, crumple: 8, shadow: 55, lift: 30, angle: 120, tape: 0 }, colors: col(['Karton', '#c39a6b']), bg: '#efe7da' },
      { id: 'instant', n: 5, nl: 'Instantfoto', en: 'Instant Photo', set: { border: 5, tex: 15, crumple: 0, shadow: 50, lift: 30, angle: 120, tape: 1 }, colors: col(['Kader', '#fbfaf6'], ['Achter de foto', '#d9dcd6']), bg: '#d8c7ad' },
    ],
  },
  {
    id: 'solid', nl: '3D', en: '3D Letters', shape: true, random: false,
    hint: 'Tekst of een logo met echte diepte. Draai het zoals je wilt.',
    params: [
      p(0, 'turn', 'Draaien', 'Rotate Y', 75, -75, '°'), p(1, 'tilt', 'Kantelen', 'Rotate X', 75, -75, '°'), p(2, 'depth', 'Diepte', 'Extrusion Depth', 150, 1),
      p(3, 'round', 'Afronding', 'Bevel', 20, 0, undefined, 0.5), p(4, 'puff', 'Bolling', 'Inflate'), p(5, 'persp', 'Perspectief', 'Perspective'),
      p(6, 'angle', 'Lichthoek', 'Light Angle', 180, -180, '°'), p(7, 'shine', 'Glans', 'Shine'), p(8, 'shadow', 'Schaduw', 'Shadow'), b(9, 'own', 'Eigen kleuren van de laag', 'Use Layer Colors'),
    ],
    styles: [
      { id: 'chrome', n: 0, nl: 'Chroom', en: 'Chrome', set: { turn: -24, tilt: 14, depth: 34, round: 6, puff: 40, persp: 35, angle: 120, shine: 85, shadow: 35 }, colors: col(['Tint', '#e8edf6']), bg: '#1c1f2b' },
      { id: 'gold', n: 1, nl: 'Goud', en: 'Gold', set: { turn: 22, tilt: 14, depth: 34, round: 6, puff: 35, persp: 35, angle: 120, shine: 80, shadow: 35 }, colors: col(['Tint', '#ffc24d']), bg: '#2a1410' },
      { id: 'glass', n: 2, nl: 'Glas', en: 'Glass', set: { turn: -20, tilt: 12, depth: 40, round: 7, puff: 20, persp: 35, angle: 120, shine: 85, shadow: 15 }, colors: col(['Tint', '#9fd8ff']), bg: '#26408f' },
      { id: 'matte', n: 3, nl: 'Mat plastic', en: 'Matte Plastic', set: { turn: -26, tilt: 16, depth: 45, round: 4, puff: 0, persp: 40, angle: 125, shine: 15, shadow: 45, own: 0 }, colors: col(['Voorkant', '#ff5a3c'], ['Zijkant', '#c9341d']), bg: '#ffd9a8' },
      { id: 'balloon', n: 4, nl: 'Ballon', en: 'Inflated', set: { turn: -14, tilt: 10, depth: 6, round: 3, puff: 100, persp: 30, angle: 120, shine: 90, shadow: 35, own: 0 }, colors: col(['Kleur', '#ff4fa3']), bg: '#ffd3ea' },
      { id: 'block', n: 5, nl: 'Retro blok', en: 'Retro Block', set: { turn: -30, tilt: 22, depth: 70, round: 0, puff: 0, persp: 0, angle: 120, shine: 0, shadow: 0, own: 0 }, colors: col(['Voorkant', '#fff1cf'], ['Zijkant', '#e4572e'], ['Onderkant', '#7b1e3a']), bg: '#2ba59a' },
      { id: 'fabric', n: 6, nl: 'Stof', en: 'Puffy Fabric', set: { turn: -10, tilt: 10, depth: 10, round: 5, puff: 90, persp: 25, angle: 125, shine: 8, shadow: 40 }, colors: col(['Ruit', '#d8452f'], ['Stof', '#fff1e6']), bg: '#8ec5f2' },
      { id: 'aqua', n: 7, nl: 'Gel', en: 'Glossy Gel', set: { turn: 0, tilt: 8, depth: 12, round: 6, puff: 70, persp: 20, angle: 110, shine: 90, shadow: 30 }, colors: col(['Boven', '#0a6fd6'], ['Onder', '#8ff0ff']), bg: '#dff6ff' },
    ],
  },
  {
    id: 'print', nl: 'Druk', en: 'Print', shape: false, random: true,
    hint: 'Inkt, korrel en rasterpunten, alsof het gedrukt is.',
    params: [
      p(0, 'size', 'Rastergrootte', 'Dot Size', 100, 5), p(1, 'angle', 'Rasterhoek', 'Screen Angle', 90, -90, '°'), p(2, 'tone', 'Donkerte', 'Ink Density'),
      p(3, 'grain', 'Inktkorrel', 'Ink Grain'), p(4, 'wear', 'Slijtage', 'Wear'), p(5, 'edge', 'Ruwe randen', 'Rough Edges'), p(6, 'shift', 'Verschoven druk', 'Misregistration'), b(7, 'paper', 'Papier eronder', 'Paper'),
    ],
    styles: [
      { id: 'riso', n: 0, nl: 'Riso', en: 'Risograph', set: { size: 22, angle: 30, tone: 50, grain: 55, wear: 15, edge: 15, shift: 35, paper: 1 }, colors: col(['Inkt 1', '#1f3fae'], ['Inkt 2', '#ff5a5f'], ['Papier', '#f6f0e2']), bg: '#f6f0e2' },
      { id: 'comic', n: 1, nl: 'Stripstippen', en: 'Comic Dots', set: { size: 35, angle: 15, tone: 50, grain: 10, wear: 5, edge: 5, shift: 20, paper: 1 }, colors: col(['Lijnen', '#16130f'], ['Stippen', '#ff3b30'], ['Papier', '#fff4d6']), bg: '#ffd21f' },
      { id: 'halftone', n: 2, nl: 'Raster', en: 'Halftone', set: { size: 30, angle: 45, tone: 50, grain: 15, wear: 10, edge: 5, paper: 1 }, colors: col(['Inkt', '#141414'], ['Papier', '#f4efe6']), bg: '#f4efe6' },
      { id: 'stamp', n: 3, nl: 'Stempel', en: 'Rubber Stamp', set: { tone: 55, grain: 45, wear: 45, edge: 45, paper: 0 }, colors: col(['Inkt', '#b3202a'], ['Papier', '#f7f3ea']), bg: '#f7f3ea' },
      { id: 'screen', n: 4, nl: 'Zeefdruk', en: 'Screen Print', set: { tone: 50, grain: 35, wear: 20, edge: 25, shift: 25, paper: 1 }, colors: col(['Donker', '#1d1a3a'], ['Midden', '#d9413b'], ['Licht', '#f2a93b'], ['Papier', '#f5ecd8']), bg: '#f5ecd8' },
      { id: 'lines', n: 5, nl: 'Gravure', en: 'Engraving', set: { size: 22, angle: 20, tone: 50, grain: 10, wear: 5, edge: 15, paper: 1 }, colors: col(['Inkt', '#1c2f2b'], ['Papier', '#eef0df']), bg: '#eef0df' },
      { id: 'worn', n: 6, nl: 'Versleten', en: 'Worn Poster', set: { tone: 50, grain: 45, wear: 55, edge: 35, shift: 10, paper: 1 }, colors: col(['Papier', '#efe4cc']), bg: '#efe4cc' },
    ],
  },
  {
    id: 'neon', nl: 'Neon', en: 'Neon & Retro', shape: true, random: false,
    hint: 'Gloeiende neonletters en looks uit de jaren 70 en 80.',
    params: [
      p(0, 'thick', 'Dikte', 'Thickness', 100, 5), p(1, 'glow', 'Gloed', 'Glow'), p(2, 'reach', 'Gloed, bereik', 'Glow Size'), p(3, 'gap', 'Afstand', 'Offset'),
      p(4, 'lines', 'Strepen', 'Stripes'), p(5, 'angle', 'Richting', 'Direction', 180, -180, '°'), p(6, 'length', 'Lengte', 'Length'),
    ],
    styles: [
      { id: 'tube', n: 0, nl: 'Neonbuis', en: 'Neon Tube', set: { thick: 35, glow: 65, reach: 50 }, colors: col(['Neon', '#ff2bd6']), bg: '#120a1f' },
      { id: 'double', n: 1, nl: 'Dubbel neon', en: 'Double Neon', set: { thick: 25, gap: 35, glow: 60, reach: 50 }, colors: col(['Binnen', '#19e3ff'], ['Buiten', '#ff2bd6']), bg: '#0d0b22' },
      { id: 'filled', n: 2, nl: 'Lichtletters', en: 'Glowing Fill', set: { glow: 70, reach: 60 }, colors: col(['Licht', '#ff7a1a']), bg: '#160b10' },
      { id: 'outline', n: 3, nl: 'Neonrand', en: 'Neon Outline', set: { thick: 30, gap: 25, glow: 65, reach: 50 }, colors: col(['Neon', '#3dff8b']), bg: '#0a1514' },
      { id: 'eighties', n: 4, nl: 'Jaren 80', en: '80s Chrome', set: { thick: 25, lines: 0, glow: 55, reach: 50 }, colors: col(['Lucht', '#1f3dff'], ['Horizon', '#ffffff'], ['Grond', '#ff2fa0'], ['Rand', '#ffe9ff']), bg: '#1a0633' },
      { id: 'sunset', n: 5, nl: 'Zonsondergang', en: 'Synthwave Stripes', set: { lines: 55, glow: 45, reach: 50 }, colors: col(['Boven', '#ffd23f'], ['Midden', '#ff5d8f'], ['Onder', '#8a2be2']), bg: '#1b0638' },
      { id: 'seventies', n: 6, nl: 'Jaren 70', en: '70s Outlines', set: { thick: 35 }, colors: col(['Letters', '#fff3dc'], ['Rand 1', '#f2a541'], ['Rand 2', '#e4572e'], ['Rand 3', '#7a2e3a']), bg: '#3a1c20' },
      { id: 'trail', n: 7, nl: 'Regenboogspoor', en: 'Rainbow Trail', set: { length: 45, angle: -45 }, colors: col(['Letters', '#fff7e6'], ['Spoor 1', '#ffb703'], ['Spoor 2', '#f0532d'], ['Spoor 3', '#1e7f8c']), bg: '#12303a' },
    ],
  },
  {
    id: 'liquid', nl: 'Vloeibaar', en: 'Liquid', shape: false, random: true,
    hint: 'Tekst of foto die golft, smelt of uitrekt.',
    params: [
      p(0, 'amount', 'Sterkte', 'Amount'), p(1, 'size', 'Grootte', 'Scale', 100, 5), p(2, 'goo', 'Versmelten', 'Gooey'), p(3, 'pos', 'Plaats', 'Position'),
      p(4, 'angle', 'Richting', 'Direction', 180, -180, '°'), p(5, 'gloss', 'Glans', 'Gloss'),
    ],
    styles: [
      { id: 'waves', n: 0, nl: 'Golven', en: 'Waves', set: { amount: 40, size: 45, angle: 0, goo: 0, gloss: 0 }, colors: [], bg: '#e9e4ff' },
      { id: 'melt', n: 1, nl: 'Smelten', en: 'Melt', set: { amount: 50, size: 40, pos: 45, goo: 25, gloss: 0 }, colors: [], bg: '#ffe3d1' },
      { id: 'stretch', n: 2, nl: 'Uitrekken', en: 'Stretch', set: { amount: 50, pos: 55, size: 30, angle: 0, goo: 0, gloss: 0 }, colors: [], bg: '#e2e8dc' },
      { id: 'liquify', n: 3, nl: 'Vloeibaar', en: 'Liquify', set: { amount: 45, size: 50, goo: 20, gloss: 0 }, colors: [], bg: '#d3ecff' },
      { id: 'goo', n: 4, nl: 'Druppels', en: 'Gooey Drops', set: { amount: 20, size: 40, goo: 80, gloss: 75 }, colors: [], bg: '#fff0c2' },
      { id: 'twist', n: 5, nl: 'Draaikolk', en: 'Twist', set: { amount: 40, size: 70, goo: 0, gloss: 0 }, colors: [], bg: '#ffe0ee' },
      { id: 'bulge', n: 6, nl: 'Bol', en: 'Bulge', set: { amount: 55, size: 65, goo: 0, gloss: 0 }, colors: [], bg: '#dff5e6' },
    ],
  },
  {
    id: 'glitch', nl: 'Glitch', en: 'Glitch', shape: false, random: true,
    hint: 'Verschoven kleuren, strepen en bewuste onscherpte.',
    params: [
      p(0, 'amount', 'Sterkte', 'Amount'), p(1, 'size', 'Grootte', 'Size', 100, 5), p(2, 'split', 'Kleuren uit elkaar', 'RGB Split'), p(3, 'scan', 'Beeldlijnen', 'Scanlines'),
      p(4, 'noise', 'Ruis', 'Noise'), p(5, 'angle', 'Richting', 'Direction', 180, -180, '°'),
    ],
    styles: [
      { id: 'split', n: 0, nl: 'Kleurbreuk', en: 'RGB Split', set: { split: 45, angle: 0, scan: 0, noise: 10 }, colors: col(['Kleur 1', '#00e5ff'], ['Kleur 2', '#ff1f5a']), bg: '#15151c' },
      { id: 'slices', n: 1, nl: 'Strepen', en: 'Slices', set: { amount: 50, size: 40, split: 30, scan: 0, noise: 10 }, colors: col(['Kleur 1', '#00e5ff'], ['Kleur 2', '#ff1f5a']), bg: '#15151c' },
      { id: 'vhs', n: 2, nl: 'VHS', en: 'VHS', set: { amount: 45, size: 40, split: 35, scan: 55, noise: 45 }, colors: col(['Kleur 1', '#2be0ff'], ['Kleur 2', '#ff3a6e']), bg: '#10131f' },
      { id: 'blocks', n: 3, nl: 'Blokken', en: 'Datamosh Blocks', set: { amount: 50, size: 45, split: 30, scan: 0, noise: 10 }, colors: col(['Kleur 1', '#b6ff00'], ['Kleur 2', '#ff2bd6']), bg: '#15151c' },
      { id: 'blur', n: 4, nl: 'Onscherp', en: 'Motion Haze', set: { amount: 45, angle: 0, split: 20, noise: 35 }, colors: col(['Kleur 1', '#ff9d3a'], ['Kleur 2', '#4c6bff']), bg: '#1a1a22' },
      { id: 'smear', n: 5, nl: 'Uitsmeren', en: 'Scanner Smear', set: { amount: 55, size: 45, split: 15, noise: 10 }, colors: col(['Kleur 1', '#00e5ff'], ['Kleur 2', '#ff1f5a']), bg: '#15151c' },
      { id: 'dither', n: 6, nl: 'Pixels', en: '1-bit Dither', set: { size: 30, amount: 50 }, colors: col(['Donker', '#1b1464'], ['Licht', '#ff9ecb']), bg: '#ff9ecb' },
    ],
  },
  {
    id: 'optic', nl: 'Glas en lijn', en: 'Glass & Lines', shape: false, random: true,
    hint: 'Ribbelglas, lamellen en lijnpatronen, op letters en op foto’s.',
    params: [
      p(0, 'amount', 'Sterkte', 'Amount'), p(1, 'size', 'Grootte', 'Size'), p(2, 'bulge', 'Bolling', 'Bulge'), p(3, 'shade', 'Schaduw en glans', 'Shading'), p(4, 'vary', 'Afwisseling', 'Variation'),
      p(5, 'angle', 'Richting', 'Direction', 180, -180, '°'), p(6, 'x', 'Midden links-rechts', 'Center X', 150, -50), p(7, 'y', 'Midden boven-onder', 'Center Y', 150, -50), p(8, 'thick', 'Lijndikte', 'Line Weight'), b(9, 'paper', 'Vlak eronder', 'Solid Ground'),
    ],
    styles: [
      { id: 'reeded', n: 0, nl: 'Ribbelglas', en: 'Reeded Glass', set: { amount: 45, size: 45, shade: 45, angle: 0 }, colors: [], bg: '#dfe6ea' },
      { id: 'fan', n: 1, nl: 'Ribbelwaaier', en: 'Fluted Fan', set: { amount: 60, size: 40, shade: 50, vary: 40, x: 85, y: 95 }, colors: [], bg: '#1b1410' },
      { id: 'slats', n: 2, nl: 'Lamellen', en: 'Slats', set: { amount: 35, size: 40, shade: 0, vary: 30, angle: 0 }, colors: [], bg: '#e9e5da' },
      { id: 'echo', n: 3, nl: 'Echo', en: 'Outline Echo', set: { amount: 60, size: 45, shade: 0, angle: -90, thick: 20, paper: 1 }, colors: col(['Lijn', '#1a1a1a']), bg: '#e8e8e6' },
      { id: 'stripes', n: 4, nl: 'Lijnbeeld', en: 'Line Shift', set: { amount: 50, size: 30, angle: 90, paper: 1 }, colors: col(['Lijn', '#111111'], ['Vlak', '#f4f1ea']), bg: '#f4f1ea' },
      { id: 'moire', n: 5, nl: 'Moiré', en: 'Moire', set: { amount: 100, size: 25, angle: 45, paper: 1 }, colors: col(['Letters', '#3f8f6b'], ['Lijnen', '#2b4a78'], ['Vlak', '#07080c']), bg: '#07080c' },
      { id: 'scales', n: 6, nl: 'Schubben', en: 'Dot Relief', set: { amount: 60, size: 28, bulge: 45, angle: 20 }, colors: col(['Stip', '#ffffff'], ['Vlak', '#0a0a0a']), bg: '#8a8a8a' },
      { id: 'shatter', n: 7, nl: 'Splinters', en: 'Shatter', set: { amount: 35, size: 50, shade: 20, x: 50, y: 50 }, colors: [], bg: '#ffffff' },
    ],
  },
];

export const DESIGN_SLOTS = 12;
export const familyOf = (id: DesignFamily) => DESIGN.find((f) => f.id === id) ?? DESIGN[0];
export const styleOf = (f: DesignFamily, id: string) => familyOf(f).styles.find((s) => s.id === id) ?? familyOf(f).styles[0];

export function newDesign(family: DesignFamily, style: string, seed = 1): DesignParams {
  const s = styleOf(family, style);
  return { filter: 'design', family, style: s.id, seed, values: { ...s.set }, colors: s.colors.map((c) => c.hex) };
}

export const isDesign = (x: { filter?: unknown }): x is DesignParams => x.filter === 'design';
/** Naam in het lagenpaneel. */
export const designName = (d: DesignParams) => styleOf(d.family, d.style).nl;

/** De regelaars die bij deze stijl horen, in de volgorde van de familie. */
export const paramsFor = (d: Pick<DesignParams, 'family' | 'style'>) => {
  const s = styleOf(d.family, d.style);
  return familyOf(d.family).params.filter((x) => x.key in s.set);
};

/** Getallen voor de videokaart; ontbreekt er een (een ouder project), dan de beginstand. */
export function designNumbers(d: DesignParams): Float32Array {
  const out = new Float32Array(DESIGN_SLOTS), s = styleOf(d.family, d.style);
  for (const x of familyOf(d.family).params) {
    const v = d.values[x.key] ?? s.set[x.key] ?? 0;
    out[x.slot] = Math.min(x.max, Math.max(x.min, Number.isFinite(v) ? v : 0));
  }
  return out;
}

/** Hoe ver de stijl buiten de inhoud kan komen, in delen van `ref` (de korte zijde) en van de lange zijde. */
export function designMargin(d: DesignParams): { ref: number; long: number } {
  const v = (k: string) => d.values[k] ?? styleOf(d.family, d.style).set[k] ?? 0;
  switch (d.family) {
    case 'paper': return { ref: (v('border') * (d.style === 'instant' ? 4.2 : 1.8) + v('lift') * 0.14 + (d.style === 'scissors' || d.style === 'kraft' ? 22 : 7)) / 100, long: 0 };
    case 'solid': return { ref: (v('depth') * 1.1 + v('puff') * 0.35 + 12) / 100, long: 0.1 + v('persp') / 400 };
    case 'neon': return { ref: d.style === 'seventies' ? (v('thick') * 0.55 + 4) / 100 : d.style === 'trail' ? (v('length') * 1.2 + 4) / 100 : (v('reach') * 0.9 + v('gap') * 0.15 + v('thick') * 0.1 + 10) / 100, long: 0 };
    case 'liquid': return { ref: (v('amount') * 0.8 + 8) / 100, long: d.style === 'stretch' ? v('amount') / 100 : 0.05 };
    case 'glitch': return { ref: (v('split') * 0.15 + 4) / 100, long: v('amount') * 0.0032 };
    case 'optic': {
      const s = v('size') / 100, k = v('amount') / 100;
      if (d.style === 'reeded') return { ref: 0.02 + ((0.01 + 0.23 * s * s) * k * (16 - 12 * s)) / 2, long: 0 };
      if (d.style === 'echo') return { ref: 0.04 + k * 1.1, long: 0 };
      if (d.style === 'slats') return { ref: 0.02 + k * 0.46, long: 0 };
      if (d.style === 'shatter') return { ref: 0.02 + k * 0.4, long: 0 };
      return { ref: d.style === 'fan' ? 0.05 : 0.08, long: d.style === 'fan' ? k * 0.3 : 0 };
    }
    case 'print': return { ref: (v('shift') * 0.06 + 3) / 100, long: 0 };
  }
}
