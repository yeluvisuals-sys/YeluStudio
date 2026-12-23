// Venster voor een filter uit het menu Filter: instellingen met voorvertoning op het canvas.
// Op een slim object wordt het een slim filter dat later nog aan te passen is.
import { recordStep } from '../app/automation';
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, useUi } from '../app/store';
import { FILTER_BY_ID, defaults, mapName } from '../app/filters';
import { mapFromFile, portable, prepareValues } from '../app/displace';
import { filteredLayer, renderSmart } from '../doc/filterOps';
import { find, updateLayer, type PixelLayer, type SmartObject } from '../../core/document';
import { Floating, Slider } from './SelectionDialogs';
import { readMarks } from '../app/filtersMore';
import { GalleryEditor, KernelEditor, MarksEditor } from './FilterParts';
import { rememberFilter } from '../app/actions';

type Values = Record<string, number | boolean | string>;
const remembered: Record<string, Values> = {};

export function FilterDialog() {
  const doc = activeDoc();
  const req = useUi((s) => s.filterDialog)!;
  const spec = FILTER_BY_ID[req.id];
  const layerId = req.layerId ?? doc?.activeLayer?.id ?? '';
  const [values, setValues] = useState<Values>(() => req.values ?? remembered[req.id] ?? defaults(spec));
  const [preview, setPreview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  const last = useRef<{ key: string; patch: Partial<PixelLayer> } | null>(null);
  const editing = !!req.filterId;
  /** de kaart uit het beeld eronder: één keer berekenen per venster */
  const below = useRef<Promise<Values> | null>(null);

  const layer = () => {
    const f = doc && find(doc.history.current.layers, layerId);
    return f && f.layer.kind === 'pixel' ? f.layer : null;
  };
  /** de laag met deze instellingen (zonder geschiedenisstap) */
  const compute = async (v: Values, signal: AbortSignal): Promise<Partial<PixelLayer>> => {
    const l = layer();
    if (!doc || !l) throw new Error('De laag bestaat niet meer.');
    if (req.id === 'displace' && v.source === 'below') {
      below.current ??= prepareValues(doc, req.id, v, layerId);
      try {
        v = { ...v, map: (await below.current).map };
      } catch (e) {
        below.current = null;
        throw e;
      }
      if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    }
    const params = spec.build(v);
    if (editing && l.smart) {
      const smart: SmartObject = { ...l.smart, filters: l.smart.filters.map((f) => (f.id === req.filterId ? { ...f, params, values: v } : f)) };
      return { smart, tiles: await renderSmart(doc, smart, undefined, signal) };
    }
    return filteredLayer(doc, l, params, spec.nl, undefined, signal, { spec: spec.id, values: v });
  };

  const applying = useRef(false);
  const stopPreview = () => {
    job.current?.abort();
    // bij Toepassen blijven de voorvertoonde tegels staan tot ze vastgelegd zijn
    if (!applying.current) doc?.previewLayerTiles(layerId, undefined);
  };
  useEffect(() => () => stopPreview(), []);

  useEffect(() => {
    if (!doc) return;
    job.current?.abort();
    if (!preview) {
      doc.previewLayerTiles(layerId, undefined);
      return;
    }
    const ctl = new AbortController();
    job.current = ctl;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const patch = await compute(values, ctl.signal);
        if (!ctl.signal.aborted) {
          last.current = { key: JSON.stringify(values), patch };
          doc.previewLayerTiles(layerId, patch.tiles);
          setError(null);
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e?.message ?? String(e));
      } finally {
        if (job.current === ctl) setBusy(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [values, preview]);

  // merktekens op de foto en de waarden in dit venster lopen gelijk
  const marks = spec?.params.find((p) => p.kind === 'marks');
  const [sel, setSel] = useState(0);
  const point = !!spec?.point;
  useEffect(() => {
    if (!doc || (!marks && !point)) return;
    setUi({
      filterMarks: {
        docId: doc.id,
        sel,
        kind: marks?.kind === 'marks' ? marks.mark : 'point',
        items: marks ? readMarks(values.marks) : [{ x: Number(values.cx ?? 50) / 100, y: Number(values.cy) / 100 }],
        change: (items, i) => {
          setSel(i);
          const m = items[0];
          setValues((o) => (marks ? { ...o, marks: JSON.stringify(items) } : { ...o, ...('cx' in o ? { cx: Math.round(Number(m.x) * 1000) / 10 } : {}), cy: Math.round(Number(m.y) * 1000) / 10 }));
        },
      },
    });
  }, [values, sel]);
  useEffect(() => () => setUi({ filterMarks: null }), []);

  if (!doc || !spec) return null;
  const close = () => {
    stopPreview();
    setUi({ dialog: null, filterDialog: null });
  };
  const apply = async () => {
    const keep = portable(req.id, values);
    remembered[req.id] = keep;
    if (!editing) rememberFilter(req.id, keep);
    if (!editing) recordStep({ type: 'filter', spec: req.id, values: structuredClone(keep), nl: spec.nl });
    const ready = last.current?.key === JSON.stringify(values) ? last.current.patch : null;
    job.current?.abort();
    applying.current = true;
    setUi({ dialog: null, filterDialog: null });
    const label = editing ? `${spec.nl} aanpassen` : spec.nl;
    try {
      await runTask(label, async (_p, signal) => {
        const patch = ready ?? (await compute(values, signal));
        doc.commit(updateLayer(doc.history.current, layerId, patch), label);
      });
    } finally {
      doc.previewLayerTiles(layerId, undefined);
    }
  };
  const set = (k: string, v: number | boolean | string) => setValues((o) => ({ ...o, [k]: v }));
  const smart = !!layer()?.smart;
  const pickMap = async () => {
    try {
      const [path] = (await window.yelu.openImageDialog()) ?? [];
      if (path) set('map', await mapFromFile(path));
    } catch (e: any) {
      toast('Deze afbeelding kan niet als kaart dienen: ' + (e?.message ?? e), 'error');
    }
  };
  return (
    <Floating title={spec.nl} en={spec.en} onClose={close}>
      <div className="form">
        {spec.params.map((p) =>
          p.kind === 'marks' ? (
            <MarksEditor key={p.key} kind={p.mark} value={String(values[p.key])} sel={sel} onSelect={setSel} onChange={(v, i) => { set(p.key, v); if (i !== undefined) setSel(i); }} />
          ) : p.kind === 'gallery' ? (
            <GalleryEditor key={p.key} value={String(values[p.key])} onChange={(v) => set(p.key, v)} />
          ) : p.kind === 'kernel' ? (
            <KernelEditor key={p.key} value={String(values[p.key])} onChange={(v) => set(p.key, v)} />
          ) : p.kind === 'color' ? (
            <label key={p.key} className="slider" title={`${p.nl} (${p.en})`}>
              <span className="slider-label">{p.nl}</span>
              <input type="color" value={String(values[p.key])} onChange={(e) => set(p.key, e.target.value)} />
            </label>
          ) : p.kind === 'map' ? (
            values.source === 'file' && (
              <div key={p.key} className="btn-row">
                <button type="button" className="map-pick" title="Kies een afbeelding: middengrijs verschuift niet, donker en licht verschuiven elk een kant op (Choose Displacement Map)" onClick={pickMap}>
                  Afbeelding kiezen…
                </button>
                <span className="hint">{values.map ? mapName(String(values.map)) : 'nog geen gekozen'}</span>
              </div>
            )
          ) : p.key === 'fit' && values.source !== 'file' ? null : p.kind === 'bool' ? (
            <label key={p.key} className="check" title={`${p.nl} (${p.en})`}>
              <input type="checkbox" checked={!!values[p.key]} onChange={(e) => set(p.key, e.target.checked)} />
              {p.nl}
            </label>
          ) : p.kind === 'select' ? (
            <label key={p.key} className="slider" title={`${p.nl} (${p.en})`}>
              <span className="slider-label">{p.nl}</span>
              <select value={String(values[p.key])} onChange={(e) => set(p.key, e.target.value)}>
                {p.options.map((o) => (
                  <option key={o.value} value={o.value} title={o.en}>
                    {o.nl}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <Slider key={p.key} label={p.nl} en={p.en} value={Number(values[p.key])} def={Number(p.def)} min={p.min} max={p.max} step={p.step ?? 1} unit={p.unit} onChange={(v) => set(p.key, v)} />
          ),
        )}
        <label className="check" title="Voorvertoning (Preview)">
          <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
          Voorvertoning
        </label>
        <p className="hint">
          {busy
            ? 'Voorvertoning wordt berekend…'
            : error
              ? `Niet gelukt: ${error}`
              : smart
                ? 'Slim object: dit wordt een slim filter. Je kunt het later aanpassen, uitzetten of weghalen in het paneel Eigenschappen.'
                : doc.state.selection
                  ? 'Alleen binnen de selectie. Tip: maak eerst een slim object (Laag > Slim object) om het filter later nog te kunnen aanpassen.'
                  : 'Dit verandert de pixels van de laag (Ctrl+Z zet het terug). Tip: maak eerst een slim object om het filter later nog te kunnen aanpassen.'}
        </p>
        <footer>
          <button type="button" onClick={() => setValues(defaults(spec))} title="Standaardwaarden (Reset)">
            Standaard
          </button>
          <span className="spacer" />
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>
            Toepassen
          </button>
        </footer>
      </div>
    </Floating>
  );
}
