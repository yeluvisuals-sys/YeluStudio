// Letters als vectoren: voor OpenType-functies, gebogen tekst en het omzetten van tekst naar vormen.
// HarfBuzz zet de tekens om naar de juiste lettervormen; het lettertypebestand zelf blijft op de computer.
import type { TextInfo, TextRunStyle } from '../../core/document';
import type { SubPath, Vec } from '../../core/path';
import { RUN_KEYS, drawn, placeText, type Measure, type Placed } from '../../core/textLayout';
import { parseFeatures } from '../../core/textFeatures';
import { warpSubPath } from '../../core/warps';
import { letterwork, type LetterGlyph } from '../../core/lettering';
import list from './fontList.json';

type HB = typeof import('harfbuzzjs');
interface Loaded {
  font: InstanceType<HB['Font']>;
  upem: number;
  features: Set<string>;
  bold: boolean;
  italic: boolean;
}

let hb: HB | null = null;
const faces = new Map<string, Loaded | null>();
const key = (s: Pick<TextRunStyle, 'font' | 'bold' | 'italic'>) => `${s.font.toLowerCase()}|${s.bold ? 1 : 0}|${s.italic ? 1 : 0}`;

/** Het bestand van een lettertype: meegeleverd, of geïnstalleerd op deze computer. */
async function fontFile(s: TextRunStyle): Promise<{ data: ArrayBuffer; bold: boolean; italic: boolean; post?: string; wght?: number } | null> {
  const own = list.find((f) => f.name.toLowerCase() === s.font.toLowerCase());
  if (own) {
    const want = s.bold ? 700 : 400;
    const top = (w: string) => Number(w.split(' ').pop());
    const best = [...own.faces].sort((a, b) => Number((b.style === 'italic') === s.italic) - Number((a.style === 'italic') === s.italic) || Math.abs(top(a.weight) - want) - Math.abs(top(b.weight) - want))[0];
    const r = await fetch('./fonts/' + best.file.split('/').map(encodeURIComponent).join('/'));
    const range = best.weight.split(' ').length > 1;
    return { data: await r.arrayBuffer(), bold: s.bold && !range && top(best.weight) < 600, italic: s.italic && best.style !== 'italic', ...(range ? { wght: want } : {}) };
  }
  const query = (window as any).queryLocalFonts as undefined | (() => Promise<{ family: string; fullName: string; postscriptName: string; style: string; blob(): Promise<Blob> }[]>);
  if (!query) return null;
  const all = await query.call(window).catch(() => []);
  const fam = all.filter((f) => f.family.toLowerCase() === s.font.toLowerCase());
  const use = fam.length ? fam : all.filter((f) => f.fullName.toLowerCase() === s.font.toLowerCase());
  if (!use.length) return null;
  const isB = (f: { style: string }) => /bold|black|heavy/i.test(f.style) && !/semi|demi/i.test(f.style), isI = (f: { style: string }) => /italic|oblique/i.test(f.style);
  const plain = (f: { style: string }) => (/^(regular|normal|book|roman|bold|italic|oblique|bold italic|bold oblique)$/i.test(f.style) ? 0 : 1);
  const best = [...use].sort((a, b) => Number(isI(b) === s.italic) - Number(isI(a) === s.italic) || Number(isB(b) === s.bold) - Number(isB(a) === s.bold) || plain(a) - plain(b))[0];
  return { data: await (await best.blob()).arrayBuffer(), bold: s.bold && !isB(best), italic: s.italic && !isI(best), post: best.postscriptName };
}

/** In een verzameling (.ttc) het juiste lettertype zoeken. */
function faceIndex(data: ArrayBuffer, post?: string): number {
  const v = new DataView(data);
  if (v.byteLength < 16 || v.getUint32(0) !== 0x74746366) return 0; // 'ttcf'
  const n = v.getUint32(8);
  for (let k = 0; k < n; k++) {
    const at = v.getUint32(12 + 4 * k), tables = v.getUint16(at + 4);
    for (let t = 0; t < tables; t++) {
      const rec = at + 12 + 16 * t;
      if (v.getUint32(rec) !== 0x6e616d65) continue; // 'name'
      const name = v.getUint32(rec + 8), cnt = v.getUint16(name + 2), str = name + v.getUint16(name + 4);
      for (let i = 0; i < cnt; i++) {
        const r = name + 6 + 12 * i;
        if (v.getUint16(r + 6) !== 6) continue;
        const raw = new Uint8Array(data, str + v.getUint16(r + 10), v.getUint16(r + 8));
        if (String.fromCharCode(...raw.filter((c) => c)) === post) return k;
      }
    }
  }
  return 0;
}

async function load(s: TextRunStyle) {
  const k = key(s);
  if (faces.has(k)) return;
  hb ??= await import('harfbuzzjs');
  const f = await fontFile(s);
  if (!f) {
    faces.set(k, null);
    return;
  }
  const face = new hb.Face(new hb.Blob(f.data), faceIndex(f.data, f.post));
  const font = new hb.Font(face);
  if (f.wght) font.setVariations([new hb.Variation('wght', f.wght)]);
  faces.set(k, { font, upem: face.upem, features: new Set([...face.getTableFeatureTags('GSUB'), ...face.getTableFeatureTags('GPOS')]), bold: f.bold, italic: f.italic });
}

const styles = (info: TextInfo): TextRunStyle[] => [info, ...(info.runs ?? []).map((r) => ({ ...info, ...r.s }))];

/** Leest de lettertypes van deze tekst in als vectoren. */
export async function loadOutlines(info: TextInfo) {
  await Promise.all([...new Map(styles(info).map((s) => [key(s), s])).values()].map(load));
}

/** Of deze tekst als vectoren getekend wordt. */
export const needsOutlines = (info: TextInfo) => !!info.warp || !!info.fit || styles(info).some((s) => !!s.feat);

/** OpenType-functies die het lettertype zelf heeft. */
export async function fontFeatures(s: TextRunStyle): Promise<Set<string>> {
  await load(s);
  return faces.get(key(s))?.features ?? new Set();
}

export const hasOutlines = (s: TextRunStyle) => !!faces.get(key(s));

interface Shaped {
  w: number;
  /** contouren vanaf het begin van de basislijn, y naar onder */
  subs: SubPath[];
}

const cache = new Map<string, Shaped>();

/** Een stuk tekst in één opmaak. null als het lettertype niet als bestand te lezen is. */
export function shapeRun(text: string, s: TextRunStyle, ws = 0): Shaped | null {
  const f = faces.get(key(s));
  if (!f || !hb) return null;
  const id = JSON.stringify([text, ws, RUN_KEYS.map((k) => (k === 'color' ? 0 : s[k]))]);
  const hit = cache.get(id);
  if (hit) return hit;
  const feats = parseFeatures(s.feat).map(([t, v]) => new hb!.Feature(t, v));
  const size = drawn(s).px;
  // kleine kapitalen: uit het lettertype zelf, anders verkleinde hoofdletters
  const real = s.caps === 'small' && f.features.has('smcp');
  if (real) feats.push(new hb.Feature('smcp', 1));
  const parts: { t: string; k: number }[] = [];
  if (s.caps === 'all') parts.push({ t: text.toUpperCase(), k: 1 });
  else if (s.caps === 'small' && !real) for (const m of text.matchAll(/\p{Ll}+|\P{Ll}+/gu)) parts.push(/\p{Ll}/u.test(m[0]) ? { t: m[0].toUpperCase(), k: 0.7 } : { t: m[0], k: 1 });
  else parts.push({ t: text, k: 1 });
  const wide = (s.hs ?? 100) / 100;
  const subs: SubPath[] = [];
  let x = 0;
  for (const p of parts) {
    const b = new hb.Buffer();
    b.addText(p.t);
    b.guessSegmentProperties();
    // gespreide letters krijgen geen ligaturen, net als in de browser
    hb.shape(f.font, b, s.tracking && !/liga/.test(s.feat ?? '') ? [...feats, new hb.Feature('liga', 0), new hb.Feature('clig', 0)] : feats);
    const g = b.getGlyphInfosAndPositions();
    const sc = (size * p.k) / f.upem;
    g.forEach((q, i) => {
      const ox = x + (q.xOffset ?? 0) * sc * wide, oy = -(q.yOffset ?? 0) * sc;
      const at = (px: number, py: number): Vec => [ox + (px + (f.italic ? py * 0.25 : 0)) * sc * wide, oy - py * sc];
      const out = toSubs(f.font.glyphToJson(q.codepoint), at);
      subs.push(...out);
      // nagemaakt vet: dezelfde letter een tikje opzij erbij
      if (f.bold) subs.push(...toSubs(f.font.glyphToJson(q.codepoint), (px, py) => at(px + f.upem * 0.03, py)));
      x += (q.xAdvance ?? 0) * sc * wide;
      const last = g[i + 1]?.cluster !== q.cluster;
      if (last) x += s.tracking + (p.t[q.cluster] === ' ' ? ws : 0);
    });
  }
  const r = { w: x, subs };
  if (cache.size > 4000) cache.clear();
  cache.set(id, r);
  return r;
}

function toSubs(cmds: { type: string; values: number[] }[], at: (x: number, y: number) => Vec): SubPath[] {
  const out: SubPath[] = [];
  let cur: SubPath | null = null;
  const third = (a: Vec, b: Vec): Vec => [a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3];
  for (const { type, values: v } of cmds) {
    if (type === 'M') out.push((cur = { closed: true, anchors: [node(at(v[0], v[1]))] }));
    else if (cur && type === 'L') cur.anchors.push(node(at(v[0], v[1])));
    else if (cur && (type === 'Q' || type === 'C')) {
      const prev = cur.anchors[cur.anchors.length - 1];
      const end = type === 'Q' ? at(v[2], v[3]) : at(v[4], v[5]);
      const c = at(v[0], v[1]);
      prev.o = type === 'Q' ? third(prev.p, c) : c;
      const n = node(end);
      n.i = type === 'Q' ? third(end, c) : at(v[2], v[3]);
      cur.anchors.push(n);
    }
  }
  for (const s of out) {
    // het laatste punt valt samen met het eerste
    const a = s.anchors[0], z = s.anchors[s.anchors.length - 1];
    if (s.anchors.length > 1 && Math.hypot(a.p[0] - z.p[0], a.p[1] - z.p[1]) < 1e-6) {
      a.i = z.i;
      s.anchors.pop();
    }
  }
  return out.filter((s) => s.anchors.length > 1);
}
const node = (p: Vec) => ({ p, i: [...p] as Vec, o: [...p] as Vec });

const rect = (x0: number, y0: number, x1: number, y1: number): SubPath => ({ closed: true, anchors: [node([x0, y0]), node([x1, y0]), node([x1, y1]), node([x0, y1])] });

/** Onderstreping en doorhaling van een stuk, vanaf de basislijn van de gewone regel. */
export function lineRects(s: TextRunStyle, w: number): [number, number, number, number][] {
  const { px, up } = drawn(s), t = Math.max(1, px * 0.06);
  const out: [number, number, number, number][] = [];
  if (s.underline) out.push([0, up + px * 0.1, w, up + px * 0.1 + t]);
  if (s.strike) out.push([0, -px * 0.27 - t / 2, w, -px * 0.27 + t / 2]);
  return out;
}

export interface Contours {
  color: string;
  subs: SubPath[];
}

/** De letters van één regel, elk apart, op een vaste grootte van 1000 pixels. */
function lineLetters(line: string, s: TextRunStyle): LetterGlyph[] {
  const st: TextRunStyle = { ...s, size: 1000, tracking: 0, underline: false, strike: false, pos: undefined, shift: undefined, hs: undefined };
  const chars = [...line], out: LetterGlyph[] = [];
  let sofar = '';
  for (const c of chars) {
    sofar += c;
    const g = shapeRun(c, st), all = shapeRun(sofar, st);
    if (!g || !all) throw new Error(`Het lettertype "${s.font}" is niet als bestand te lezen. Kies voor deze tekst een ander lettertype.`);
    const x = all.w - g.w, mv = (p: Vec): Vec => [p[0] + x, p[1]];
    out.push({ x, w: g.w, subs: g.subs.map((sp) => ({ closed: true, anchors: sp.anchors.map((a) => ({ p: mv(a.p), i: mv(a.i), o: mv(a.o) })) })) });
  }
  return out;
}

/** De hele tekst als contouren in documentpixels, per kleur. Meldt een lettertype dat niet te lezen is. */
export function textContours(info: TextInfo, m: Measure, placed: Placed = placeText(info, m)): Contours[] {
  if (info.fit) {
    const at = (p: Vec): Vec => [p[0] + info.x, p[1] + info.y];
    const subs = letterwork(info.content, info.fit, (l) => lineLetters(l, info), info.align === 'left' || info.align === 'right' ? info.align : 'center');
    return [{ color: info.color, subs: subs.map((sp) => ({ closed: true, anchors: sp.anchors.map((a) => ({ p: at(a.p), i: at(a.i), o: at(a.o) })) })) }];
  }
  const out = new Map<string, SubPath[]>();
  const ax = info.path ? 0 : info.x, ay = info.path ? 0 : info.y;
  for (const g of placed.glyphs) {
    const r = shapeRun(g.s, g.style, g.ws);
    if (!r) throw new Error(`Het lettertype "${g.style.font}" is niet als bestand te lezen. Kies voor deze tekst een ander lettertype.`);
    const dx = g.mid ? -r.w / 2 : 0;
    const dy = g.mid === 'xy' ? drawn(g.style).px * 0.35 : 0;
    const c = Math.cos(g.a), s = Math.sin(g.a);
    const map = ([x, y]: Vec): Vec => [ax + g.x + (x + dx) * c - (y + dy) * s, ay + g.y + (x + dx) * s + (y + dy) * c];
    const subs = [...r.subs, ...(g.mid === 'xy' ? [] : lineRects(g.style, r.w).map((q) => rect(...q)))];
    const list = out.get(g.style.color) ?? [];
    for (const sp of subs) list.push({ closed: true, anchors: sp.anchors.map((a) => ({ p: map(a.p), i: map(a.i), o: map(a.o) })) });
    out.set(g.style.color, list);
  }
  let res = [...out].map(([color, subs]) => ({ color, subs }));
  if (info.warp) {
    const box = { x: ax + placed.x0, y: ay + placed.y0, w: Math.max(1, placed.x1 - placed.x0), h: Math.max(1, placed.y1 - placed.y0) };
    const p = { style: info.warp.style, bend: info.warp.bend / 100, h: info.warp.h / 100, v: info.warp.v / 100, vertical: info.vertical };
    res = res.map((c) => ({ ...c, subs: c.subs.map((sp) => warpSubPath(sp, p, box)) }));
  }
  return res;
}

export function subsPath(subs: SubPath[], dx = 0, dy = 0): Path2D {
  const p = new Path2D();
  for (const sp of subs) {
    const a = sp.anchors;
    p.moveTo(a[0].p[0] + dx, a[0].p[1] + dy);
    const n = sp.closed ? a.length : a.length - 1;
    for (let k = 0; k < n; k++) {
      const e = a[(k + 1) % a.length];
      p.bezierCurveTo(a[k].o[0] + dx, a[k].o[1] + dy, e.i[0] + dx, e.i[1] + dy, e.p[0] + dx, e.p[1] + dy);
    }
    if (sp.closed) p.closePath();
  }
  return p;
}
