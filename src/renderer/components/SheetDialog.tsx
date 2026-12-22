// Contactblad: foto's kiezen, blad en indeling instellen, met een schets van het resultaat.
import { useState } from 'react';
import { addDoc, openForBatch } from '../app/actions';
import { setUi, toast, ui } from '../app/store';
import { freePath, safeName } from '../app/automation';
import { buildSheet, sheetCount, type SheetOptions } from '../doc/sheets';
import { PAPERS, sheetLayout } from '../../core/sheet';
import { Modal } from './Dialogs';

const KEY = 'yelu.sheet.v1';
const START = { paper: 'a4', land: false, wMm: 210, hMm: 297, dpi: 300, cols: 4, rows: 5, marginMm: 10, gapMm: 4, captionPt: 7, titlePt: 14, title: '', fill: false, background: '#ffffff', out: 'open' as 'open' | 'pdf' };

export function SheetDialog() {
  const [files, setFiles] = useState<string[]>(() => { const f = ui().batchFiles ?? []; if (f.length) setUi({ batchFiles: undefined }); return f; });
  const [v, setV] = useState(() => {
    try {
      return { ...START, ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), title: '' } as typeof START;
    } catch {
      return START;
    }
  });
  const set = (p: Partial<typeof START>) => setV({ ...v, ...p });
  const close = () => setUi({ dialog: null });
  const paper = PAPERS.find((p) => p.id === v.paper);
  const [a, b] = paper ? [paper.w, paper.h] : [v.wMm, v.hMm];
  const spec = { ...v, wMm: v.land && paper ? b : a, hMm: v.land && paper ? a : b, titlePt: v.title.trim() ? v.titlePt : 0 };
  const L = sheetLayout(spec), pages = sheetCount({ files, ...v });
  const light = parseInt(v.background.slice(1, 3), 16) + parseInt(v.background.slice(3, 5), 16) + parseInt(v.background.slice(5, 7), 16) > 382;
  const add = (l: string[]) => setFiles((f) => [...new Set([...f, ...l])]);
  const num = (k: 'cols' | 'rows' | 'marginMm' | 'gapMm' | 'captionPt' | 'dpi' | 'wMm' | 'hMm', nl: string, en: string, min: number, max: number, step = 1) => (
    <label title={en}>{nl}<input type="number" min={min} max={max} step={step} value={v[k]} onChange={(e) => set({ [k]: Math.max(min, Math.min(max, Number(e.target.value) || 0)) })} /></label>
  );
  const go = async () => {
    localStorage.setItem(KEY, JSON.stringify(v));
    const gpu = ui().gpu!;
    const dir = v.out === 'pdf' ? await window.yelu.openFolderDialog('Map voor de PDF') : null;
    if (v.out === 'pdf' && !dir) return;
    close();
    const o: SheetOptions = { ...spec, files, ink: light ? '#222222' : '#e8e8e8', font: 'Inter', space: 'srgb' };
    const failed: { file: string; error: string }[] = [], ctl = new AbortController();
    // op een kleinere maat ontwikkelen volstaat voor een klein vakje
    const small = Math.max(...L!.cells.map((c) => Math.max(c.w, c.h))) * 2;
    const docs = [];
    let path = '';
    try {
      for (let i = 0; i < pages; i++) {
        const show = (f: number) => setUi({ task: { label: `Contactblad ${i + 1} van ${pages}`, progress: (i + f) / pages, cancel: () => ctl.abort() } });
        show(0);
        const d = await buildSheet(gpu, window.yelu, o, i, (f, s) => openForBatch(f, { mode: 'sidecar' }, null, s, small <= 3000 ? small : null), show, ctl.signal, failed);
        if (!dir) {
          docs.push(d);
          continue;
        }
        try {
          const st = d.history.current, px = await d.compositePixels(undefined, ctl.signal);
          if (!i) path = await freePath(dir, safeName(v.title.trim() || 'Contactblad'), 'pdf', new Set());
          await window.yelu.encodeImage({ path, format: 'pdf', width: st.width, height: st.height, bitDepth: 8, quality: 92, sourceSpace: 'srgb', targetSpace: 'srgb', embedIcc: true, lossless: false, ppi: v.dpi, paged: true, first: !i, more: i < pages - 1 }, px);
        } finally {
          await d.close();
        }
      }
      for (const d of docs) addDoc(d);
      toast(dir ? `Contactblad bewaard: ${path}` : pages > 1 ? `${pages} contactbladen geopend, elk als eigen document.` : 'Contactblad geopend. Elke foto en elke naam is een eigen laag.');
    } catch (e: any) {
      for (const d of docs) await d.close();
      if (e?.name !== 'AbortError') toast(`Het contactblad is niet gelukt: ${e?.message ?? e}`, 'error');
    } finally {
      setUi({ task: null });
    }
    if (failed.length) toast(`${failed.length} ${failed.length === 1 ? 'foto is' : "foto's zijn"} overgeslagen: ${failed.slice(0, 3).map((f) => f.file.split(/[\\/]/).pop()).join(', ')}${failed.length > 3 ? '…' : ''}`, 'warning', 10000);
  };
  return (
    <Modal title="Contactblad" en="Contact Sheet" onClose={close} wide>
      <div className="form sheet-dialog">
        <div className="range-row">
          <button type="button" title="Add Files" onClick={async () => add((await window.yelu.openImageDialog()) ?? [])}>Foto's kiezen…</button>
          <button type="button" title="Add Folder" onClick={async () => { const dir = await window.yelu.openFolderDialog("Map met foto's kiezen"); if (dir) add(await window.yelu.listImages(dir)); }}>Map kiezen…</button>
          {files.length > 0 && <button type="button" onClick={() => setFiles([])}>Lijst leegmaken</button>}
          <span className="dim">{files.length ? `${files.length} ${files.length === 1 ? 'foto' : "foto's"}, ${pages} ${pages === 1 ? 'blad' : 'bladen'}` : "Nog geen foto's gekozen"}</span>
        </div>
        <div className="sheet-cols">
          <div className="sheet-form">
            <label title="Paper Size">Blad<select value={v.paper} onChange={(e) => set({ paper: e.target.value })}>{PAPERS.map((p) => <option key={p.id} value={p.id}>{p.nl}</option>)}<option value="own">Eigen maat</option></select></label>
            {paper ? <label title="Orientation">Stand<select value={v.land ? 'l' : 'p'} onChange={(e) => set({ land: e.target.value === 'l' })}><option value="p">Staand</option><option value="l">Liggend</option></select></label> : <>{num('wMm', 'Breedte (mm)', 'Width', 20, 1000)}{num('hMm', 'Hoogte (mm)', 'Height', 20, 1000)}</>}
            {num('cols', 'Naast elkaar', 'Columns', 1, 20)}
            {num('rows', 'Onder elkaar', 'Rows', 1, 20)}
            {num('marginMm', 'Rand (mm)', 'Margin', 0, 100)}
            {num('gapMm', 'Tussenruimte (mm)', 'Spacing', 0, 50)}
            {num('dpi', 'Resolutie (dpi)', 'Resolution', 72, 600)}
            {num('captionPt', 'Naam (pt, 0 = geen)', 'Use Filename as Caption', 0, 40, 0.5)}
            <label title="Title">Titel bovenaan<input value={v.title} placeholder="Geen" onChange={(e) => set({ title: e.target.value })} /></label>
            <label title="Background">Kleur van het blad<input type="color" value={v.background} onChange={(e) => set({ background: e.target.value })} /></label>
          </div>
          <div className="sheet-preview">
            {L ? (
              <svg viewBox={`0 0 ${L.w} ${L.h}`} role="img" aria-label="Schets van het contactblad">
                <rect width={L.w} height={L.h} fill={v.background} />
                {spec.titlePt > 0 && <rect x={L.w * 0.3} y={L.title.y} width={L.w * 0.4} height={L.title.size * 0.8} fill={light ? '#555' : '#ccc'} />}
                {L.cells.map((c, i) => (
                  <g key={i} opacity={!files.length || i < files.length ? 1 : 0.25}>
                    <rect x={c.x} y={v.fill ? c.y : c.y + (c.h - Math.min(c.h, (c.w * 2) / 3)) / 2} width={c.w} height={v.fill ? c.h : Math.min(c.h, (c.w * 2) / 3)} fill="#7f8ea3" />
                    {L.caption.size > 0 && <rect x={c.x + c.w * 0.2} y={(v.fill ? c.y + c.h : c.y + (c.h + Math.min(c.h, (c.w * 2) / 3)) / 2) + L.caption.dy} width={c.w * 0.6} height={L.caption.size * 0.7} fill={light ? '#999' : '#bbb'} />}
                  </g>
                ))}
              </svg>
            ) : <p className="error">Zoveel vakken passen niet op dit blad.</p>}
          </div>
        </div>
        <label className="check" title="Crop to Fill"><input type="checkbox" checked={v.fill} onChange={(e) => set({ fill: e.target.checked })} />Vakken helemaal vullen (foto's worden bijgesneden)</label>
        <label title="Output">Resultaat<select value={v.out} onChange={(e) => set({ out: e.target.value as 'open' | 'pdf' })}><option value="open">Openen, om nog aan te passen of af te drukken</option><option value="pdf">Rechtstreeks bewaren als één PDF</option></select></label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" className="primary" disabled={!files.length || !L || !!ui().task} onClick={() => void go()}>{v.out === 'pdf' ? 'Map kiezen en bewaren' : 'Contactblad maken'}</button>
        </footer>
      </div>
    </Modal>
  );
}
