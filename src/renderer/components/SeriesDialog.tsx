// Reeks uit een lijst: plak cellen uit Excel, koppel kolommen aan lagen, bekijk een rij en exporteer alles.
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { BUILTIN_EXPORT_PRESETS, encodeOptionsFor, FORMAT_EXT, prepareExport } from '../app/exportPresets';
import { freePath, safeName } from '../app/automation';
import { autoBind, dropLayers, fillables, rowLayers, rowName, type Binding } from '../doc/series';
import { pixelsOf } from '../doc/compOps';
import { parseTable, rowData } from '../../core/series';
import { compile } from '../gpu/compositor';
import { Modal } from './Dialogs';

const KEY = 'yelu.series.preset';
const FULL = { ...BUILTIN_EXPORT_PRESETS.find((p) => p.id === 'b-client')!, id: 'png', name: 'PNG op ware grootte (met transparantie)', format: 'png' as const, sharpen: 0 as const, suffix: '' };
/** wat je intikte blijft staan zolang het document open is */
const drafts = new Map<string, { text: string; dir: string; binds: Binding[]; name: string }>();

export function SeriesDialog() {
  const doc = activeDoc();
  const own = useUi((s) => s.prefs.exportPresets);
  const old = doc && drafts.get(doc.id);
  const [text, setText] = useState(old?.text ?? '');
  const [dir, setDir] = useState(old?.dir ?? '');
  const [binds, setBinds] = useState<Binding[]>(old?.binds ?? []);
  const [name, setName] = useState(old?.name ?? '');
  const [at, setAt] = useState(0);
  const [pid, setPid] = useState(() => localStorage.getItem(KEY) ?? 'png');
  const [one, setOne] = useState(true);
  const [note, setNote] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const table = useMemo(() => parseTable(text), [text]);
  const list = useMemo(() => (doc ? fillables(doc) : []), [doc]);
  const cols = table.cols.join('\n');
  // nieuwe kolommen: koppel wat dezelfde naam heeft, en laat keuzes die nog kloppen staan
  useEffect(() => {
    const has = (c?: string) => !!c && table.cols.includes(c);
    setBinds((b) => {
      const kept = b.map((x) => ({ ...x, col: has(x.col) ? x.col : undefined, show: has(x.show) ? x.show : undefined })).filter((x) => x.col || x.show);
      return [...kept, ...autoBind(list, table.cols).filter((x) => !kept.some((k) => k.layerId === x.layerId))];
    });
  }, [cols, list]);
  useEffect(() => {
    if (doc) drafts.set(doc.id, { text, dir, binds, name });
  }, [doc, text, dir, binds, name]);
  const n = table.rows.length, i = Math.min(at, Math.max(0, n - 1));

  // voorbeeld van de gekozen rij
  useEffect(() => {
    if (!doc || !n) return;
    let alive = true;
    const ctl = new AbortController();
    // een melding van de vorige rij of map mag niet blijven staan
    setNote('');
    const timer = setTimeout(async () => {
      try {
        const layers = await rowLayers(doc, binds, rowData(table, i), dir, ctl.signal);
        let img: ImageData | null = null;
        try {
          if (!alive) return;
          await doc.fx.ensure(layers);
          const st = { ...doc.history.current, layers, selection: null };
          img = await doc.compositor.thumbnail(st, compile(st, { fx: doc.fx }), 420, 'reeks');
        } finally {
          dropLayers(doc, layers);
        }
        const c = canvas.current;
        if (!alive || !img || !c) return;
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d')!.putImageData(img, 0, 0);
        setNote('');
      } catch (e: any) {
        if (alive && e?.name !== 'AbortError') setNote(String(e?.message ?? e));
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [doc, table, binds, dir, i, n]);

  if (!doc) return null;
  const presets = [FULL, ...BUILTIN_EXPORT_PRESETS, ...own], preset = presets.find((p) => p.id === pid) ?? FULL;
  const canOne = (preset.format === 'pdf' || preset.format === 'tiff') && n > 1, single = one && canOne;
  const close = () => setUi({ dialog: null });
  const bind = (layerId: string, p: Partial<Binding>) => {
    const cur = binds.find((b) => b.layerId === layerId) ?? { layerId };
    setBinds([...binds.filter((b) => b.layerId !== layerId), { ...cur, ...p }].filter((b) => b.col || b.show));
  };
  const used = binds.length > 0 || list.some((f) => f.holes.some((h) => table.cols.some((c) => c.toLowerCase() === h)));
  const pattern = name.trim() || (table.cols[0] ? `{${table.cols[0]}}` : '{nr}');
  const openList = async () => {
    try {
      const r = await window.yelu.openListDialog();
      if (!r) return;
      setText(r.text);
      if (!dir) setDir(r.dir);
    } catch (e: any) {
      toast(String(e?.message ?? e), 'error');
    }
  };
  const use = async () => {
    close();
    const label = `Reeks: ${rowName(pattern, table, i)}`;
    await runTask(label, async (_p, s) => {
      const layers = await rowLayers(doc, binds, rowData(table, i), dir, s);
      doc.commit({ ...doc.history.current, layers }, label);
    });
  };
  const go = async () => {
    const out = await window.yelu.openFolderDialog('Map voor de bestanden');
    if (!out) return;
    localStorage.setItem(KEY, preset.id);
    close();
    const failed: string[] = [], taken = new Set<string>(), st = doc.history.current;
    const done = await runTask('Reeks maken', async (progress, signal) => {
      let path = '', count = 0;
      const write = async (px: ArrayBuffer, k: number, more: boolean) => {
        const r = await prepareExport(window.yelu, px, st.width, st.height, st.space, preset);
        if (!single || !count) path = await freePath(out, safeName(single ? `${doc.title.replace(/\.[^.]+$/, '')}${preset.suffix ?? ''}` : `${rowName(pattern, table, k)}${preset.suffix ?? ''}`), FORMAT_EXT[preset.format], taken);
        const o = encodeOptionsFor(preset, path, r.width, r.height, st.space, null, st);
        await window.yelu.encodeImage({ ...o, ppi: st.ppi ?? 300, ...(single && { bitDepth: o.bitDepth === 8 ? 8 : 16, paged: true, first: !count, more }) }, r.pixels);
        count++;
      };
      // bij één bestand wacht elke bladzijde tot zeker is of er nog een komt
      let held: { px: ArrayBuffer; k: number } | null = null;
      for (let k = 0; k < n; k++) {
        progress(k / n);
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        try {
          const layers = await rowLayers(doc, binds, rowData(table, k), dir, signal);
          const px = await pixelsOf(doc, layers, undefined, undefined, signal);
          if (!single) await write(px, k, false);
          else {
            if (held) await write(held.px, held.k, true);
            held = { px, k };
          }
        } catch (e: any) {
          if (e?.name === 'AbortError') throw e;
          failed.push(`rij ${k + 1}: ${e?.message ?? e}`);
        }
      }
      if (held) await write(held.px, held.k, false);
      return count;
    });
    if (done === undefined) return;
    toast(single ? `Eén bestand met ${done} bladzijden bewaard in ${out}.` : `${done} ${done === 1 ? 'versie' : 'versies'} bewaard in ${out}.`);
    if (failed.length) toast(`Niet gelukt: ${failed.slice(0, 4).join('; ')}${failed.length > 4 ? ` en nog ${failed.length - 4}` : ''}`, 'warning', 15000);
  };
  const pick = (value: string | undefined, on: (v?: string) => void, none: string, label: string) => (
    <select aria-label={label} value={value ?? ''} onChange={(e) => on(e.target.value || undefined)}>
      <option value="">{none}</option>
      {table.cols.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
  const NONE = { text: 'blijft zoals ze is', photo: 'blijft zoals ze is', group: '' };
  return (
    <Modal title="Reeks uit een lijst" en="Data-Driven Graphics (Variables)" onClose={close} wide>
      <div className="form series-dialog">
        <div className="series-cols">
          <div className="series-left">
            <h3 title="Data Sets">1. De lijst</h3>
            <textarea aria-label="Lijst" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Kopieer de cellen in Excel en plak ze hier.\nDe eerste rij zijn de kolomnamen, bijvoorbeeld:\n\nNaam\tFunctie\tFoto\nAn\tChef-kok\tan.jpg'} />
            <div className="range-row">
              <button type="button" title="Import" onClick={() => void openList()}>Csv-bestand openen…</button>
              <span className="dim">{n ? `${n} ${n === 1 ? 'rij' : 'rijen'}, ${table.cols.length} ${table.cols.length === 1 ? 'kolom' : 'kolommen'}` : ''}</span>
            </div>
            <h3 title="Define Variables">2. Wat komt waar</h3>
            <p className="hint">Schrijf in een tekstlaag {'{Naam}'} om daar de kolom Naam in te vullen, of kies hier een kolom voor de hele laag. Een foto of vorm krijgt de foto uit de lijst op dezelfde plek.</p>
            <div className="series-binds">
              {list.map((f) => {
                const b = binds.find((x) => x.layerId === f.id), found = f.holes.filter((h) => table.cols.some((c) => c.toLowerCase() === h));
                return (
                  <div key={f.id} data-bind={f.name}>
                    <span title={f.name}>{f.name}</span>
                    {f.kind === 'group' ? <span className="dim">groep</span> : pick(b?.col, (col) => bind(f.id, { col }), found.length ? `vult ${found.map((h) => `{${h}}`).join(' ')} in` : NONE[f.kind], `Inhoud van ${f.name}`)}
                    {pick(b?.show, (show) => bind(f.id, { show }), 'altijd tonen', `Tonen van ${f.name}`)}
                  </div>
                );
              })}
            </div>
            <div className="range-row">
              <button type="button" title="Folder" onClick={async () => { const d = await window.yelu.openFolderDialog("Map met de foto's"); if (d) setDir(d); }}>Map met foto's…</button>
              <span className="dim ellipsis" title={dir}>{dir || 'alleen nodig als er foto\'s in de lijst staan'}</span>
            </div>
          </div>
          <div className="series-right">
            <h3 title="Preview">3. Voorbeeld</h3>
            <div className="series-preview">{n ? <canvas ref={canvas} /> : <span className="dim">Plak eerst een lijst.</span>}</div>
            {n > 0 && (
              <div className="range-row">
                <button type="button" title="Previous Data Set" disabled={i === 0} onClick={() => setAt(i - 1)}>‹</button>
                <span className="grow ellipsis" style={{ textAlign: 'center' }}>Rij {i + 1} van {n}: {rowName(pattern, table, i)}</span>
                <button type="button" title="Next Data Set" disabled={i >= n - 1} onClick={() => setAt(i + 1)}>›</button>
              </div>
            )}
            {note && <p className="error">{note}</p>}
            <h3 title="Export Data Sets as Files">4. Bewaren</h3>
            <label title="Export Preset">Voorinstelling<select value={preset.id} onChange={(e) => setPid(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {canOne && <label className="check" title="Multi-Page File"><input type="checkbox" checked={one} onChange={(e) => setOne(e.target.checked)} />Alles als bladzijden in één {preset.format === 'pdf' ? 'PDF' : 'TIFF'}</label>}
            {!single && <label title="File Naming">Bestandsnaam<input value={name} placeholder={pattern} onChange={(e) => setName(e.target.value)} /></label>}
          </div>
        </div>
        <footer>
          <button type="button" onClick={close}>Sluiten</button>
          <button type="button" disabled={!n || !used || !!note} title="Apply Data Set" onClick={() => void use()}>Deze rij in het document zetten</button>
          <button type="button" className="primary" disabled={!n || !used || !!ui().task} onClick={() => void go()}>{n > 1 ? `Alle ${n} versies bewaren…` : 'Bewaren…'}</button>
        </footer>
      </div>
    </Modal>
  );
}
