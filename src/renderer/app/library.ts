// Eigen verzamelingen die voor alle foto's gelden: voorinstellingen van aanpassingslagen en patronen.
import type { Adjustment, PatternRef } from '../../core/adjust';
import { convertColor } from '../../core/color';
import { fromHalf } from '../../core/half';
import { PATTERN_MAX, patternRef } from '../../core/pattern';
import { compile } from '../gpu/compositor';
import type { CustomContour } from '../../core/contour';
import type { GradientDef } from '../../core/gradient';
import { ownDefaults, setOwnDefaults, type FxKey, type OwnDefault } from '../doc/layerStyles';
import type { DocSession } from '../doc/session';
import { selectionBounds } from '../doc/retouchOps';
import type { StylePreset } from '../doc/stylePresets';
import type { BrushPreset } from '../../core/brushPresets';
import { cleanSwatches, type Swatch } from '../../core/swatches';
import type { ToolPreset } from './toolPresets';
import { setUi, toast, ui } from './store';
import type { OwnTemplate } from './templates';

export interface AdjustPreset {
  id: string;
  name: string;
  adjust: Adjustment;
}

/** Een eigen contour of verloop in de bibliotheek. */
export interface OwnContour extends CustomContour { id: string }
export interface OwnGradient extends GradientDef { id: string; /** map in de lijst */ folder?: string }

export async function loadLibraries() {
  const get = window.yelu.getLibrary;
  const [adjustPresets, patterns, styles, brushes, swatches, toolPresets, contours, gradients, fxDefaults, templates] = await Promise.all([get('adjustPresets'), get('patterns'), get('styles'), get('brushes'), get('swatches'), get('toolPresets'), get('contours'), get('gradients'), get('fxDefaults'), get('templates')]);
  setOwnDefaults(fxDefaults as OwnDefault[]);
  setUi({
    adjustPresets: (adjustPresets as AdjustPreset[]).filter((p) => p?.id && p.adjust?.type), patterns: (patterns as PatternRef[]).filter((p) => p?.id && p.data), styles: (styles as StylePreset[]).filter((p) => p?.id && p.style), brushes: (brushes as BrushPreset[]).filter((p) => p?.id && p.size > 0), swatches: cleanSwatches(swatches), toolPresets: (toolPresets as ToolPreset[]).filter((p) => p?.id && p.tool && p.values),
    contours: (contours as OwnContour[]).filter((p) => p?.id && p.pts?.length > 1), gradients: (gradients as OwnGradient[]).filter((p) => p?.id && p.stops?.length > 1), templates: (templates as OwnTemplate[]).filter((p) => p?.id && p.name),
  });
}

export async function saveContours(list: OwnContour[]) {
  await window.yelu.setLibrary('contours', list);
  setUi({ contours: list });
}

export async function saveGradients(list: OwnGradient[]) {
  await window.yelu.setLibrary('gradients', list);
  setUi({ gradients: list });
}

/** Je eigen beginwaarden van een effect (Standaard maken); zonder waarde weer die van YeluStudio. */
export async function saveFxDefault(k: FxKey, v: OwnDefault['v'] | null) {
  const list = [...ownDefaults().filter((d) => d.k !== k), ...(v ? [{ k, v }] : [])];
  await window.yelu.setLibrary('fxDefaults', list);
  setOwnDefaults(list);
}

export async function saveAdjustPresets(list: AdjustPreset[]) {
  await window.yelu.setLibrary('adjustPresets', list);
  setUi({ adjustPresets: list });
}

export async function saveStyles(list: StylePreset[]) {
  await window.yelu.setLibrary('styles', list);
  setUi({ styles: list });
}

export async function saveSwatches(list: Swatch[]) {
  await window.yelu.setLibrary('swatches', list);
  setUi({ swatches: list });
}

export async function savePatterns(list: PatternRef[]) {
  await window.yelu.setLibrary('patterns', list);
  setUi({ patterns: list });
}

/** Maakt een patroon van de selectie (haar omsluitende rechthoek) of van de hele foto, zoals het eruitziet (`under`: alleen wat onder die laag ligt). */
export async function definePattern(d: DocSession, under?: string): Promise<PatternRef> {
  const st = d.history.current;
  const b = (st.selection && (await selectionBounds(d, st.selection))) || { x: 0, y: 0, w: st.width, h: st.height };
  await d.fx.ensure(st.layers);
  const full = compile(st, { fx: d.fx });
  const p = under ? d.compositor.below(full, under) : full;
  // klein gebied op volle resolutie, groot gebied uit een verkleinde versie
  let sx = b.w, sy = b.h, k = 1;
  let at: (x: number, y: number, c: number) => number;
  if (Math.max(b.w, b.h) <= PATTERN_MAX * 2) {
    const px = new Uint16Array(await d.compositor.readComposite(st, p, undefined, undefined, b));
    at = (x, y, c) => fromHalf(px[(y * b.w + x) * 4 + c]);
  } else {
    const img = await d.compositor.readSmall(p, Math.ceil((Math.max(st.width, st.height) * PATTERN_MAX * 2) / Math.max(b.w, b.h)), 'patroon');
    if (!img) throw new Error('De foto is gesloten.');
    k = img.scale;
    sx = Math.max(1, Math.floor(b.w / k));
    sy = Math.max(1, Math.floor(b.h / k));
    const ox = Math.floor(b.x / k), oy = Math.floor(b.y / k);
    at = (x, y, c) => img.data[(Math.min(img.h - 1, y + oy) * img.w + Math.min(img.w - 1, x + ox)) * 4 + c];
  }
  const f = Math.min(1, PATTERN_MAX / Math.max(sx, sy));
  const w = Math.max(1, Math.round(sx * f)), h = Math.max(1, Math.round(sy * f));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * sx) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sx) / w));
      const y0 = Math.floor((y * sy) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sy) / h));
      const s = [0, 0, 0, 0];
      let n = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const a = at(i, j, 3);
        for (let c = 0; c < 3; c++) s[c] += at(i, j, c) * a;
        s[3] += a;
        n++;
      }
      const rgb = s[3] > 0 ? convertColor([s[0] / s[3], s[1] / s[3], s[2] / s[3]], st.space, 'srgb') : [0, 0, 0];
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(Math.min(1, Math.max(0, rgb[c])) * 255);
      out[o + 3] = Math.round(Math.min(1, s[3] / n) * 255);
    }
  if (!out.some((v, i) => i % 4 === 3 && v > 0)) throw new Error('Hier staat geen beeld.');
  const names = new Set(ui().patterns.map((x) => x.name));
  let i = 1;
  while (names.has(`Patroon ${i}`)) i++;
  const ref = patternRef(`Patroon ${i}`, { w, h, px: out });
  await savePatterns([...ui().patterns, ref]);
  toast(`${ref.name} is bewaard (${w} × ${h}). Je vindt het bij Laag > Nieuwe vullaag > Patroon.`);
  return ref;
}
