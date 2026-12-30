// Meegeleverde laagstijlen (Styles): kant-en-klare combinaties van effecten, daarna gewoon aan te passen.
// Ontworpen voor een laag van ongeveer 400 pixels hoog; bij toepassen schalen ze mee met de laag.
import type { FxBevel, FxGlow, FxGradient, FxOverlay, FxSatin, FxShadow, FxStroke, LayerStyle } from '../../core/document';
import type { GradientStop } from '../../core/gradient';
import { FX_DEFAULTS as D } from './layerStyles';

export interface StylePreset {
  id: string;
  name: string;
  style: LayerStyle;
  fillOpacity?: number;
  /** map in de lijst: de naam van het bestand, of 'Eigen stijlen' */
  group?: string;
  /** hoogte van de laag waarop de stijl gemaakt is, om te kunnen meeschalen */
  ref?: number;
}

const stops = (...s: [number, string][]): GradientStop[] => s.map(([pos, hex]) => ({ pos, hex, alpha: 1 }));
// eigen licht per stijl: zo ziet ze er op elke foto hetzelfde uit
const own = { global: undefined };
const shadow = (o: Partial<FxShadow>): FxShadow => ({ ...D.dropShadow, ...own, ...o });
const inner = (o: Partial<FxShadow>): FxShadow => ({ ...D.innerShadow, ...own, ...o });
const bevel = (o: Partial<FxBevel>): FxBevel => ({ ...D.bevel, ...own, ...o });
const glow = (o: Partial<FxGlow>): FxGlow => ({ ...D.outerGlow, ...o });
const glowIn = (o: Partial<FxGlow>): FxGlow => ({ ...D.innerGlow, ...o });
const satin = (o: Partial<FxSatin>): FxSatin => ({ ...D.satin, ...o });
const color = (c: string, o: Partial<FxOverlay> = {}): FxOverlay => ({ ...D.colorOverlay, color: c, ...o });
const stroke = (o: Partial<FxStroke>): FxStroke => ({ ...D.stroke, ...o });
const ramp = (s: GradientStop[], o: Partial<FxGradient> = {}): FxGradient => ({ ...D.gradientOverlay, from: s[0].hex, to: s[s.length - 1].hex, stops: s, ...o });

/** metaal: een verloop met een harde horizon, een ronde rand met dubbele ring als glans */
const metal = (s: GradientStop[], hi: string, lo: string, edge: string): LayerStyle => ({
  gradientOverlay: ramp(s),
  bevel: bevel({ size: 26, depth: 400, soften: 2, angle: 90, altitude: 32, gloss: 'ringDouble', glossAa: true, hiColor: hi, loColor: lo, highlight: 0.7, shadow: 0.5 }),
  stroke: stroke({ size: 3, color: edge }),
  dropShadow: shadow({ angle: 90, distance: 8, size: 18, opacity: 0.45 }),
});
const neon = (c: string, soft: string): LayerStyle => ({
  colorOverlay: color('#ffffff'),
  innerGlow: glowIn({ color: soft, opacity: 0.95, size: 12, blend: 'normal' }),
  stroke: stroke({ color: c, size: 2 }),
  outerGlow: glow({ color: c, opacity: 1, size: 46, spread: 0.08 }),
  dropShadow: shadow({ color: c, blend: 'screen', opacity: 0.55, distance: 0, size: 110, knock: false }),
});

const CHROME = stops([0, '#2b3038'], [0.3, '#8d98a6'], [0.47, '#f4f7fa'], [0.5, '#39414c'], [0.72, '#a9b6c4'], [1, '#ffffff']);

export const STYLE_GROUPS: { nl: string; en: string; list: StylePreset[] }[] = [
  { nl: 'Metaal', en: 'Metal', list: [
    { id: 'b:chrome', name: 'Chroom', style: metal(CHROME, '#ffffff', '#0b1018', '#5c6570') },
    { id: 'b:chromeDark', name: 'Donker chroom', style: metal(stops([0, '#050608'], [0.35, '#3a4048'], [0.49, '#b9c2cc'], [0.5, '#0b0d10'], [0.8, '#4d5661'], [1, '#c9d1da']), '#ffffff', '#000000', '#1c2026') },
    { id: 'b:liquid', name: 'Vloeibaar chroom', style: {
      colorOverlay: color('#8c96a2'),
      bevel: bevel({ size: 60, depth: 1000, soften: 5, angle: 90, altitude: 32, gloss: 'ringDouble', glossAa: true, highlight: 0.9, shadow: 0.85, hiBlend: 'screen', loBlend: 'multiply' }),
      satin: satin({ color: '#ffffff', blend: 'softLight', opacity: 0.6, angle: 90, distance: 24, size: 30, contour: 'ring' }),
      dropShadow: shadow({ angle: 90, distance: 10, size: 24, opacity: 0.4 }),
    } },
    { id: 'b:silver', name: 'Geborsteld zilver', style: {
      gradientOverlay: ramp(stops([0, '#8f949a'], [0.25, '#e9ecef'], [0.5, '#b4b9bf'], [0.75, '#f5f6f8'], [1, '#9ba0a6']), { angle: 25 }),
      bevel: bevel({ size: 8, depth: 160, technique: 'chisel', angle: 110, altitude: 40, highlight: 0.8, shadow: 0.4 }),
      dropShadow: shadow({ angle: 100, distance: 5, size: 12, opacity: 0.45 }),
    } },
    { id: 'b:gold', name: 'Goud', style: metal(stops([0, '#5d3606'], [0.3, '#c98b1f'], [0.47, '#fff0b8'], [0.5, '#8a5710'], [0.75, '#e9b84a'], [1, '#fff6d6']), '#fff7da', '#3b1f00', '#8b5a12') },
    { id: 'b:goldSoft', name: 'Zacht goud', style: {
      gradientOverlay: ramp(stops([0, '#8a5a12'], [0.35, '#e8b84a'], [0.55, '#fff3c4'], [0.75, '#d29a2e'], [1, '#8a5a12'])),
      bevel: bevel({ size: 8, technique: 'chisel', highlight: 0.6, shadow: 0.45, loColor: '#3b1f00' }),
      satin: satin({ color: '#5a3500', opacity: 0.25 }),
      dropShadow: shadow({ distance: 5, size: 10 }),
    } },
    { id: 'b:rose', name: 'Roségoud', style: metal(stops([0, '#5b2a26'], [0.3, '#c47d70'], [0.47, '#ffe9e2'], [0.5, '#8d4a42'], [0.75, '#e3a596'], [1, '#fff3ee']), '#fff4ef', '#38110d', '#96574d') },
    { id: 'b:copper', name: 'Koper', style: metal(stops([0, '#3e1806'], [0.3, '#a9532a'], [0.47, '#ffd9bd'], [0.5, '#6d2f12'], [0.75, '#d2794a'], [1, '#ffe6d3']), '#ffeadb', '#2a0d00', '#7a3a1b') },
  ] },
  { nl: 'Neon en licht', en: 'Neon and Light', list: [
    { id: 'b:neon', name: 'Neon blauw', style: neon('#00b4ff', '#8fe6ff') },
    { id: 'b:neonPink', name: 'Neon roze', style: neon('#ff2bb1', '#ffb0e2') },
    { id: 'b:neonGreen', name: 'Neon groen', style: neon('#2dff6a', '#b8ffcc') },
    { id: 'b:neonTube', name: 'Neonbuis (alleen de rand)', style: { stroke: stroke({ color: '#fff3e6', size: 5, position: 'center' }), outerGlow: glow({ color: '#ff6a1f', opacity: 1, size: 36, spread: 0.1 }), innerGlow: glowIn({ color: '#ff6a1f', opacity: 0.9, size: 30, blend: 'screen' }) }, fillOpacity: 0 },
    { id: 'b:halo', name: 'Zachte gloed', style: { outerGlow: glow({ color: '#ffffff', opacity: 0.75, size: 60 }) } },
    { id: 'b:fire', name: 'Vuurgloed', style: { gradientOverlay: ramp(stops([0, '#ff5a00'], [0.5, '#ffc400'], [1, '#fffbe0'])), outerGlow: glow({ color: '#ff7a00', opacity: 1, size: 34 }), dropShadow: shadow({ color: '#d01800', blend: 'screen', opacity: 0.8, distance: 0, size: 90, knock: false }) } },
  ] },
  { nl: 'Glas en plastic', en: 'Glass and Plastic', list: [
    { id: 'b:glass', name: 'Glas', style: {
      innerShadow: inner({ color: '#ffffff', blend: 'screen', opacity: 0.6, distance: 3, size: 8 }),
      bevel: bevel({ size: 18, soften: 5, depth: 120, gloss: 'ring', glossAa: true, highlight: 0.75, shadow: 0.2 }),
      stroke: stroke({ color: '#ffffff', opacity: 0.4, size: 1, position: 'inside' }),
      dropShadow: shadow({ opacity: 0.35, distance: 8, size: 24 }),
    }, fillOpacity: 0.12 },
    { id: 'b:water', name: 'Waterdruppel', style: {
      innerShadow: inner({ opacity: 0.4, distance: 10, size: 22, blend: 'overlay' }),
      innerGlow: glowIn({ color: '#000000', blend: 'overlay', opacity: 0.35, size: 14 }),
      bevel: bevel({ size: 30, soften: 10, depth: 260, altitude: 65, highlight: 1, shadow: 0.35, hiBlend: 'screen', loBlend: 'colorDodge', loColor: '#ffffff' }),
      dropShadow: shadow({ opacity: 0.5, distance: 6, size: 12 }),
    }, fillOpacity: 0.04 },
    { id: 'b:gel', name: 'Glanzend plastic', style: {
      bevel: bevel({ size: 24, soften: 6, depth: 200, altitude: 60, gloss: 'coveDeep', glossAa: true, highlight: 0.85, shadow: 0.3 }),
      innerGlow: glowIn({ color: '#000000', blend: 'multiply', opacity: 0.3, size: 20 }),
      dropShadow: shadow({ opacity: 0.4, distance: 7, size: 14 }),
    } },
  ] },
  { nl: 'Papier en reliëf', en: 'Paper and Relief', list: [
    { id: 'b:press', name: 'Ingedrukt', style: { innerShadow: inner({ opacity: 0.7, distance: 4, size: 8 }), bevel: bevel({ kind: 'outer', size: 3, down: true, highlight: 0.45, shadow: 0.3 }) }, fillOpacity: 0.35 },
    { id: 'b:emboss', name: 'Blinddruk', style: { bevel: bevel({ kind: 'emboss', size: 8, soften: 3, highlight: 0.6, shadow: 0.45 }) }, fillOpacity: 0 },
    { id: 'b:foil', name: 'Gebeiteld', style: { bevel: bevel({ size: 60, depth: 140, technique: 'chisel', highlight: 0.75, shadow: 0.6 }), dropShadow: shadow({ distance: 5, size: 8, opacity: 0.5 }) } },
    { id: 'b:paper', name: 'Papier', style: { colorOverlay: color('#f4efe6'), bevel: bevel({ size: 1, highlight: 0.4, shadow: 0.15, texture: { on: true, pattern: { id: 'paper', name: 'Papier', w: 0, h: 0, data: '' }, scale: 100, depth: 60, invert: false, link: true, x: 0, y: 0 } }), dropShadow: shadow({ opacity: 0.35, distance: 6, size: 16 }) } },
  ] },
  { nl: 'Rand en schaduw', en: 'Outline and Shadow', list: [
    { id: 'b:soft', name: 'Zachte schaduw', style: { dropShadow: shadow({ opacity: 0.35, distance: 14, size: 40 }) } },
    { id: 'b:float', name: 'Zwevend (dubbele schaduw)', style: { dropShadow: shadow({ opacity: 0.35, distance: 4, size: 8 }), more: { dropShadow: [shadow({ opacity: 0.3, distance: 26, size: 60 })] } } },
    { id: 'b:hard', name: 'Harde schaduw', style: { dropShadow: shadow({ opacity: 1, blend: 'normal', angle: 135, distance: 14, size: 0, color: '#111111' }) } },
    { id: 'b:outline', name: 'Alleen omlijning', style: { stroke: stroke({ color: '#ffffff', size: 4 }) }, fillOpacity: 0 },
    { id: 'b:double', name: 'Dubbele rand', style: { stroke: stroke({ color: '#ffffff', size: 6 }), more: { stroke: [stroke({ color: '#000000', size: 12 })] } } },
    { id: 'b:sticker', name: 'Sticker', style: { stroke: stroke({ color: '#ffffff', size: 14 }), dropShadow: shadow({ opacity: 0.4, distance: 6, size: 12, angle: 100 }) } },
    { id: 'b:retro', name: 'Retro', style: { stroke: stroke({ color: '#fff4d6', size: 5 }), more: { stroke: [stroke({ color: '#d8432b', size: 12 }), stroke({ color: '#1f2f4a', size: 20 })] }, dropShadow: shadow({ opacity: 1, blend: 'normal', color: '#1f2f4a', distance: 18, size: 0, angle: 125 }) } },
  ] },
];

export const BUILTIN_STYLES: StylePreset[] = STYLE_GROUPS.flatMap((g) => g.list);
