// Opbouw van tekst: opmaak per stuk (runs), automatische terugloop in een tekstvak en tekst op een pad.
// Dezelfde opbouw dient voor het tekstvak op het scherm en voor de getekende laag, zodat ze gelijk zijn.
import type { TextInfo, TextRun, TextRunStyle, TextStyle } from './document';
import { flatten, type SubPath, type Vec } from './path';

export const RUN_KEYS = ['font', 'size', 'bold', 'italic', 'color', 'tracking'] as const;

const same = (a: Partial<TextRunStyle> | undefined, b: Partial<TextRunStyle> | undefined) => RUN_KEYS.every((k) => a?.[k] === b?.[k]);

/** Runs die precies de tekst dekken, zonder lege of gelijke buren; undefined als alles de basisopmaak heeft. */
export function normalizeRuns(runs: TextRun[] | undefined, length: number): TextRun[] | undefined {
  if (!runs) return undefined;
  const out: TextRun[] = [];
  let at = 0;
  for (const r of [...runs, { n: length }]) {
    const n = Math.min(r.n, length - at);
    if (n <= 0) continue;
    at += n;
    const s = r.s && Object.keys(r.s).length ? r.s : undefined;
    const last = out[out.length - 1];
    if (last && same(last.s, s)) last.n += n;
    else out.push(s ? { n, s } : { n });
  }
  return out.some((r) => r.s) ? out : undefined;
}

/** Stukken met hun begin en einde. */
export function runSpans(info: Pick<TextInfo, 'content' | 'runs'>): { start: number; end: number; s?: Partial<TextRunStyle> }[] {
  let at = 0;
  return (normalizeRuns(info.runs, info.content.length) ?? [{ n: info.content.length }]).map((r) => ({ start: at, end: (at += r.n), s: r.s }));
}

function cut(info: Pick<TextInfo, 'content' | 'runs'>, a: number, b: number): TextRun[] {
  return runSpans(info).map((r) => ({ n: Math.min(r.end, b) - Math.max(r.start, a), s: r.s })).filter((r) => r.n > 0);
}

/** Opmaak van [a, b) wijzigen; zonder bereik (of over alles) geldt ze voor de hele tekst. */
export function styleRange(info: TextInfo, a: number, b: number, patch: Partial<TextRunStyle>): TextInfo {
  const len = info.content.length;
  if (a >= b || (a <= 0 && b >= len)) {
    // hele tekst: de basis verandert en afwijkingen in dezelfde eigenschap verdwijnen
    const runs = info.runs?.map((r) => {
      const s = { ...r.s };
      for (const k of Object.keys(patch) as (keyof TextRunStyle)[]) delete s[k];
      return { n: r.n, s };
    });
    return tidy({ ...info, ...patch, runs: normalizeRuns(runs, len) });
  }
  const runs = [...cut(info, 0, a), ...cut(info, a, b).map((r) => {
    const s: Partial<TextRunStyle> = { ...r.s, ...patch };
    for (const k of RUN_KEYS) if (s[k] === info[k]) delete s[k];
    return { n: r.n, s };
  }), ...cut(info, b, len)];
  return tidy({ ...info, runs: normalizeRuns(runs, len) });
}

function tidy(i: TextInfo): TextInfo {
  if (i.runs) return i;
  const { runs: _r, ...rest } = i;
  return rest;
}

/** Vervangt [a, b) door `text`; nieuwe tekst neemt de opmaak van het teken ervoor over. */
export function replaceText(info: TextInfo, a: number, b: number, text: string): TextInfo {
  const content = info.content.slice(0, a) + text + info.content.slice(b);
  if (!info.runs) return { ...info, content };
  const spans = runSpans(info);
  const from = b > a ? a : Math.max(0, a - 1);
  const s = spans.find((r) => from >= r.start && from < r.end)?.s;
  return tidy({ ...info, content, runs: normalizeRuns([...cut(info, 0, a), { n: text.length, s }, ...cut(info, b, info.content.length)], content.length) });
}

/** De volledige opmaak op een plaats in de tekst. */
export function styleAt(info: TextInfo, at: number): TextRunStyle {
  const spans = runSpans(info);
  const r = spans.find((x) => at >= x.start && at < x.end) ?? spans[spans.length - 1];
  return full(info, r?.s);
}

function full(info: TextStyle, s?: Partial<TextRunStyle>): TextRunStyle {
  return { font: info.font, size: info.size, bold: info.bold, italic: info.italic, color: info.color, tracking: info.tracking, ...s };
}

export interface Measure {
  /** breedte van een stuk tekst, letterafstand inbegrepen */
  width(text: string, s: TextRunStyle): number;
  metrics(s: TextRunStyle): { asc: number; desc: number };
}

export interface Piece {
  start: number;
  end: number;
  s: TextRunStyle;
  /** plaats binnen de regel */
  x: number;
  w: number;
}

export interface Line {
  start: number;
  end: number;
  /** eindigt op een echte nieuwe regel (of het einde van de tekst), niet op een automatische terugloop */
  hard: boolean;
  pieces: Piece[];
  w: number;
  /** de grootste opmaak op de regel bepaalt de hoogte */
  big: TextRunStyle;
  lh: number;
  /** bovenkant van de regel en basislijn, vanaf het ankerpunt */
  top: number;
  base: number;
}

function piecesOf(info: TextInfo, spans: ReturnType<typeof runSpans>, a: number, b: number, m: Measure): Piece[] {
  const out: Piece[] = [];
  let x = 0;
  for (const r of spans) {
    const s = Math.max(a, r.start), e = Math.min(b, r.end);
    if (e <= s) continue;
    const st = full(info, r.s);
    const w = m.width(info.content.slice(s, e), st);
    out.push({ start: s, end: e, s: st, x, w });
    x += w;
  }
  return out;
}

const total = (p: Piece[]) => p.reduce((w, q) => w + q.w, 0);

/** Verdeelt de tekst in regels, met terugloop op `info.box` pixels breedte. */
export function layoutLines(info: TextInfo, m: Measure): Line[] {
  const text = info.content;
  const spans = runSpans(info);
  const ranges: [number, number, boolean][] = [];
  let p = 0;
  for (const par of text.split('\n')) {
    const end = p + par.length;
    if (info.box && !info.vertical && !info.path) wrap(p, end);
    else ranges.push([p, end, true]);
    p = end + 1;
  }
  function wrap(a: number, end: number) {
    const W = info.box!;
    const width = (s: number, e: number) => total(piecesOf(info, spans, s, e, m));
    let start = a;
    let at = a;
    const words = /\S+\s*|\s+/g;
    for (const match of text.slice(a, end).matchAll(words)) {
      const word = match[0];
      const ink = at + word.trimEnd().length;
      if (width(start, ink) > W && at > start) {
        ranges.push([start, at, false]);
        start = at;
      }
      // één woord breder dan het vak: op letters afbreken
      while (width(start, ink) > W) {
        let e = start;
        for (const ch of text.slice(start, ink)) {
          if (e > start && width(start, e + ch.length) > W) break;
          e += ch.length;
        }
        if (e >= ink) break;
        ranges.push([start, e, false]);
        start = e;
      }
      at += word.length;
    }
    ranges.push([start, end, true]);
  }
  let top = 0;
  return ranges.map(([start, end, hard]) => {
    const pieces = piecesOf(info, spans, start, end, m);
    const big = pieces.length ? pieces.reduce((b, q) => (q.s.size > b.size ? q.s : b), pieces[0].s) : styleAt(info, start);
    const { asc, desc } = m.metrics(big);
    const lh = Math.max(1, big.size * info.leading);
    const inkEnd = start + text.slice(start, end).trimEnd().length;
    const w = info.box ? total(piecesOf(info, spans, start, inkEnd, m)) : total(pieces);
    const line: Line = { start, end, hard, pieces, w, big, lh, top, base: top + (lh - (asc + desc)) / 2 + asc };
    top += lh;
    return line;
  });
}

export interface Glyph {
  s: string;
  style: TextRunStyle;
  x: number;
  y: number;
  /** draaiing in radialen (tekst op een pad) */
  a: number;
  /** x = midden van het teken in plaats van het begin; y = midden in plaats van basislijn */
  mid?: 'x' | 'xy';
}

export interface Placed {
  glyphs: Glyph[];
  /** ruime begrenzing vanaf het ankerpunt */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Plaatst alle tekens ten opzichte van het ankerpunt (bij een pad: in documentpixels). */
export function placeText(info: TextInfo, m: Measure): Placed {
  if (info.path) return onPath(info, m);
  const lines = layoutLines(info, m);
  const glyphs: Glyph[] = [];
  if (info.vertical) {
    // kolommen van rechts naar links, letters rechtop onder elkaar
    let right = lines[0].lh / 2, longest = 1;
    for (const l of lines) {
      const cx = right - l.lh / 2;
      right -= l.lh;
      let y = 0;
      for (const q of l.pieces) for (const ch of info.content.slice(q.start, q.end)) {
        glyphs.push({ s: ch, style: q.s, x: cx, y: y + q.s.size / 2, a: 0, mid: 'xy' });
        y += q.s.size + q.s.tracking;
      }
      longest = Math.max(longest, y);
    }
    return { glyphs, x0: right, y0: 0, x1: lines[0].lh / 2, y1: longest };
  }
  const maxW = Math.max(0, ...lines.map((l) => l.w));
  const last = lines[lines.length - 1];
  for (const l of lines) {
    const left = lineLeft(info, l, maxW);
    for (const q of l.pieces) glyphs.push({ s: info.content.slice(q.start, q.end), style: q.s, x: left + q.x, y: l.base, a: 0 });
  }
  const x0 = info.box || info.align === 'left' ? 0 : info.align === 'center' ? -maxW / 2 : -maxW;
  return { glyphs, x0, y0: 0, x1: x0 + (info.box ?? maxW), y1: last.top + last.lh };
}

/** Begin van een regel vanaf het ankerpunt. */
export function lineLeft(info: TextInfo, l: Line, _maxW: number) {
  const f = info.align === 'left' ? 0 : info.align === 'center' ? 0.5 : 1;
  return info.box ? (info.box - l.w) * f : -l.w * f;
}

/** Een pad als punten met hun afstand vanaf het begin. */
export function measurePath(sp: SubPath): { pts: Vec[]; at: number[]; length: number } {
  const pts = flatten(sp, 0.1);
  if (sp.closed && pts.length) pts.push(pts[0]);
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, at, length: at[at.length - 1] ?? 0 };
}

/** Dichtste plaats op het pad: afstand langs het pad en hoe ver het punt ervan ligt. */
export function nearestOnPath(sp: SubPath, q: Vec): { at: number; dist: number } {
  const p = measurePath(sp);
  let best = { at: 0, dist: Infinity };
  for (let i = 1; i < p.pts.length; i++) {
    const [ax, ay] = p.pts[i - 1], dx = p.pts[i][0] - ax, dy = p.pts[i][1] - ay;
    const l2 = dx * dx + dy * dy || 1;
    const f = Math.max(0, Math.min(1, ((q[0] - ax) * dx + (q[1] - ay) * dy) / l2));
    const dist = Math.hypot(q[0] - ax - f * dx, q[1] - ay - f * dy);
    if (dist < best.dist) best = { at: p.at[i - 1] + f * (p.at[i] - p.at[i - 1]), dist };
  }
  return best;
}

function onPath(info: TextInfo, m: Measure): Placed {
  const { sp, start, flip } = info.path!;
  const used: SubPath = flip ? { closed: sp.closed, anchors: [...sp.anchors].reverse().map((a) => ({ p: a.p, i: a.o, o: a.i })) } : sp;
  const p = measurePath(used);
  const flat: TextInfo = { ...info, content: info.content.replace(/\n/g, ' '), path: undefined, box: undefined, vertical: false };
  const line = layoutLines(flat, m)[0];
  const s0 = (flip ? p.length - start : start) - (info.align === 'left' ? 0 : info.align === 'center' ? line.w / 2 : line.w);
  const glyphs: Glyph[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let i = 1;
  for (const q of line.pieces) {
    let sofar = '';
    let prev = 0;
    for (const ch of flat.content.slice(q.start, q.end)) {
      sofar += ch;
      const w = m.width(sofar, q.s);
      let d = s0 + q.x + (prev + w) / 2;
      prev = w;
      if (sp.closed && p.length) d = ((d % p.length) + p.length) % p.length;
      if (d < 0 || d > p.length || p.pts.length < 2) continue; // voorbij het einde van een open pad
      if (p.at[i - 1] > d) i = 1;
      while (i < p.pts.length - 1 && p.at[i] < d) i++;
      const [ax, ay] = p.pts[i - 1], [bx, by] = p.pts[i];
      const f = (d - p.at[i - 1]) / (p.at[i] - p.at[i - 1] || 1);
      const x = ax + (bx - ax) * f, y = ay + (by - ay) * f;
      glyphs.push({ s: ch, style: q.s, x, y, a: Math.atan2(by - ay, bx - ax), mid: 'x' });
      x0 = Math.min(x0, x - q.s.size);
      x1 = Math.max(x1, x + q.s.size);
      y0 = Math.min(y0, y - q.s.size);
      y1 = Math.max(y1, y + q.s.size);
    }
  }
  if (!glyphs.length) return { glyphs, x0: 0, y0: 0, x1: 0, y1: 0 };
  return { glyphs, x0, y0, x1, y1 };
}
