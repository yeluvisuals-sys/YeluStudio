// Meegeleverde laagstijlen (Styles): kant-en-klare combinaties van effecten, daarna gewoon aan te passen.
import type { LayerStyle } from '../../core/document';
import { FX_DEFAULTS as D } from './layerStyles';

export interface StylePreset {
  id: string;
  name: string;
  style: LayerStyle;
  fillOpacity?: number;
}

export const BUILTIN_STYLES: StylePreset[] = [
  { id: 'b:soft', name: 'Zachte schaduw', style: { dropShadow: { ...D.dropShadow, opacity: 0.35, distance: 14, size: 40 } } },
  { id: 'b:float', name: 'Zwevend (dubbele schaduw)', style: { dropShadow: { ...D.dropShadow, opacity: 0.35, distance: 4, size: 8 }, more: { dropShadow: [{ ...D.dropShadow, opacity: 0.3, distance: 26, size: 60 }] } } },
  { id: 'b:neon', name: 'Neon', style: { colorOverlay: { ...D.colorOverlay, color: '#ffffff' }, outerGlow: { ...D.outerGlow, color: '#00c8ff', opacity: 1, size: 40, spread: 0.1 }, innerGlow: { ...D.innerGlow, color: '#7fe4ff', opacity: 0.9, size: 12 }, stroke: { ...D.stroke, color: '#00c8ff', size: 2 } } },
  { id: 'b:outline', name: 'Alleen omlijning', style: { stroke: { ...D.stroke, color: '#ffffff', size: 4 } }, fillOpacity: 0 },
  { id: 'b:double', name: 'Dubbele rand', style: { stroke: { ...D.stroke, color: '#ffffff', size: 6 }, more: { stroke: [{ ...D.stroke, color: '#000000', size: 12 }] } } },
  { id: 'b:gold', name: 'Goud', style: { gradientOverlay: { ...D.gradientOverlay, stops: [{ pos: 0, hex: '#7a4d0b', alpha: 1 }, { pos: 0.35, hex: '#e8b84a', alpha: 1 }, { pos: 0.55, hex: '#fff3c4', alpha: 1 }, { pos: 0.75, hex: '#d29a2e', alpha: 1 }, { pos: 1, hex: '#8a5a12', alpha: 1 }] }, bevel: { ...D.bevel, size: 8, technique: 'chisel', highlight: 0.6, shadow: 0.5 }, satin: { ...D.satin, color: '#5a3500', opacity: 0.25 }, dropShadow: { ...D.dropShadow, distance: 5, size: 10 } } },
  { id: 'b:glass', name: 'Glas', style: { innerShadow: { ...D.innerShadow, color: '#ffffff', blend: 'screen', opacity: 0.6, distance: 3, size: 8 }, bevel: { ...D.bevel, size: 14, soften: 4, highlight: 0.7, shadow: 0.25 }, stroke: { ...D.stroke, color: '#ffffff', opacity: 0.35, size: 1, position: 'inside' }, dropShadow: { ...D.dropShadow, opacity: 0.35, distance: 8, size: 24 } }, fillOpacity: 0.12 },
  { id: 'b:press', name: 'Ingedrukt', style: { innerShadow: { ...D.innerShadow, opacity: 0.7, distance: 4, size: 8 }, bevel: { ...D.bevel, kind: 'outer', size: 3, down: true, highlight: 0.45, shadow: 0.3 } }, fillOpacity: 0.35 },
];
