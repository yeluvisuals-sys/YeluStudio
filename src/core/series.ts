// Een ontwerp vullen uit een lijst: de tabel lezen, kolommen aan lagen koppelen en tekst invullen.
import type { TextInfo, TextRun } from './document';

export interface Table {
  cols: string[];
  rows: string[][];
}

/** Leest cellen uit Excel (tabs) of een csv met ; of , en aanhalingstekens. De eerste rij zijn de kolomnamen. */
export function parseTable(text: string): Table {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = t.split('\n').find((l) => l.trim()) ?? '';
  const count = (c: string) => first.split(c).length;
  const sep = ['\t', ';', ','].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (t[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === sep) endCell();
    else if (c === '\n') endRow();
    else cell += c;
  }
  endRow();
  const [head = [], ...body] = rows;
  const seen = new Map<string, number>();
  const cols = head.map((h, i) => {
    const name = h || `Kolom ${i + 1}`, n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    return n > 1 ? `${name} ${n}` : name;
  });
  return { cols, rows: body.map((r) => cols.map((_, i) => r[i] ?? '')) };
}

export type RowData = Record<string, string>;
/** Kolomnamen in kleine letters, zodat {naam} en {Naam} hetzelfde zijn; {nr} telt de rijen. */
export function rowData(t: Table, i: number): RowData {
  return { nr: String(i + 1).padStart(String(t.rows.length).length, '0'), ...Object.fromEntries(t.cols.map((c, k) => [c.toLowerCase(), t.rows[i][k]])) };
}

const HOLE = /\{([^{}\n]+)\}/g;
export const holes = (s: string) => [...s.matchAll(HOLE)].map((m) => m[1].trim().toLowerCase());
export const fillIn = (s: string, d: RowData) => s.replace(HOLE, (all, k: string) => d[k.trim().toLowerCase()] ?? all);

/** Vult {kolommen} in een tekstlaag in; de opmaak van het gat gaat mee naar de nieuwe tekst. */
export function fillText(info: TextInfo, d: RowData): TextInfo {
  if (!info.runs?.length) return { ...info, content: fillIn(info.content, d) };
  const style: TextRun['s'][] = info.runs.flatMap((r) => Array<TextRun['s']>(r.n).fill(r.s));
  let out = '', last = 0;
  const st: TextRun['s'][] = [];
  for (const m of info.content.matchAll(HOLE)) {
    const v = d[m[1].trim().toLowerCase()];
    if (v === undefined) continue;
    out += info.content.slice(last, m.index) + v;
    st.push(...style.slice(last, m.index), ...Array<TextRun['s']>(v.length).fill(style[m.index]));
    last = m.index + m[0].length;
  }
  out += info.content.slice(last);
  st.push(...style.slice(last, info.content.length));
  return { ...info, content: out, runs: group(st) };
}

/** De hele tekst vervangen: de opmaak van het eerste stuk geldt voor alles. */
export function replaceText(info: TextInfo, v: string): TextInfo {
  const { runs, ...rest } = info;
  return { ...rest, content: v, ...(runs?.[0]?.s && v ? { runs: [{ n: v.length, s: runs[0].s }] } : {}) };
}

function group(st: TextRun['s'][]): TextRun[] {
  const out: TextRun[] = [];
  for (const s of st) {
    const l = out.at(-1);
    if (l && l.s === s) l.n++;
    else out.push(s ? { n: 1, s } : { n: 1 });
  }
  return out;
}

/** Leeg, nee, 0, uit, false en een streepje verbergen een laag. */
export const isYes = (v: string) => !/^(|0|-|n|nee|no|uit|off|onwaar|false)$/i.test(v.trim());

/** Middenuitsnede van w × h die de verhouding van W × H heeft. */
export function coverCrop(w: number, h: number, W: number, H: number) {
  const r = W / H, cw = Math.max(1, Math.min(w, Math.round(h * r))), ch = Math.max(1, Math.min(h, Math.round(w / r)));
  return { x: Math.floor((w - cw) / 2), y: Math.floor((h - ch) / 2), w: cw, h: ch };
}
