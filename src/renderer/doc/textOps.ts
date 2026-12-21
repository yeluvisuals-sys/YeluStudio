// Tekstlagen. Een tekstlaag is een slim object waarvan de bron de getekende tekst is: de tekst
// blijft bewerkbaar, en transformaties en slimme filters werken erop zoals op elk slim object.
import type { DocSession } from './session';
import { find, insertLayer, newPixelLayer, removeLayer, updateLayer, type PixelLayer, type SmartObject, type TextInfo, type TextStyle } from '../../core/document';
import { convertColor, hexToRgb } from '../../core/color';
import { toHalf } from '../../core/half';
import { scatterColor } from './region';
import { cover } from './retouchOps';
import { renderSmart } from './filterOps';
import { squareToQuad } from '../components/transformTool';

type Pt = [number, number];

export const FONTS = ['Arial', 'Helvetica', 'Segoe UI', 'Calibri', 'Cambria', 'Georgia', 'Times New Roman', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Courier New', 'Impact', 'Consolas', 'Garamond', 'Palatino Linotype', 'Century Gothic', 'Franklin Gothic Medium', 'Bahnschrift'];

export const DEFAULT_TEXT_STYLE: TextStyle = { font: 'Arial', size: 120, bold: false, italic: false, color: '#ffffff', align: 'left', leading: 1.2, tracking: 0 };

/** CSS-lettertype (ook voor het tekstvak op het scherm). */
export function fontCss(s: TextStyle, size = s.size) {
  return `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${size}px "${s.font.replace(/"/g, '')}", sans-serif`;
}

/** Hoe groot een kolom of regel is: de regelafstand in pixels. */
export const lineHeight = (s: TextStyle) => Math.max(1, s.size * s.leading);

/** Eerste regel van de tekst, als naam voor de laag. */
export function textLayerName(content: string) {
  const first = content.split('\n').find((l) => l.trim()) ?? 'Tekst';
  return first.trim().slice(0, 40) || 'Tekst';
}

interface Drawn {
  /** exacte begrenzing van de inkt in documentpixels (niet bijgesneden) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** alfa per pixel (0..255) */
  alpha: Uint8ClampedArray;
}

/** Tekent de tekst in alfa. Het ankerpunt en de regelopbouw komen overeen met het tekstvak op het scherm. */
export function drawText(info: TextInfo): Drawn | null {
  const text = info.content.replace(/\r/g, '');
  if (!text.trim()) return null;
  const lh = lineHeight(info);
  const probe = new OffscreenCanvas(4, 4).getContext('2d')!;
  probe.font = fontCss(info);
  (probe as any).letterSpacing = `${info.tracking}px`;
  const m = probe.measureText('Hg');
  const asc = m.fontBoundingBoxAscent ?? info.size * 0.8;
  const desc = m.fontBoundingBoxDescent ?? info.size * 0.2;
  const lines = text.split('\n');
  const pad = Math.ceil(info.size * 0.6 + Math.abs(info.tracking));
  // plaats van elk stuk tekst relatief aan het ankerpunt
  type Glyph = { s: string; x: number; y: number; align: CanvasTextAlign; base: CanvasTextBaseline };
  const glyphs: Glyph[] = [];
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  if (!info.vertical) {
    const widths = lines.map((l) => probe.measureText(l).width);
    const maxW = Math.max(...widths, 0);
    lines.forEach((l, i) => {
      const w = widths[i];
      // zoals een tekstvak: alle regels in een blok zo breed als de langste regel
      const left = info.align === 'left' ? 0 : info.align === 'center' ? -maxW / 2 + (maxW - w) / 2 : -w;
      const base = i * lh + (lh - (asc + desc)) / 2 + asc;
      glyphs.push({ s: l, x: left, y: base, align: 'left', base: 'alphabetic' });
    });
    minX = info.align === 'left' ? 0 : info.align === 'center' ? -maxW / 2 : -maxW;
    maxX = minX + maxW;
    maxY = lines.length * lh;
  } else {
    // kolommen van rechts naar links, letters rechtop onder elkaar
    const step = info.size + info.tracking;
    let longest = 0;
    lines.forEach((l, i) => {
      const cx = -i * lh;
      const chars = Array.from(l);
      longest = Math.max(longest, chars.length);
      chars.forEach((c, k) => glyphs.push({ s: c, x: cx, y: k * step + info.size / 2, align: 'center', base: 'middle' }));
    });
    minX = -(lines.length - 1) * lh - lh / 2;
    maxX = lh / 2;
    maxY = Math.max(1, longest) * step;
  }
  const ox = Math.floor(info.x + minX) - pad, oy = Math.floor(info.y + minY) - pad;
  const cw = Math.ceil(maxX - minX) + 2 * pad + 2, ch = Math.ceil(maxY - minY) + 2 * pad + 2;
  if (cw * ch > 400e6) throw new Error('Deze tekst is te groot om te tekenen. Maak de letters kleiner.');
  const c = new OffscreenCanvas(cw, ch);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.font = fontCss(info);
  (g as any).letterSpacing = info.vertical ? '0px' : `${info.tracking}px`;
  g.fillStyle = '#000';
  for (const gl of glyphs) {
    g.textAlign = gl.align;
    g.textBaseline = gl.base;
    g.fillText(gl.s, info.x + gl.x - ox, info.y + gl.y - oy);
  }
  const data = g.getImageData(0, 0, cw, ch).data;
  // exacte inkt zoeken
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++) {
    const row = y * cw * 4;
    for (let x = 0; x < cw; x++) {
      if (data[row + x * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = data[((y0 + y) * cw + x0 + x) * 4 + 3];
  return { x: ox + x0, y: oy + y0, w, h, alpha };
}

/** Bron van het slim object: de tekst in de voorgrondkleur, in tegels. */
function textSource(d: DocSession, info: TextInfo): Pick<SmartObject, 'tiles' | 'bounds'> | null {
  const st = d.history.current;
  const dr = drawText(info);
  if (!dr) return null;
  const bx0 = Math.max(0, dr.x), by0 = Math.max(0, dr.y);
  const bx1 = Math.min(st.width, dr.x + dr.w), by1 = Math.min(st.height, dr.y + dr.h);
  if (bx1 <= bx0 || by1 <= by0) return null;
  const R = cover(st, { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 })!;
  const [r, gr, b] = convertColor(hexToRgb(info.color), 'srgb', st.space).map(toHalf);
  const px = new Uint16Array(R.w * R.h * 4);
  const aLut = new Uint16Array(256);
  for (let i = 0; i < 256; i++) aLut[i] = toHalf(i / 255);
  for (let y = by0; y < by1; y++) {
    const srow = (y - dr.y) * dr.w;
    let o = ((y - R.y) * R.w + (bx0 - R.x)) * 4;
    for (let x = bx0; x < bx1; x++, o += 4) {
      const a = dr.alpha[srow + x - dr.x];
      if (!a) continue;
      px[o] = r;
      px[o + 1] = gr;
      px[o + 2] = b;
      px[o + 3] = aLut[a];
    }
  }
  const tiles: SmartObject['tiles'] = {};
  for (const [k, v] of Object.entries(scatterColor(d, px, R))) if (v !== undefined) tiles[k] = v;
  return { tiles, bounds: { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 } };
}

/** Een vierhoek-transformatie meenemen naar een nieuwe begrenzing (zelfde draaiing/schaal/perspectief). */
export function carryTransform(t: SmartObject['transform'], from: SmartObject['bounds'], to: SmartObject['bounds']): SmartObject['transform'] {
  if (!t || !('quad' in t)) return null;
  const m = squareToQuad(t.quad as Pt[]);
  if (!m) return null;
  const map = (px: number, py: number): Pt => {
    const s = (px - from.x) / from.w, u = (py - from.y) / from.h;
    const z = m[6] * s + m[7] * u + 1;
    return [(m[0] * s + m[1] * u + m[2]) / z, (m[3] * s + m[4] * u + m[5]) / z];
  };
  return { quad: [map(to.x, to.y), map(to.x + to.w, to.y), map(to.x + to.w, to.y + to.h), map(to.x, to.y + to.h)] };
}

/** Nieuwe tekstlaag boven de actieve laag. Geeft de id terug, of null als de tekst leeg is. */
export async function addTextLayer(d: DocSession, info: TextInfo): Promise<string | null> {
  const src = textSource(d, info);
  if (!src) return null;
  const smart: SmartObject = { ...src, transform: null, filters: [] };
  const tiles = await renderSmart(d, smart);
  const l: PixelLayer = { ...newPixelLayer(textLayerName(info.content), tiles), smart, text: { ...info } };
  const cur = d.history.current;
  const { parentId, index } = d.activeContext();
  d.commit({ ...cur, layers: insertLayer(cur.layers, parentId, index, l), activeLayerId: l.id, editMask: false }, 'Tekst toevoegen');
  return l.id;
}

/** Tekst of opmaak van een tekstlaag wijzigen; lege tekst verwijdert de laag. */
export async function updateTextLayer(d: DocSession, layerId: string, info: TextInfo, label = 'Tekst bewerken') {
  const cur = d.history.current;
  const f = find(cur.layers, layerId);
  if (!f || f.layer.kind !== 'pixel' || !f.layer.text || !f.layer.smart) throw new Error('Deze tekstlaag bestaat niet meer.');
  const old = f.layer;
  const src = textSource(d, info);
  if (!src) {
    d.commit({ ...cur, layers: removeLayer(cur.layers, layerId), activeLayerId: null }, 'Tekst verwijderen');
    return;
  }
  const oldSmart = old.smart!;
  const smart: SmartObject = { ...oldSmart, ...src, transform: carryTransform(oldSmart.transform, oldSmart.bounds, src.bounds) };
  const tiles = await renderSmart(d, smart);
  const name = old.name === textLayerName(old.text!.content) ? textLayerName(info.content) : old.name;
  d.commit(updateLayer(d.history.current, layerId, { smart, tiles, text: { ...info }, name } as Partial<PixelLayer>), label);
}

/** De bovenste zichtbare tekstlaag onder dit documentpunt (voor klikken met het tekstgereedschap). */
export function textLayerAt(d: DocSession, x: number, y: number): PixelLayer | null {
  let hit: PixelLayer | null = null;
  const visit = (ls: import('../../core/document').Layer[], visible: boolean) => {
    for (const l of ls) {
      if (hit) return;
      if (l.kind === 'group') visit(l.children, visible && l.visible);
      else if (l.kind === 'pixel' && l.text && l.smart && visible && l.visible) {
        const t = l.smart.transform;
        const pts: Pt[] = t ? ('quad' in t ? (t.quad as Pt[]) : ('mesh' in t ? (t.mesh as Pt[]) : t.pins.map((p) => [p[2], p[3]] as Pt))) : [[l.smart.bounds.x, l.smart.bounds.y], [l.smart.bounds.x + l.smart.bounds.w, l.smart.bounds.y + l.smart.bounds.h]];
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const m = Math.max(4, l.text.size * 0.15);
        if (x >= Math.min(...xs) - m && x <= Math.max(...xs) + m && y >= Math.min(...ys) - m && y <= Math.max(...ys) + m) hit = l;
      }
    }
  };
  // de lijst begint bij de bovenste laag: de eerste treffer ligt bovenaan
  visit(d.history.current.layers, true);
  return hit;
}
