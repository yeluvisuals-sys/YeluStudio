// Contactbladen: veel foto's klein op een blad, met de bestandsnaam eronder. Elk blad is een gewoon
// document met een laag per foto, dus alles blijft aan te passen.
import { newDocument, type DocState, type Layer, type PixelLayer, type TextStyle } from '../../core/document';
import { fitCell, sheetLayout, type SheetSpec } from '../../core/sheet';
import type { SpaceId } from '../../shared/api';
import { convertColor, hexToRgb } from '../../core/color';
import { DocSession } from './session';
import { engine } from './region';
import { makeTextLayer } from './textOps';

export interface SheetOptions extends SheetSpec {
  files: string[];
  /** vak helemaal vullen (bijsnijden) in plaats van de hele foto tonen */
  fill: boolean;
  title: string;
  background: string;
  ink: string;
  font: string;
  space: SpaceId;
}

export const sheetCount = (o: Pick<SheetOptions, 'files' | 'cols' | 'rows'>) => Math.ceil(o.files.length / Math.max(1, o.cols * o.rows));
const nameOf = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '');

type Gpu = DocSession['gpu'];
type Api = DocSession['api'];

export async function buildSheet(gpu: Gpu, api: Api, o: SheetOptions, page: number, open: (file: string, signal: AbortSignal) => Promise<DocSession>, onProgress: (f: number) => void, signal: AbortSignal, failed: { file: string; error: string }[]): Promise<DocSession> {
  const L = sheetLayout(o);
  if (!L) throw new Error('Zoveel vakken passen niet op dit blad.');
  const per = o.cols * o.rows, files = o.files.slice(page * per, (page + 1) * per), pages = sheetCount(o);
  const bg = convertColor(hexToRgb(o.background), 'srgb', o.space);
  const opts = { title: `${o.title.trim() || 'Contactblad'}${pages > 1 ? ` ${page + 1}` : ''}`, width: L.w, height: L.h, space: o.space };
  const style: TextStyle = { font: o.font, size: L.caption.size, bold: false, italic: false, color: o.ink, align: 'center', leading: 1.2, tracking: 0 };
  return DocSession.fromTree(gpu, api, opts, async (h) => {
    const layers: Layer[] = [];
    for (const [i, file] of files.entries()) {
      if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      onProgress(i / files.length);
      const cell = L.cells[i];
      let under = cell.y + cell.h;
      try {
        const d = await open(file, signal);
        try {
          const st = d.history.current, f = fitCell(st.width, st.height, cell, o.fill);
          under = f.at.y + f.at.h;
          let px = await d.compositePixels(undefined, signal);
          if (st.space !== o.space) px = await api.convertPixels(st.space, o.space, px);
          const out = await engine(d, 'export_prep', { w: st.width, h: st.height, cropX: f.crop.x, cropY: f.crop.y, cropW: f.crop.w, cropH: f.crop.h, outW: f.at.w, outH: f.at.h, sharpen: 1, medium: 'print' }, new Uint16Array(px), signal);
          layers.push(h.pixels(nameOf(file), new Uint8Array(out.buffer), f.at.w, f.at.h, f.at.x, f.at.y));
        } finally {
          await d.close();
        }
      } catch (e: any) {
        if (e?.name === 'AbortError' || signal.aborted) throw e;
        failed.push({ file, error: String(e?.message ?? e) });
        continue;
      }
      if (L.caption.size > 0) layers.push(...(await caption(h.session, nameOf(file), style, cell.x + cell.w / 2, under + L.caption.dy, cell.w)));
    }
    if (L.title.size > 0 && o.title.trim()) layers.push(...(await caption(h.session, `${o.title.trim()}${pages > 1 ? ` (${page + 1}/${pages})` : ''}`, { ...style, size: L.title.size, bold: true }, L.w / 2, L.title.y, L.w)));
    const back = newDocument({ ...opts, background: [bg[0], bg[1], bg[2], 1] }).layers[0];
    return { layers: [...layers.reverse(), back], extra: { ppi: o.dpi } as Partial<DocState> };
  }, 'Contactblad');
}

/** Gecentreerde regel; te lange namen worden ingekort met een beletselteken. */
async function caption(s: DocSession, text: string, style: TextStyle, cx: number, y: number, max: number): Promise<PixelLayer[]> {
  const g = new OffscreenCanvas(1, 1).getContext('2d')!;
  g.font = `${style.bold ? 'bold ' : ''}${style.size}px "${style.font}", sans-serif`;
  let t = text;
  while (t.length > 4 && g.measureText(t).width > max) t = `${t.slice(0, -2).trimEnd()}…`;
  const l = await makeTextLayer(s, { ...style, content: t, x: cx, y, vertical: false });
  return l ? [l] : [];
}
