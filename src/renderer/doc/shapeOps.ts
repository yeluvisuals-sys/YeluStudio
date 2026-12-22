// Vormlagen (rechthoek, ovaal, lijn, veelhoek/ster, eigen vormen). Net als tekst een slim object:
// de vorm blijft aan te passen (kleur, lijn, hoeken) en Ctrl+T en slimme filters werken erop.
import type { DocSession } from './session';
import { shapePoints } from './shapePoints';
import { find, insertLayer, newPixelLayer, removeLayer, updateLayer, type PixelLayer, type DocState, type Layer, type ShapeInfo, type ShapeKind, type ShapeStyle, type TextInfo, type SmartObject } from '../../core/document';
import { convertColor } from '../../core/color';
import { toHalf } from '../../core/half';
import { UNBOUNDED, scatterColor } from './region';
import { cover } from './retouchOps';
import { renderSmart } from './filterOps';
import { squareToQuad } from '../../core/homography';
import { canvasMeasure, carryTransform, loadTextFonts } from './textOps';
import { loadOutlines, subsPath, textContours } from './outlines';
import { combine, loadPaper, svgSubs, type BoolOp } from './pathBool';
import { flatten, type SubPath, type Vec } from '../../core/path';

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

export const SHAPE_NAMES: Record<ShapeKind, string> = { rect: 'Rechthoek', ellipse: 'Ovaal', line: 'Lijn', polygon: 'Veelhoek', custom: 'Vorm', path: 'Vorm' };

/** Het kader van de vorm, gesorteerd. */
export function shapeBox(s: ShapeInfo) {
  const x = Math.min(s.a[0], s.b[0]), y = Math.min(s.a[1], s.b[1]);
  return { x, y, w: Math.abs(s.b[0] - s.a[0]), h: Math.abs(s.b[1] - s.a[1]) };
}

/** Hoekpunten van een veelhoek, ster of lijn. Een lijn is een gevulde balk (met optionele pijlpunt). */
function polyPoints(s: ShapeInfo): Pt[] {
  const { x, y, w, h } = shapeBox(s);
  if (s.kind === 'polygon') {
    const n = Math.max(3, Math.round(s.sides));
    return Array.from({ length: s.star ? n * 2 : n }, (_, i): Pt => {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / (s.star ? n * 2 : n);
      const k = s.star && i % 2 ? 1 - Math.max(0.05, Math.min(0.95, s.starDepth)) : 1;
      return [x + w / 2 + Math.cos(ang) * (w / 2) * k, y + h / 2 + Math.sin(ang) * (h / 2) * k];
    });
  }
  const [ax, ay] = s.a, [bx, by] = s.b;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
  const t = Math.max(1, s.strokeWidth) / 2;
  const head = s.arrow ? Math.min(len, t * 6) : 0;
  const ex = bx - ux * head, ey = by - uy * head;
  const tip: Pt[] = s.arrow ? [[ex + nx * t * 3, ey + ny * t * 3], [bx, by], [ex - nx * t * 3, ey - ny * t * 3]] : [];
  return [[ax + nx * t, ay + ny * t], [ex + nx * t, ey + ny * t], ...tip, [ex - nx * t, ey - ny * t], [ax - nx * t, ay - ny * t]];
}

/** Het pad van de vorm; `m` zet documentpixels om (bv. naar het scherm voor de voorvertoning). */
export function shapePath(s: ShapeInfo, m?: DOMMatrix): Path2D {
  const out = new Path2D();
  const p = new Path2D();
  const { x, y, w, h } = shapeBox(s);
  if (s.kind === 'rect') {
    const r = Math.max(0, Math.min(s.radius, w / 2, h / 2));
    if (s.radii) p.roundRect(x, y, w, h, s.radii);
    else if (r > 0) p.roundRect(x, y, w, h, r);
    else p.rect(x, y, w, h);
  } else if (s.kind === 'ellipse') {
    p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (s.kind === 'path') {
    p.addPath(subsPath(placeSubs(s)));
  } else if (s.kind === 'custom') {
    const c = CUSTOM_SHAPES.find((c) => c.id === s.custom) ?? CUSTOM_SHAPES[0];
    p.addPath(new Path2D(c.d), new DOMMatrix([w / 100, 0, 0, h / 100, x, y]));
  } else {
    polyPoints(s).forEach((q, i) => (i ? p.lineTo(...q) : p.moveTo(...q)));
    p.closePath();
  }
  out.addPath(p, m);
  return out;
}

/** Het eigen pad op zijn plaats in het document. */
export function placeSubs(s: ShapeInfo): SubPath[] {
  const { x, y, w, h } = shapeBox(s);
  const at = (q: Vec): Vec => [x + q[0] * w, y + q[1] * h];
  return (s.subs ?? []).map((sp) => ({ closed: sp.closed, anchors: sp.anchors.map((a) => ({ p: at(a.p), i: at(a.i), o: at(a.o) })) }));
}

/** Contouren in documentpixels als vorm met een eigen pad. */
export function pathShape(subs: SubPath[], style: ShapeStyle, rule?: 'nonzero'): ShapeInfo | null {
  const pts = subs.flatMap((sp) => flatten(sp));
  if (pts.length < 2) return null;
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const v of xs) (x0 = Math.min(x0, v)), (x1 = Math.max(x1, v));
  for (const v of ys) (y0 = Math.min(y0, v)), (y1 = Math.max(y1, v));
  const w = Math.max(1e-3, x1 - x0), h = Math.max(1e-3, y1 - y0);
  const to = (q: Vec): Vec => [(q[0] - x0) / w, (q[1] - y0) / h];
  const { fill, stroke, strokeWidth, radius, sides, star, starDepth, custom, arrow, dash, cap, join, strokePos } = style;
  return { fill, stroke, strokeWidth, radius, sides, star, starDepth, custom, arrow, ...(dash && { dash }), ...(cap && { cap }), ...(join && { join }), ...(strokePos && { strokePos }), kind: 'path', a: [x0, y0], b: [x0 + w, y0 + h], subs: subs.map((sp) => ({ closed: sp.closed, anchors: sp.anchors.map((a) => ({ p: to(a.p), i: to(a.i), o: to(a.o) })) })), ...(rule ? { rule } : {}) };
}

function drawStroke(g: OffscreenCanvasRenderingContext2D, s: ShapeInfo, path: Path2D, rule: CanvasFillRule) {
  const pen = (c: OffscreenCanvasRenderingContext2D, k: number) => {
    c.strokeStyle = s.stroke!;
    c.lineWidth = s.strokeWidth * k;
    c.lineJoin = s.join ?? 'round';
    c.lineCap = s.cap ?? 'butt';
    // ronde en vierkante uiteinden steken uit: de streep korter maken houdt de maat gelijk
    if (s.dash) c.setLineDash(s.dash.map((v, i) => Math.max(0.01, (v + (s.cap ? (i ? 1 : -1) : 0)) * s.strokeWidth)));
    c.stroke(path);
  };
  if (!s.strokePos) return pen(g, 1);
  // binnen of buiten: dubbele dikte, en de andere helft wegknippen
  const t = new OffscreenCanvas(g.canvas.width, g.canvas.height).getContext('2d')!;
  pen(t, 2);
  t.setLineDash([]);
  t.globalCompositeOperation = s.strokePos === 'inside' ? 'destination-in' : 'destination-out';
  t.fill(path, rule);
  g.drawImage(t.canvas, 0, 0);
}

/** Een lijn zonder pijlpunt kan een streepjeslijn zijn. */
const dashedLine = (s: ShapeInfo) => s.kind === 'line' && !!s.dash && !s.arrow;

/** Of de vorm een omlijning krijgt (een lijn heeft er geen: haar dikte is de lijn zelf). */
const hasStroke = (s: ShapeInfo) => s.kind !== 'line' && !!s.stroke && s.strokeWidth > 0;

/** Tekent de vorm en maakt er de bron van een slim object van. */
export function shapeSource(d: DocSession, s: ShapeInfo, size: { width: number; height: number } = d.history.current): Pick<SmartObject, 'tiles' | 'bounds'> | null {
  const st = { ...size, space: d.history.current.space };
  const box = shapeBox(s);
  if (s.kind !== 'line' && (box.w < 1 || box.h < 1)) return null;
  if (s.kind === 'line' && Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) < 1) return null;
  const sw = hasStroke(s) ? s.strokeWidth : 0;
  const pad = Math.ceil((s.strokePos === 'outside' ? sw : sw / 2) * (s.join === 'miter' ? 4 : 1.5) + (s.kind === 'line' ? s.strokeWidth * 3 : 0) + 2);
  const gx0 = Math.max(0, Math.floor(box.x) - pad), gy0 = Math.max(0, Math.floor(box.y) - pad);
  const gx1 = Math.min(st.width, Math.ceil(box.x + box.w) + pad), gy1 = Math.min(st.height, Math.ceil(box.y + box.h) + pad);
  if (gx1 <= gx0 || gy1 <= gy0) return null;
  const cw = gx1 - gx0, ch = gy1 - gy0;
  const c = new OffscreenCanvas(cw, ch);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const path = shapePath(s, new DOMMatrix([1, 0, 0, 1, -gx0, -gy0]));
  const rule = s.rule ?? 'evenodd';
  const fill = s.fill ?? (s.kind === 'line' ? s.stroke : null);
  if (fill && dashedLine(s)) {
    const axis = new Path2D();
    axis.moveTo(s.a[0] - gx0, s.a[1] - gy0);
    axis.lineTo(s.b[0] - gx0, s.b[1] - gy0);
    drawStroke(g, { ...s, stroke: fill, strokePos: undefined }, axis, rule);
  } else if (fill) {
    g.fillStyle = fill;
    g.fill(path, rule);
  }
  if (hasStroke(s)) {
    drawStroke(g, s, path, rule);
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

async function shapeLayer(d: DocSession, s: ShapeInfo, name: string): Promise<PixelLayer | null> {
  const src = shapeSource(d, s);
  if (!src) return null;
  const smart: SmartObject = { ...src, transform: null, filters: [] };
  return { ...newPixelLayer(name, await renderSmart(d, smart)), smart, shape: { ...s } };
}

export async function addShapeLayer(d: DocSession, s: ShapeInfo): Promise<string | null> {
  const base = SHAPE_NAMES[s.kind];
  const l = await shapeLayer(d, s, d.nextName(base));
  if (!l) return null;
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

/** De vorm als contouren in documentpixels, met Ctrl+T erin verwerkt. */
export async function shapeContours(l: PixelLayer): Promise<{ subs: SubPath[]; rule: 'nonzero' | 'evenodd' }> {
  const s = l.shape!;
  const { x, y, w, h } = shapeBox(s);
  await loadPaper();
  let subs: SubPath[];
  if (s.kind === 'path') subs = placeSubs(s);
  else if (s.kind === 'custom') subs = scaleSubs(svgSubs((CUSTOM_SHAPES.find((c) => c.id === s.custom) ?? CUSTOM_SHAPES[0]).d), x, y, w / 100, h / 100);
  else subs = svgSubs(outlineD(s));
  const t = l.smart?.transform;
  if (t) {
    if (!('quad' in t)) throw new Error('Deze vorm is verbogen. Zet eerst de vervorming terug (Eigenschappen > Transformatie herstellen).');
    const map = quadMap(l.smart!.bounds, t.quad as Pt[]);
    subs = subs.map((sp) => ({ closed: sp.closed, anchors: sp.anchors.map((a) => ({ p: map(a.p), i: map(a.i), o: map(a.o) })) }));
  }
  return { subs, rule: s.rule ?? 'evenodd' };
}

const scaleSubs = (subs: SubPath[], x: number, y: number, kx: number, ky: number): SubPath[] => {
  const f = (q: Vec): Vec => [x + q[0] * kx, y + q[1] * ky];
  return subs.map((sp) => ({ closed: sp.closed, anchors: sp.anchors.map((a) => ({ p: f(a.p), i: f(a.i), o: f(a.o) })) }));
};

function quadMap(b: { x: number; y: number; w: number; h: number }, q: Pt[]): (p: Vec) => Vec {
  const m = squareToQuad(q)!;
  return (p) => {
    const s = (p[0] - b.x) / b.w, u = (p[1] - b.y) / b.h, z = m[6] * s + m[7] * u + 1;
    return [(m[0] * s + m[1] * u + m[2]) / z, (m[3] * s + m[4] * u + m[5]) / z];
  };
}

/** SVG-pad van een rechthoek, ovaal, veelhoek of lijn; zelfde vorm als shapePath. */
function outlineD(s: ShapeInfo): string {
  const { x, y, w, h } = shapeBox(s);
  if (s.kind === 'ellipse') return `M${x} ${y + h / 2}A${w / 2} ${h / 2} 0 0 1 ${x + w} ${y + h / 2}A${w / 2} ${h / 2} 0 0 1 ${x} ${y + h / 2}Z`;
  if (s.kind === 'rect') {
    const all = Math.max(0, Math.min(s.radius, w / 2, h / 2));
    let r = s.radii ?? [all, all, all, all];
    // te grote hoeken krimpen samen, zoals op het canvas
    const k = Math.min(1, w / (r[0] + r[1] || 1), w / (r[2] + r[3] || 1), h / (r[0] + r[3] || 1), h / (r[1] + r[2] || 1));
    r = r.map((v) => v * k) as typeof r;
    const arc = (v: number, tx: number, ty: number) => (v ? `A${v} ${v} 0 0 1 ${tx} ${ty}` : '');
    return `M${x + r[0]} ${y}L${x + w - r[1]} ${y}${arc(r[1], x + w, y + r[1])}L${x + w} ${y + h - r[2]}${arc(r[2], x + w - r[2], y + h)}L${x + r[3]} ${y + h}${arc(r[3], x, y + h - r[3])}L${x} ${y + r[0]}${arc(r[0], x + r[0], y)}Z`;
  }
  return 'M' + polyPoints(s).map((p) => p.join(' ')).join('L') + 'Z';
}

/** Meerdere vormlagen tot één vorm. De onderste vorm geeft kleur en omlijning (zoals bij aftrekken verwacht). */
export async function combineShapes(d: DocSession, ids: string[], op: BoolOp, label: string) {
  const all: PixelLayer[] = [];
  const walk = (ls: Layer[]) => ls.forEach((l) => (l.kind === 'group' ? walk(l.children) : l.kind === 'pixel' && l.shape && ids.includes(l.id) && all.unshift(l)));
  walk(d.history.current.layers);
  if (all.length < 2) throw new Error('Kies minstens twee vormlagen (Ctrl+klik in het lagenpaneel).');
  const regions = [];
  for (const l of all) regions.push(await shapeContours(l));
  const base = all[0];
  const info = pathShape(combine(op, regions), base.shape!.kind === 'line' ? { ...base.shape!, fill: base.shape!.fill ?? base.shape!.stroke, stroke: null } : base.shape!);
  const l = info && (await shapeLayer(d, info, base.name));
  if (!l) throw new Error('Er blijft niets over: de vormen overlappen elkaar niet op de juiste manier.');
  let st: DocState = updateLayer(d.history.current, base.id, { tiles: l.tiles, smart: { ...l.smart!, filters: base.smart?.filters ?? [] }, shape: l.shape } as Partial<PixelLayer>);
  if (base.smart?.filters.length) {
    const cur = find(st.layers, base.id)!.layer as PixelLayer;
    st = updateLayer(st, base.id, { tiles: await renderSmart(d, cur.smart!) } as Partial<PixelLayer>);
  }
  for (const x of all.slice(1)) st = { ...st, layers: removeLayer(st.layers, x.id) };
  d.commit({ ...st, activeLayerId: base.id, selectedIds: [], editMask: false }, label);
}

/** Een vorm, tekst of het actieve pad als bewerkbaar pad. */
export async function layerToPath(d: DocSession, l: PixelLayer) {
  const subs = l.shape ? (await shapeContours(l)).subs : (await textShapes(l)).flatMap((s) => placeSubs(s));
  const id = crypto.randomUUID();
  d.commit({ ...d.history.current, paths: [...(d.history.current.paths ?? []), { id, name: l.name, subpaths: subs }], activePathId: id }, 'Pad maken van laag');
}

/** De letters van een tekstlaag als vormen, één per kleur. */
async function textShapes(l: PixelLayer): Promise<ShapeInfo[]> {
  const info: TextInfo = l.text!;
  await loadTextFonts(info);
  await loadOutlines(info);
  const t = l.smart?.transform;
  if (t && !('quad' in t)) throw new Error('Deze tekst is verbogen met Ctrl+T. Zet eerst de vervorming terug, of buig de tekst via Eigenschappen > Tekst buigen.');
  const map = t ? quadMap(l.smart!.bounds, t.quad as Pt[]) : null;
  const base: ShapeStyle = { ...DEFAULT_SHAPE, fill: info.color, stroke: null };
  return textContours({ ...info, content: info.content.replace(/\r/g, '') }, canvasMeasure)
    .map((c) => pathShape(map ? c.subs.map((sp) => ({ closed: true, anchors: sp.anchors.map((a) => ({ p: map(a.p), i: map(a.i), o: map(a.o) })) })) : c.subs, { ...base, fill: c.color }, 'nonzero'))
    .filter((s): s is ShapeInfo => !!s);
}

const DEFAULT_SHAPE: ShapeStyle = { fill: '#000000', stroke: null, strokeWidth: 4, radius: 0, sides: 5, star: false, starDepth: 0.5, custom: 'heart', arrow: false };

/** Tekst omzetten naar vormen: niet meer te typen, wel per punt te bewerken. */
export async function textToShape(d: DocSession, l: PixelLayer) {
  const made: PixelLayer[] = [];
  for (const s of await textShapes(l)) {
    const n = await shapeLayer(d, s, l.name);
    if (n) made.push(n);
  }
  if (!made.length) throw new Error('Deze tekst ligt helemaal buiten het document.');
  const cur = d.history.current;
  if (made.length === 1) {
    const { tiles, smart, shape } = made[0];
    const filters = l.smart?.filters ?? [];
    const full = { ...smart!, filters };
    d.commit(updateLayer(cur, l.id, { tiles: filters.length ? await renderSmart(d, full) : tiles, smart: full, shape, text: undefined } as Partial<PixelLayer>), 'Tekst naar vorm');
    return;
  }
  // meer kleuren: een groep met één vorm per kleur, met masker en stijl van de tekst
  const { tiles: _t, smart: _s, text: _x, ...rest } = l;
  const { style, fillOpacity: _f, ...plain } = rest as any;
  const group = { ...plain, kind: 'group', children: made.map((m) => ({ ...m, ...(style ? { style } : {}) })), expanded: true } as Layer;
  d.commit({ ...cur, layers: replaceLayer(cur.layers, l.id, group), activeLayerId: l.id }, 'Tekst naar vormen');
}

function replaceLayer(ls: Layer[], id: string, by: Layer): Layer[] {
  return ls.map((x) => (x.id === id ? by : x.kind === 'group' ? { ...x, children: replaceLayer(x.children, id, by) } : x));
}

/** Het actieve pad als vormlaag. */
export async function pathToShape(d: DocSession, style: ShapeStyle) {
  const p = d.activePath;
  const s = p && pathShape(p.subpaths.filter((x) => x.anchors.length > 1), style);
  if (!s) throw new Error('Teken eerst een pad met de pen.');
  await addShapeLayer(d, s);
}

const pointCache = new WeakMap<Layer, SubPath[] | null>();
shapePoints.read = (l) => {
  if (l.kind !== 'pixel' || l.shape?.kind !== 'path' || !l.smart || l.smart.filters.length) return null;
  let subs = pointCache.get(l);
  if (subs === undefined) {
    const t = l.smart.transform;
    subs = t && !('quad' in t) ? null : placeSubs(l.shape);
    if (subs && t && 'quad' in t) {
      const map = quadMap(l.smart.bounds, t.quad as Pt[]);
      subs = subs.map((sp) => ({ closed: sp.closed, anchors: sp.anchors.map((a) => ({ p: map(a.p), i: map(a.i), o: map(a.o) })) }));
    }
    pointCache.set(l, subs);
  }
  return subs;
};
shapePoints.write = (d, l, subs) => {
  if (l.kind !== 'pixel' || !l.shape) return null;
  const shape = pathShape(subs, l.shape, l.shape.rule);
  const src = shape && shapeSource(d, shape);
  // minder dan twee punten over: de laag blijft staan zoals ze was
  return src ? { shape, smart: { ...l.smart!, ...src, transform: null }, tiles: src.tiles } : null;
};

/** Een rechthoek, ovaal, ster… wordt een vorm met eigen punten. */
export async function toPathShape(d: DocSession, l: PixelLayer) {
  const { subs, rule } = await shapeContours(l);
  const info = pathShape(subs, l.shape!.kind === 'line' ? { ...l.shape!, fill: l.shape!.fill ?? l.shape!.stroke, stroke: null } : l.shape!, rule === 'nonzero' ? 'nonzero' : undefined);
  const src = info && shapeSource(d, info);
  if (!src) throw new Error('Deze vorm heeft geen punten om te bewerken.');
  const smart: SmartObject = { ...l.smart!, ...src, transform: null };
  const tiles = smart.filters.length ? await renderSmart(d, smart) : src.tiles;
  d.commit(updateLayer(d.history.current, l.id, { shape: info, smart, tiles } as Partial<PixelLayer>), 'Vorm met eigen punten');
}
