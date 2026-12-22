// Vormlagen (rechthoek, ovaal, lijn, veelhoek/ster, eigen vormen). Net als tekst een slim object:
// de vorm blijft aan te passen (kleur, lijn, hoeken) en Ctrl+T en slimme filters werken erop.
import type { DocSession } from './session';
import { find, insertLayer, newPixelLayer, updateLayer, type PixelLayer, type ShapeInfo, type ShapeKind, type SmartObject } from '../../core/document';
import { convertColor } from '../../core/color';
import { toHalf } from '../../core/half';
import { UNBOUNDED, scatterColor } from './region';
import { cover } from './retouchOps';
import { renderSmart } from './filterOps';
import { carryTransform } from './textOps';

type Pt = [number, number];

/** Eigen vormen, getekend in een vak van 100×100 (eigen ontwerp). */
export const CUSTOM_SHAPES: { id: string; nl: string; en: string; d: string }[] = [
  { id: 'heart', nl: 'Hart', en: 'Heart', d: 'M50 90 C20 68 4 50 4 31 C4 16 15 6 28 6 C38 6 46 12 50 21 C54 12 62 6 72 6 C85 6 96 16 96 31 C96 50 80 68 50 90 Z' },
  { id: 'arrow', nl: 'Pijl', en: 'Arrow', d: 'M4 36 H56 V12 L96 50 L56 88 V64 H4 Z' },
  { id: 'bubble', nl: 'Tekstballon', en: 'Speech Bubble', d: 'M14 8 H86 Q96 8 96 18 V58 Q96 68 86 68 H46 L24 92 L28 68 H14 Q4 68 4 58 V18 Q4 8 14 8 Z' },
  { id: 'check', nl: 'Vinkje', en: 'Check Mark', d: 'M4 54 L19 39 L39 59 L81 14 L96 29 L39 88 Z' },
  { id: 'house', nl: 'Huis', en: 'House', d: 'M50 6 L96 46 H84 V94 H60 V66 H40 V94 H16 V46 H4 Z' },
  { id: 'drop', nl: 'Druppel', en: 'Drop', d: 'M50 4 C62 26 84 44 84 62 A34 34 0 0 1 16 62 C16 44 38 26 50 4 Z' },
  { id: 'bolt', nl: 'Bliksem', en: 'Lightning', d: 'M60 4 L18 56 H46 L36 96 L82 40 H54 L68 4 Z' },
  { id: 'plus', nl: 'Plus', en: 'Plus', d: 'M38 4 H62 V38 H96 V62 H62 V96 H38 V62 H4 V38 H38 Z' },
  { id: 'moon', nl: 'Maan', en: 'Crescent', d: 'M60 6 A44 44 0 1 0 94 70 A36 36 0 1 1 60 6 Z' },
  { id: 'pin', nl: 'Locatie', en: 'Map Pin', d: 'M50 96 C34 72 14 56 14 38 A36 36 0 0 1 86 38 C86 56 66 72 50 96 Z M50 24 A14 14 0 1 0 50.01 24 Z' },
  { id: 'tag', nl: 'Label', en: 'Tag', d: 'M4 30 L30 4 H96 V96 H30 L4 70 Z M26 50 A7 7 0 1 0 26.01 50 Z' },
  { id: 'frame', nl: 'Kader', en: 'Frame', d: 'M4 4 H96 V96 H4 Z M14 14 V86 H86 V14 Z' },
];

export const SHAPE_NAMES: Record<ShapeKind, string> = { rect: 'Rechthoek', ellipse: 'Ovaal', line: 'Lijn', polygon: 'Veelhoek', custom: 'Vorm' };

/** Het kader van de vorm, gesorteerd. */
export function shapeBox(s: ShapeInfo) {
  const x = Math.min(s.a[0], s.b[0]), y = Math.min(s.a[1], s.b[1]);
  return { x, y, w: Math.abs(s.b[0] - s.a[0]), h: Math.abs(s.b[1] - s.a[1]) };
}

/** Het pad van de vorm; `m` zet documentpixels om (bv. naar het scherm voor de voorvertoning). */
export function shapePath(s: ShapeInfo, m?: DOMMatrix): Path2D {
  const out = new Path2D();
  const p = new Path2D();
  const { x, y, w, h } = shapeBox(s);
  if (s.kind === 'rect') {
    const r = Math.max(0, Math.min(s.radius, w / 2, h / 2));
    if (r > 0) p.roundRect(x, y, w, h, r);
    else p.rect(x, y, w, h);
  } else if (s.kind === 'ellipse') {
    p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (s.kind === 'polygon') {
    const n = Math.max(3, Math.round(s.sides));
    const pts = s.star ? n * 2 : n;
    const cx = x + w / 2, cy = y + h / 2;
    for (let i = 0; i < pts; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / pts;
      const k = s.star && i % 2 ? 1 - Math.max(0.05, Math.min(0.95, s.starDepth)) : 1;
      const px = cx + Math.cos(ang) * (w / 2) * k, py = cy + Math.sin(ang) * (h / 2) * k;
      if (i) p.lineTo(px, py);
      else p.moveTo(px, py);
    }
    p.closePath();
  } else if (s.kind === 'custom') {
    const c = CUSTOM_SHAPES.find((c) => c.id === s.custom) ?? CUSTOM_SHAPES[0];
    p.addPath(new Path2D(c.d), new DOMMatrix([w / 100, 0, 0, h / 100, x, y]));
  } else {
    // lijn als gevulde balk (met optionele pijlpunt), zodat vullen en omlijnen ook hier werken
    const [ax, ay] = s.a, [bx, by] = s.b;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
    const t = Math.max(1, s.strokeWidth) / 2;
    const head = s.arrow ? Math.min(len, t * 6) : 0;
    const ex = bx - ux * head, ey = by - uy * head;
    p.moveTo(ax + nx * t, ay + ny * t);
    p.lineTo(ex + nx * t, ey + ny * t);
    if (s.arrow) {
      p.lineTo(ex + nx * t * 3, ey + ny * t * 3);
      p.lineTo(bx, by);
      p.lineTo(ex - nx * t * 3, ey - ny * t * 3);
    }
    p.lineTo(ex - nx * t, ey - ny * t);
    p.lineTo(ax - nx * t, ay - ny * t);
    p.closePath();
  }
  out.addPath(p, m);
  return out;
}

/** Of de vorm een omlijning krijgt (een lijn heeft er geen: haar dikte is de lijn zelf). */
const hasStroke = (s: ShapeInfo) => s.kind !== 'line' && !!s.stroke && s.strokeWidth > 0;

/** Tekent de vorm en maakt er de bron van een slim object van. */
export function shapeSource(d: DocSession, s: ShapeInfo, size: { width: number; height: number } = d.history.current): Pick<SmartObject, 'tiles' | 'bounds'> | null {
  const st = { ...size, space: d.history.current.space };
  const box = shapeBox(s);
  if (s.kind !== 'line' && (box.w < 1 || box.h < 1)) return null;
  if (s.kind === 'line' && Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) < 1) return null;
  const sw = hasStroke(s) ? s.strokeWidth : 0;
  const pad = Math.ceil(sw / 2 + (s.kind === 'line' ? s.strokeWidth * 3 : 0) + 2);
  const gx0 = Math.max(0, Math.floor(box.x) - pad), gy0 = Math.max(0, Math.floor(box.y) - pad);
  const gx1 = Math.min(st.width, Math.ceil(box.x + box.w) + pad), gy1 = Math.min(st.height, Math.ceil(box.y + box.h) + pad);
  if (gx1 <= gx0 || gy1 <= gy0) return null;
  const cw = gx1 - gx0, ch = gy1 - gy0;
  const c = new OffscreenCanvas(cw, ch);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const path = shapePath(s, new DOMMatrix([1, 0, 0, 1, -gx0, -gy0]));
  const fill = s.fill ?? (s.kind === 'line' ? s.stroke : null);
  if (fill) {
    g.fillStyle = fill;
    g.fill(path, 'evenodd');
  }
  if (hasStroke(s)) {
    g.strokeStyle = s.stroke!;
    g.lineWidth = s.strokeWidth;
    g.lineJoin = 'round';
    g.stroke(path);
  }
  const data = g.getImageData(0, 0, cw, ch).data;
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++)
      if (data[(y * cw + x) * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  if (x1 < 0) return null;
  const bounds = { x: gx0 + x0, y: gy0 + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const R = cover(st, bounds)!;
  const px = new Uint16Array(R.w * R.h * 4);
  // kleuren omzetten naar de werkruimte (een vorm heeft maar een handvol kleuren: onthouden)
  const cache = new Map<number, [number, number, number]>();
  const aLut = new Uint16Array(256);
  for (let i = 0; i < 256; i++) aLut[i] = toHalf(i / 255);
  for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
    let o = ((y - R.y) * R.w + (bounds.x - R.x)) * 4;
    let i = ((y - gy0) * cw + (bounds.x - gx0)) * 4;
    for (let x = 0; x < bounds.w; x++, o += 4, i += 4) {
      const a = data[i + 3];
      if (!a) continue;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      let col = cache.get(key);
      if (!col) {
        col = convertColor([data[i] / 255, data[i + 1] / 255, data[i + 2] / 255], 'srgb', st.space).map(toHalf) as [number, number, number];
        cache.set(key, col);
      }
      px[o] = col[0];
      px[o + 1] = col[1];
      px[o + 2] = col[2];
      px[o + 3] = aLut[a];
    }
  }
  const tiles: SmartObject['tiles'] = {};
  for (const [k, v] of Object.entries(scatterColor(d, px, R))) if (v !== undefined) tiles[k] = v;
  return { tiles, bounds };
}

export async function addShapeLayer(d: DocSession, s: ShapeInfo): Promise<string | null> {
  const src = shapeSource(d, s);
  if (!src) return null;
  const smart: SmartObject = { ...src, transform: null, filters: [] };
  const tiles = await renderSmart(d, smart);
  const base = SHAPE_NAMES[s.kind];
  const l: PixelLayer = { ...newPixelLayer(d.nextName(base), tiles), smart, shape: { ...s } };
  const cur = d.history.current;
  const { parentId, index } = d.activeContext();
  d.commit({ ...cur, layers: insertLayer(cur.layers, parentId, index, l), activeLayerId: l.id, editMask: false }, `${base} tekenen`);
  return l.id;
}

export async function updateShapeLayer(d: DocSession, layerId: string, s: ShapeInfo, label = 'Vorm aanpassen') {
  const f = find(d.history.current.layers, layerId);
  if (!f || f.layer.kind !== 'pixel' || !f.layer.shape || !f.layer.smart) throw new Error('Deze vormlaag bestaat niet meer.');
  const src = shapeSource(d, s, f.layer.smart.transform ? UNBOUNDED : undefined);
  if (!src) throw new Error('Zo blijft er niets van de vorm over: zet een vulling of een omlijning aan.');
  const old = f.layer.smart;
  const smart: SmartObject = { ...old, ...src, transform: carryTransform(old.transform, old.bounds, src.bounds) };
  const tiles = await renderSmart(d, smart);
  d.commit(updateLayer(d.history.current, layerId, { smart, tiles, shape: { ...s } } as Partial<PixelLayer>), label);
}

/** Eindpunt bij het slepen: Shift = gelijke breedte en hoogte (of een lijn per 45°), Alt = vanuit het midden. */
export function dragShape(kind: ShapeKind, a: Pt, b: Pt, shift: boolean, alt: boolean): [Pt, Pt] {
  let end: Pt = b;
  if (kind === 'line') {
    if (shift) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      end = [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
    }
    return [a, end];
  }
  if (shift) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    end = [a[0] + Math.sign(dx || 1) * m, a[1] + Math.sign(dy || 1) * m];
  }
  if (alt) return [[2 * a[0] - end[0], 2 * a[1] - end[1]], end];
  return [a, end];
}
