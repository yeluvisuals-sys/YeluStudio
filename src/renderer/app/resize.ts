// Beeldgrootte en canvasgrootte: van wat ingevuld (of opgenomen) is naar pixels.
import type { ActionStep } from '../../shared/api';
import type { DocSession } from '../doc/session';
import { canvasDocument, resizeDocument } from '../doc/cropOps';
import { convertColor, hexToRgb } from '../../core/color';

export type ResizeStep = Extract<ActionStep, { type: 'resize' }>;
export type CanvasStep = Extract<ActionStep, { type: 'canvas' }>;
export const MAX_SIDE = 30000;

export const INTERPS: { id: string; nl: string; en: string }[] = [
  { id: 'auto', nl: 'Automatisch (aanbevolen)', en: 'Automatic' },
  { id: 'lanczos', nl: 'Scherp (Lanczos)', en: 'Lanczos' },
  { id: 'bicubic', nl: 'Vloeiend (bicubisch)', en: 'Bicubic' },
  { id: 'bilinear', nl: 'Zacht (bilineair)', en: 'Bilinear' },
  { id: 'nearest', nl: 'Harde randen (naaste buur)', en: 'Nearest Neighbor' },
];

const side = (v: number) => Math.max(1, Math.min(MAX_SIDE, Math.round(v)));

export function resizeTarget(s: ResizeStep, w: number, h: number): [number, number] {
  if (s.percent) return [side((w * s.percent[0]) / 100), side((h * s.percent[1]) / 100)];
  if (s.long) {
    const k = s.long / Math.max(w, h);
    return [side(w * k), side(h * k)];
  }
  return s.size ? [side(s.size[0]), side(s.size[1])] : [w, h];
}

export interface CanvasTarget { w: number; h: number; ox: number; oy: number }

/** Nieuwe maat en de plaats van het oude beeld daarin. */
export function canvasTarget(s: Pick<CanvasStep, 'pad' | 'size' | 'anchor'>, w: number, h: number): CanvasTarget {
  if (s.pad) {
    const [l, t, r, b] = s.pad.map(Math.round);
    return { w: side(w + l + r), h: side(h + t + b), ox: l, oy: t };
  }
  const [nw, nh] = s.size ? s.size.map(side) : [w, h];
  return { w: nw, h: nh, ox: Math.round((nw - w) * s.anchor[0]) + 0, oy: Math.round((nh - h) * s.anchor[1]) + 0 };
}

export function runResize(d: DocSession, s: ResizeStep, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const [w, h] = resizeTarget(s, d.state.width, d.state.height);
  return resizeDocument(d, w, h, s.interp, s.ppi, onProgress, signal);
}

export function runCanvas(d: DocSession, t: CanvasTarget, color: string | null, onProgress?: (f: number) => void, signal?: AbortSignal) {
  return canvasDocument(d, t.w, t.h, t.ox, t.oy, color ? convertColor(hexToRgb(color), 'srgb', d.state.space) : null, onProgress, signal);
}
