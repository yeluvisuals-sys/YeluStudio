// Een PDF, SVG, animatie of TIFF met meer bladzijden openen: welke bladzijden, hoe groot en waar naartoe.
import { useState } from 'react';
import { setUi, useUi } from '../app/store';
import { openPages } from '../app/pages';
import { Floating } from './SelectionDialogs';

const KIND: Record<string, { file: string; one: string; many: string }> = {
  pdf: { file: 'PDF', one: 'bladzijde', many: 'Bladzijden' },
  tiff: { file: 'TIFF', one: 'bladzijde', many: 'Bladzijden' },
  gif: { file: 'GIF', one: 'beeldje', many: 'Beeldjes' },
  svg: { file: 'SVG', one: 'tekening', many: 'Tekening' },
};

/** "1-3, 5" naar volgnummers vanaf 0; null als er iets niet klopt. */
export function parsePages(text: string, n: number): number[] | null {
  const out = new Set<number>();
  for (const part of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a < 1 || b > n || a > b) return null;
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

export function PagesDialog() {
  const job = useUi((s) => s.pagesJob);
  const n = job?.pages.length ?? 0;
  const vector = job?.kind === 'svg', dots = job?.kind === 'pdf';
  const [text, setText] = useState(job?.kind === 'gif' || n <= 1 ? (n > 1 ? `1-${n}` : '1') : '1');
  const [dpi, setDpi] = useState(300);
  const [width, setWidth] = useState(() => Math.max(job?.pages[0]?.[0] ?? 1, 2000));
  const [as, setAs] = useState<'docs' | 'layers'>(job?.kind === 'gif' ? 'layers' : 'docs');
  if (!job) return null;
  const k = KIND[job.kind];
  const pages = parsePages(text, n);
  const first = job.pages[pages?.[0] ?? 0] ?? [1, 1];
  const scale = vector ? width / Math.max(1, first[0]) : dots ? dpi / 72 : 1;
  const w = Math.max(1, Math.round(first[0] * scale)), h = Math.max(1, Math.round(first[1] * scale));
  const ok = !!pages && w <= 30000 && h <= 30000 && dpi >= 10 && width >= 1;
  const close = () => setUi({ dialog: null, pagesJob: null });
  return (
    <Floating title={`${k.file} openen`} en={dots ? 'Import PDF' : 'Open Pages'} onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (!ok || !pages) return; close(); void openPages(job, pages, { dpi, scale: vector ? scale : undefined, as: pages.length > 1 ? as : 'docs' }); }}>
        <p className="hint">{job.path.split(/[\\/]/).pop()}{n > 1 ? `, ${n} ${k.many.toLowerCase()}` : ''}</p>
        {n > 1 && (
          <label title="Pages">
            {k.many}
            <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="bijvoorbeeld 1-3, 5" aria-invalid={!pages} />
          </label>
        )}
        {n > 1 && !pages && <p className="hint warn">Typ nummers van 1 tot {n}, bijvoorbeeld 1-3, 5.</p>}
        {dots && (
          <label title="Resolution">
            Resolutie (punten per inch)
            <input type="number" min={10} max={1200} value={dpi} onChange={(e) => setDpi(Number(e.target.value))} />
          </label>
        )}
        {vector && <label title="Width">Breedte (px)<input autoFocus type="number" min={1} max={30000} value={Math.round(width)} onChange={(e) => setWidth(Number(e.target.value))} /></label>}
        {(pages?.length ?? 0) > 1 && (
          <label title="Open As">
            Openen als
            <select value={as} onChange={(e) => setAs(e.target.value as 'docs' | 'layers')}>
              <option value="docs">Elk een eigen document</option>
              <option value="layers">Lagen in één document</option>
            </select>
          </label>
        )}
        <p className="hint">Wordt {w} × {h} px.{dots || vector ? ' Tekst en vormen worden pixels; kies de grootte die je nodig hebt.' : ''}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!ok}>Openen</button>
        </footer>
      </form>
    </Floating>
  );
}
