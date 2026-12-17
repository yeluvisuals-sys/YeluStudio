// Venster voor een filter uit het menu Filter: instellingen met voorvertoning op het canvas.
// Op een slim object wordt het een slim filter dat later nog aan te passen is.
import { recordStep } from '../app/automation';
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, useUi } from '../app/store';
import { FILTER_BY_ID, defaults } from '../app/filters';
import { filteredLayer, renderSmart } from '../doc/filterOps';
import { find, updateLayer, type PixelLayer, type SmartObject } from '../../core/document';
import { Floating, Slider } from './SelectionDialogs';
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

  const layer = () => {
    const f = doc && find(doc.history.current.layers, layerId);
    return f && f.layer.kind === 'pixel' ? f.layer : null;
  };
  /** de laag met deze instellingen (zonder geschiedenisstap) */
  const compute = async (v: Values, signal: AbortSignal): Promise<Partial<PixelLayer>> => {
    const l = layer();
    if (!doc || !l) throw new Error('De laag bestaat niet meer.');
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

  if (!doc || !spec) return null;
  const close = () => {
    stopPreview();
    setUi({ dialog: null, filterDialog: null });
  };
  const apply = async () => {
    remembered[req.id] = values;
    if (!editing) rememberFilter(req.id, values);
    if (!editing) recordStep({ type: 'filter', spec: req.id, values: structuredClone(values), nl: spec.nl });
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
  return (
    <Floating title={spec.nl} en={spec.en} onClose={close}>
      <div className="form">
        {spec.params.map((p) =>
          p.kind === 'bool' ? (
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
            <Slider key={p.key} label={p.nl} en={p.en} value={Number(values[p.key])} min={p.min} max={p.max} step={p.step ?? 1} unit={p.unit} onChange={(v) => set(p.key, v)} />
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
