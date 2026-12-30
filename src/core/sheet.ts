// Indeling van een contactblad: waar komt elke foto en elk bijschrift.
export interface SheetSpec {
  /** blad in millimeter */
  wMm: number;
  hMm: number;
  dpi: number;
  cols: number;
  rows: number;
  marginMm: number;
  gapMm: number;
  /** bijschrift onder elke foto; lettergrootte in punten, 0 = geen */
  captionPt: number;
  /** titel bovenaan; lettergrootte in punten, 0 = geen */
  titlePt: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface SheetLayout {
  w: number;
  h: number;
  cells: Box[];
  caption: { size: number; dy: number };
  title: { size: number; y: number };
}

export const PAPERS: { id: string; nl: string; w: number; h: number }[] = [
  { id: 'a4', nl: 'A4', w: 210, h: 297 },
  { id: 'a3', nl: 'A3', w: 297, h: 420 },
  { id: 'a5', nl: 'A5', w: 148, h: 210 },
  { id: '10x15', nl: 'Fotopapier 10 × 15 cm', w: 100, h: 150 },
  { id: '20x30', nl: 'Fotopapier 20 × 30 cm', w: 200, h: 300 },
];

export function sheetLayout(s: SheetSpec): SheetLayout | null {
  const px = (mm: number) => (mm / 25.4) * s.dpi, pt = (v: number) => (v / 72) * s.dpi;
  const w = Math.round(px(s.wMm)), h = Math.round(px(s.hMm)), m = px(s.marginMm), g = px(s.gapMm);
  const cap = s.captionPt > 0 ? pt(s.captionPt) : 0, title = s.titlePt > 0 ? pt(s.titlePt) : 0;
  const top = m + (title ? title * 1.7 : 0), capH = cap * 1.6;
  const cw = (w - 2 * m - (s.cols - 1) * g) / s.cols, ch = (h - top - m - (s.rows - 1) * g) / s.rows - capH;
  if (cw < 8 || ch < 8) return null;
  const cells: Box[] = [];
  for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) cells.push({ x: Math.round(m + c * (cw + g)), y: Math.round(top + r * (ch + capH + g)), w: Math.floor(cw), h: Math.floor(ch) });
  return { w, h, cells, caption: { size: cap, dy: cap * 0.3 }, title: { size: title, y: m } };
}

/** Foto van w × h in een vak: passend (alles te zien) of vullend (bijgesneden). */
export function fitCell(w: number, h: number, cell: Box, fill: boolean): { crop: Box; at: Box } {
  if (!fill) {
    const k = Math.min(cell.w / w, cell.h / h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    return { crop: { x: 0, y: 0, w, h }, at: { x: cell.x + Math.floor((cell.w - W) / 2), y: cell.y + Math.floor((cell.h - H) / 2), w: W, h: H } };
  }
  const r = cell.w / cell.h, cw = Math.max(1, Math.min(w, Math.round(h * r))), ch = Math.max(1, Math.min(h, Math.round(w / r)));
  return { crop: { x: Math.floor((w - cw) / 2), y: Math.floor((h - ch) / 2), w: cw, h: ch }, at: { ...cell } };
}
