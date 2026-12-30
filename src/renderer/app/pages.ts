// Bestanden met bladzijden: PDF, SVG, geanimeerde GIF en TIFF met meer dan één beeld.
import { DocSession } from '../doc/session';
import { runTask, setUi, toast, ui, useUi } from './store';
import type { OpenedImage } from '../../shared/api';

export interface PagesJob {
  path: string;
  kind: 'pdf' | 'svg' | 'gif' | 'tiff';
  /** maten per bladzijde (PDF: punten van 1/72 inch) */
  pages: [number, number][];
}

const api = () => window.yelu;

/** Vraagt zo nodig welke bladzijden open moeten. true = dit bestand is hiermee afgehandeld. */
export async function askPages(path: string): Promise<boolean> {
  if (!/\.(pdf|svg|gif|tiff?)$/i.test(path)) return false;
  const r = await runTask('Bestand bekijken', () => api().engineCall('file_pages', { path }, new ArrayBuffer(0)), false);
  if (!r) return true; // de fout is al getoond
  const f = r.head.file as { kind: PagesJob['kind'] | 'image'; pages: [number, number][] };
  if (f.kind === 'image' || ((f.kind === 'gif' || f.kind === 'tiff') && f.pages.length < 2)) return false;
  if (!f.pages.length) {
    toast('Er staat geen bladzijde in dit bestand.', 'warning');
    return true;
  }
  setUi({ dialog: 'pages', pagesJob: { path, kind: f.kind, pages: f.pages } });
  // het volgende bestand pas als dit klaar is
  await new Promise<void>((res) => {
    const un = useUi.subscribe((s) => {
      if (s.dialog !== 'pages' && !s.task) {
        un();
        res();
      }
    });
  });
  return true;
}

export async function openPages(job: PagesJob, pages: number[], o: { dpi: number; scale?: number; as: 'docs' | 'layers' }) {
  const gpu = ui().gpu;
  if (!gpu) return;
  const { addDoc } = await import('./actions');
  const base = job.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '');
  const read = async (p: number): Promise<OpenedImage> => {
    const img = await api().decodeImage(job.path, 'auto', { page: p, dpi: o.dpi, ...(o.scale && { scale: o.scale }) });
    return { ...img, name: job.pages.length > 1 ? `${base} ${p + 1}` : base };
  };
  const docs = await runTask(`${base} openen`, async (progress, signal) => {
    const out: DocSession[] = [];
    try {
      for (const [i, p] of pages.entries()) {
        const img = await read(p);
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        if (o.as === 'docs' || !out.length) {
          const d = await DocSession.fromImage(gpu, api(), img);
          d.history.reset({ ...d.state, title: o.as === 'layers' ? base : img.name, ...(job.kind === 'pdf' && { ppi: o.dpi }), layers: d.state.layers.map((l) => ({ ...l, name: img.name })) }, 'Openen');
          out.push(d);
        } else await out[0].placeImage(img, undefined, signal);
        progress((i + 1) / pages.length);
      }
      return out;
    } catch (e) {
      for (const d of out) await d.close();
      throw e;
    }
  });
  for (const d of docs ?? []) addDoc(d);
}
