// Tekstlagen. Een tekstlaag is een slim object waarvan de bron de getekende tekst is: de tekst
// blijft bewerkbaar, en transformaties en slimme filters werken erop zoals op elk slim object.
import type { DocSession } from './session';
import { find, insertLayer, newPixelLayer, removeLayer, updateLayer, type PixelLayer, type SmartObject, type TextInfo, type TextRunStyle, type TextStyle } from '../../core/document';
import { convertColor, hexToRgb } from '../../core/color';
import { fromHalf, toHalf } from '../../core/half';
import { drawn, placeText, type Measure } from '../../core/textLayout';
import { loadTextFonts as loadFaces } from './fonts';
import { hyphens, loadHyphens } from './hyphenate';
import { lineRects, loadOutlines, needsOutlines, shapeRun, subsPath, textContours } from './outlines';
import { UNBOUNDED, scatterColor } from './region';
import { cover } from './retouchOps';
import { renderSmart } from './filterOps';
import { squareToQuad } from '../components/transformTool';

type Pt = [number, number];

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
  /** alfa per pixel (0..255), per kleur; latere kleuren liggen erboven */
  inks: { color: string; alpha: Uint8ClampedArray }[];
}

let probe: OffscreenCanvasRenderingContext2D | null = null;
const cssOf = (s: TextRunStyle) => fontCss(s as TextStyle, drawn(s).px);

/** Alles wat nodig is om deze tekst te meten en te tekenen: lettertypes, letterfuncties en afbreekpatronen. */
export async function loadTextFonts(info: TextInfo) {
  await Promise.all([loadFaces(info), loadHyphens(info.hyphen), needsOutlines(info) ? loadOutlines(info) : null]);
}

function setFont(g: OffscreenCanvasRenderingContext2D, s: TextRunStyle, tracking = s.tracking) {
  g.font = cssOf(s);
  (g as any).letterSpacing = `${tracking / ((s.hs ?? 100) / 100)}px`;
  (g as any).fontVariantCaps = s.caps === 'small' ? 'small-caps' : 'normal';
}
/** De tekens zoals ze getekend worden (hoofdletters). */
const shownText = (t: string, s: TextRunStyle) => (s.caps === 'all' ? t.toUpperCase() : t);
/** Meet tekst zoals het canvas ze tekent. */
export const canvasMeasure: Measure = {
  width(t, s) {
    const g = (probe ??= new OffscreenCanvas(4, 4).getContext('2d')!);
    if (s.feat) {
      const r = shapeRun(t, s);
      if (r) return r.w;
    }
    setFont(g, s);
    return g.measureText(shownText(t, s)).width * ((s.hs ?? 100) / 100);
  },
  metrics(s) {
    const g = (probe ??= new OffscreenCanvas(4, 4).getContext('2d')!);
    g.font = fontCss(s as TextStyle);
    const m = g.measureText('Hg');
    return { asc: m.fontBoundingBoxAscent ?? s.size * 0.8, desc: m.fontBoundingBoxDescent ?? s.size * 0.2 };
  },
  hyphens,
};

/** Tekent de tekst in alfa. De opbouw is dezelfde als die van het tekstvak op het scherm. */
export function drawText(input: TextInfo): Drawn | null {
  const info = { ...input, content: input.content.replace(/\r/g, '') };
  if (!info.content.trim()) return null;
  const pl = placeText(info, canvasMeasure);
  if (!pl.glyphs.length) return null;
  const ax = info.path ? 0 : info.x, ay = info.path ? 0 : info.y;
  const contours = info.warp || info.fit ? textContours(info, canvasMeasure, pl) : null;
  if (contours) {
    // gebogen tekst steekt buiten het gewone vak: begrenzing uit de contouren
    pl.x0 = pl.y0 = Infinity;
    pl.x1 = pl.y1 = -Infinity;
    for (const c of contours) for (const sp of c.subs) for (const a of sp.anchors) for (const q of [a.p, a.i, a.o]) {
      pl.x0 = Math.min(pl.x0, q[0] - ax);
      pl.x1 = Math.max(pl.x1, q[0] - ax);
      pl.y0 = Math.min(pl.y0, q[1] - ay);
      pl.y1 = Math.max(pl.y1, q[1] - ay);
    }
    if (pl.x1 < pl.x0) return null;
  }
  const big = info.fit ? 4 : Math.max(...pl.glyphs.map((g) => g.style.size + Math.abs(g.style.shift ?? 0))), track = info.fit ? 0 : Math.max(...pl.glyphs.map((g) => Math.abs(g.style.tracking)));
  const pad = Math.ceil(big * 0.6 + track);
  const ox = Math.floor(ax + pl.x0) - pad, oy = Math.floor(ay + pl.y0) - pad;
  const cw = Math.ceil(pl.x1 - pl.x0) + 2 * pad + 2, ch = Math.ceil(pl.y1 - pl.y0) + 2 * pad + 2;
  if (cw * ch > 400e6) throw new Error('Deze tekst is te groot om te tekenen. Maak de letters kleiner.');
  const c = new OffscreenCanvas(cw, ch);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  // elke kleur apart: zo blijft de rand van de letters zuiver van kleur
  const colors = info.fit ? [info.color] : [...new Set(pl.glyphs.map((q) => q.style.color))];
  const datas: Uint8ClampedArray[] = [];
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (const color of colors) {
    g.clearRect(0, 0, cw, ch);
    if (contours) g.fill(subsPath(contours.find((c) => c.color === color)?.subs ?? [], -ox, -oy));
    else for (const q of pl.glyphs) {
      if (q.style.color !== color) continue;
      setFont(g, q.style, q.mid ? 0 : q.style.tracking);
      const wide = (q.style.hs ?? 100) / 100;
      (g as any).wordSpacing = `${(q.ws ?? 0) / wide}px`;
      g.textAlign = q.mid ? 'center' : 'left';
      g.textBaseline = q.mid === 'xy' ? 'middle' : 'alphabetic';
      const x = ax + q.x - ox, y = ay + q.y - oy;
      const c = Math.cos(q.a), s = Math.sin(q.a);
      const shaped = q.style.feat ? shapeRun(q.s, q.style, q.ws) : null;
      if (shaped) {
        g.setTransform(c, s, -s, c, x, y);
        g.fill(subsPath(shaped.subs, q.mid ? -shaped.w / 2 : 0, q.mid === 'xy' ? drawn(q.style).px * 0.35 : 0));
      } else {
        if (q.a || wide !== 1) {
          g.setTransform(c * wide, s * wide, -s, c, x, y);
          g.fillText(shownText(q.s, q.style), 0, 0);
        } else g.fillText(shownText(q.s, q.style), x, y);
      }
      if (q.mid !== 'xy') {
        g.setTransform(c, s, -s, c, x, y);
        for (const [rx0, ry0, rx1, ry1] of lineRects(q.style, q.w)) g.fillRect(q.mid ? rx0 - q.w / 2 : rx0, ry0, rx1 - rx0, ry1 - ry0);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    const data = g.getImageData(0, 0, cw, ch).data;
    datas.push(data);
    // exacte inkt zoeken
    for (let y = 0; y < ch; y++) {
      const row = y * cw * 4;
      for (let x = 0; x < cw; x++) {
        if (data[row + x * 4 + 3]) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const inks = datas.map((data, i) => {
    const alpha = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = data[((y0 + y) * cw + x0 + x) * 4 + 3];
    return { color: colors[i], alpha };
  });
  return { x: ox + x0, y: oy + y0, w, h, inks };
}

/** Bron van het slim object: de getekende tekst, in tegels. */
export function textSource(d: DocSession, info: TextInfo, size: { width: number; height: number } = d.history.current): Pick<SmartObject, 'tiles' | 'bounds'> | null {
  const st = { ...size, space: d.history.current.space };
  const dr = drawText(info);
  if (!dr) return null;
  const bx0 = Math.max(0, dr.x), by0 = Math.max(0, dr.y);
  const bx1 = Math.min(st.width, dr.x + dr.w), by1 = Math.min(st.height, dr.y + dr.h);
  if (bx1 <= bx0 || by1 <= by0) return null;
  const R = cover(st, { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 })!;
  const px = new Uint16Array(R.w * R.h * 4);
  const aLut = new Uint16Array(256);
  for (let i = 0; i < 256; i++) aLut[i] = toHalf(i / 255);
  for (const ink of dr.inks) {
    const rgb = convertColor(hexToRgb(ink.color), 'srgb', st.space);
    const half = rgb.map(toHalf);
    for (let y = by0; y < by1; y++) {
      const srow = (y - dr.y) * dr.w;
      let o = ((y - R.y) * R.w + (bx0 - R.x)) * 4;
      for (let x = bx0; x < bx1; x++, o += 4) {
        const a = ink.alpha[srow + x - dr.x];
        if (!a) continue;
        if (!px[o + 3] || a === 255) {
          px[o] = half[0];
          px[o + 1] = half[1];
          px[o + 2] = half[2];
          px[o + 3] = aLut[a];
          continue;
        }
        // letters van twee kleuren raken elkaar: gewoon over elkaar leggen
        const f = a / 255, under = fromHalf(px[o + 3]) * (1 - f), all = f + under;
        for (let k = 0; k < 3; k++) px[o + k] = toHalf((rgb[k] * f + fromHalf(px[o + k]) * under) / all);
        px[o + 3] = toHalf(all);
      }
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
  const l = await makeTextLayer(d, info);
  if (!l) return null;
  const cur = d.history.current;
  const { parentId, index } = d.activeContext();
  d.commit({ ...cur, layers: insertLayer(cur.layers, parentId, index, l), activeLayerId: l.id, editMask: false }, 'Tekst toevoegen');
  return l.id;
}

/** Een losse tekstlaag, nog niet in het document. */
export async function makeTextLayer(d: DocSession, info: TextInfo): Promise<PixelLayer | null> {
  await loadTextFonts(info);
  const src = textSource(d, info);
  if (!src) return null;
  const smart: SmartObject = { ...src, transform: null, filters: [] };
  const tiles = await renderSmart(d, smart);
  return { ...newPixelLayer(textLayerName(info.content), tiles), smart, text: { ...info } };
}

/** De gewijzigde laag voor deze tekst; null als er niets van overblijft. */
export async function rebuildText(d: DocSession, old: PixelLayer, info: TextInfo): Promise<Partial<PixelLayer> | null> {
  await loadTextFonts(info);
  const oldSmart = old.smart!;
  const src = textSource(d, info, oldSmart.transform ? UNBOUNDED : undefined);
  if (!src) return null;
  const smart: SmartObject = { ...oldSmart, ...src, transform: carryTransform(oldSmart.transform, oldSmart.bounds, src.bounds) };
  const tiles = await renderSmart(d, smart);
  const name = old.name === textLayerName(old.text!.content) ? textLayerName(info.content) : old.name;
  return { smart, tiles, text: { ...info }, name };
}

/** Tekst of opmaak van een tekstlaag wijzigen; lege tekst verwijdert de laag. */
export async function updateTextLayer(d: DocSession, layerId: string, info: TextInfo, label = 'Tekst bewerken') {
  const cur = d.history.current;
  const f = find(cur.layers, layerId);
  if (!f || f.layer.kind !== 'pixel' || !f.layer.text || !f.layer.smart) throw new Error('Deze tekstlaag bestaat niet meer.');
  const next = await rebuildText(d, f.layer, info);
  if (next) d.commit(updateLayer(d.history.current, layerId, next), label);
  else d.commit({ ...cur, layers: removeLayer(cur.layers, layerId), activeLayerId: null }, 'Tekst verwijderen');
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
        const pts: Pt[] = t ? ('quad' in t ? (t.quad as Pt[]) : ('mesh' in t ? (t.mesh as Pt[]) : 'planes' in t ? t.planes.flatMap((x) => x.q) : t.pins.map((p) => [p[2], p[3]] as Pt))) : [[l.smart.bounds.x, l.smart.bounds.y], [l.smart.bounds.x + l.smart.bounds.w, l.smart.bounds.y + l.smart.bounds.h]];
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
