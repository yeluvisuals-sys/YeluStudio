// Vensters Afbeelding toepassen (Apply Image) en Berekeningen (Calculations).
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui } from '../app/store';
import { addDoc } from '../app/actions';
import type { DocSession } from '../doc/session';
import { BLEND_GROUPS } from '../../core/blend';
import { find, updateLayer } from '../../core/document';
import { applyImage, calculate, channelsOf, onMask, sourceLayers, storeCalculation, type ApplyOptions, type CalcResult, type ImageSource, type MathOptions } from '../doc/applyImage';
import { halfTable } from '../doc/transformOps';
import { Floating, Slider } from './SelectionDialogs';

/** open documenten met dezelfde afmetingen */
const matching = (d: DocSession) => ui().docs.filter((x) => x.state.width === d.state.width && x.state.height === d.state.height);

function SourcePicker({ doc, title, en, value, single, onChange }: { doc: DocSession; title: string; en: string; value: ImageSource; single: boolean; onChange: (s: ImageSource) => void }) {
  const docs = matching(doc);
  const src = docs.find((x) => x.id === value.docId) ?? doc;
  const chans = channelsOf(src, value.layerId, single);
  const fix = (s: ImageSource): ImageSource => {
    const d = docs.find((x) => x.id === s.docId) ?? doc;
    const list = channelsOf(d, s.layerId, single);
    return list.some((c) => c.id === s.channel) ? s : { ...s, channel: list[0].id };
  };
  return (
    <fieldset className="calc-source" aria-label={title}>
      <legend title={en}>{title}</legend>
      {docs.length > 1 && (
        <label className="slider">
          <span className="slider-label">Document</span>
          <select value={src.id} onChange={(e) => onChange(fix({ ...value, docId: e.target.value, layerId: null }))}>{docs.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>
        </label>
      )}
      <label className="slider" title="Layer">
        <span className="slider-label">Laag</span>
        <select value={value.layerId ?? ''} onChange={(e) => onChange(fix({ ...value, layerId: e.target.value || null }))}>
          <option value="">Samengevoegd beeld</option>
          {sourceLayers(src).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <label className="slider" title="Channel">
        <span className="slider-label">Kanaal</span>
        <select value={value.channel} onChange={(e) => onChange({ ...value, channel: e.target.value as ImageSource['channel'] })}>{chans.map((c) => <option key={c.id} value={c.id} title={c.en}>{c.nl}</option>)}</select>
      </label>
      <label className="check" title="Invert"><input type="checkbox" checked={value.invert} onChange={(e) => onChange({ ...value, invert: e.target.checked })} />Omkeren</label>
    </fieldset>
  );
}

function MathFields({ doc, value, onChange }: { doc: DocSession; value: MathOptions; onChange: (p: Partial<MathOptions>) => void }) {
  return (
    <>
      <label className="slider" title="Overvloeimodus (Blending)">
        <span className="slider-label">Overvloeien</span>
        <select aria-label="Overvloeien" value={value.blend} onChange={(e) => onChange({ blend: e.target.value as MathOptions['blend'] })}>
          {BLEND_GROUPS.map((g, i) => <optgroup key={i} label="──────────">{g.map((b) => <option key={b.id} value={b.id} title={b.en}>{b.nl}</option>)}</optgroup>)}
          <optgroup label="Met schaal en verschuiving">
            <option value="add" title="Add">Optellen</option>
            <option value="sub" title="Subtract">Aftrekken met schaal</option>
          </optgroup>
        </select>
      </label>
      <Slider label="Dekking" en="Opacity" value={Math.round(value.opacity * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => onChange({ opacity: v / 100 })} />
      {(value.blend === 'add' || value.blend === 'sub') && (
        <>
          <Slider label="Schaal" en="Scale" value={value.scale} def={MATH.scale} min={1} max={2} step={0.1} unit="×" onChange={(v) => onChange({ scale: v })} />
          <Slider label="Verschuiving" en="Offset" value={value.offset} def={MATH.offset} min={-255} max={255} unit="" onChange={(v) => onChange({ offset: v })} />
        </>
      )}
      <label className="check" title="Mask"><input type="checkbox" checked={!!value.mask} onChange={(e) => onChange({ mask: e.target.checked ? { docId: doc.id, layerId: null, channel: 'gray', invert: false } : null })} />Masker gebruiken</label>
      {value.mask && <SourcePicker doc={doc} title="Masker" en="Mask" single value={value.mask} onChange={(mask) => onChange({ mask })} />}
    </>
  );
}

const MATH: MathOptions = { blend: 'multiply', opacity: 1, scale: 1, offset: 0, mask: null };

/** Rekent uit telkens de instellingen veranderen, met een korte pauze; een lopende berekening stopt. */
function useLive<T>(key: string, on: boolean, make: (s: AbortSignal) => Promise<T>, done: (v: T) => void) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setState({ busy: true, error: null });
      try {
        const v = await make(ctl.signal);
        if (ctl.signal.aborted) return;
        done(v);
        setState({ busy: false, error: null });
      } catch (e: any) {
        if (e?.name !== 'AbortError' && !ctl.signal.aborted) setState({ busy: false, error: e?.message ?? String(e) });
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [key, on]);
  return state;
}

export function ApplyImageDialog() {
  const [doc] = useState(activeDoc);
  const [layerId] = useState(doc?.state.activeLayerId ?? '');
  const [mask] = useState(() => !!doc && onMask(doc));
  const [o, setO] = useState<ApplyOptions>({ ...MATH, source: { docId: doc?.id ?? '', layerId: null, channel: mask ? 'gray' : 'rgb', invert: false }, keepAlpha: true });
  const [preview, setPreview] = useState(true);
  const live = useLive(JSON.stringify(o), preview && !!doc, (s) => applyImage(matching(doc!), doc!, layerId, o, s), (p) => doc!.previewLayerTiles(layerId, p.mask ? p.mask.tiles : p.tiles, !!p.mask));
  useEffect(() => {
    if (!preview) doc?.previewLayerTiles(layerId, undefined);
  }, [preview]);
  useEffect(() => () => doc?.previewLayerTiles(layerId, undefined), []);
  if (!doc) return null;
  const l = find(doc.state.layers, layerId)?.layer;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    close();
    await runTask('Afbeelding toepassen', async (_p, signal) => {
      const patch = await applyImage(matching(doc), doc, layerId, o, signal);
      doc.commit(updateLayer(doc.history.current, layerId, patch), 'Afbeelding toepassen');
    });
  };
  return (
    <Floating title="Afbeelding toepassen" en="Apply Image" onClose={close}>
      <div className="form calc-dialog">
        <p className="hint">Doel: {mask ? 'het laagmasker van' : ''} {l?.name}{doc.state.selection ? ', binnen de selectie' : ''}.</p>
        <SourcePicker doc={doc} title="Bron" en="Source" single={false} value={o.source} onChange={(source) => setO({ ...o, source })} />
        <MathFields doc={doc} value={o} onChange={(p) => setO({ ...o, ...p })} />
        {!mask && <label className="check" title="Preserve Transparency"><input type="checkbox" checked={o.keepAlpha} onChange={(e) => setO({ ...o, keepAlpha: e.target.checked })} />Transparantie behouden</label>}
        <label className="check" title="Preview"><input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />Voorbeeld{live.busy ? ' (bezig…)' : ''}</label>
        {live.error && <p className="error">{live.error}</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

const RESULTS: [CalcResult, string, string][] = [['channel', 'Nieuw kanaal', 'New Channel'], ['selection', 'Selectie', 'Selection'], ['mask', 'Laagmasker van de actieve laag', 'Layer Mask'], ['document', 'Nieuw document', 'New Document']];

export function CalculationsDialog() {
  const [doc] = useState(activeDoc);
  const first: ImageSource = { docId: doc?.id ?? '', layerId: null, channel: 'r', invert: false };
  const [a, setA] = useState(first);
  const [b, setB] = useState<ImageSource>({ ...first, channel: 'b' });
  const [o, setO] = useState<MathOptions>(MATH);
  const [as, setAs] = useState<CalcResult>('channel');
  const canvas = useRef<HTMLCanvasElement>(null);
  const show = (px: Uint16Array) => {
    const cv = canvas.current;
    if (!cv || !doc) return;
    const { width: W, height: H } = doc.history.current, k = Math.min(1, 320 / Math.max(W, H));
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)), T = halfTable();
    const img = new ImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (Math.min(H - 1, Math.floor((y + 0.5) / k)) * W + Math.min(W - 1, Math.floor((x + 0.5) / k))) * 4, q = (y * w + x) * 4;
        img.data[q] = img.data[q + 1] = img.data[q + 2] = Math.max(0, Math.min(255, T[px[i]] * 255));
        img.data[q + 3] = 255;
      }
    cv.width = w;
    cv.height = h;
    cv.getContext('2d')!.putImageData(img, 0, 0);
  };
  const live = useLive(JSON.stringify([a, b, o]), !!doc, (s) => calculate(matching(doc!), doc!, a, b, o, s), show);
  if (!doc) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    if (as === 'mask' && !doc.activeLayer) return toast('Kies eerst een laag.', 'warning');
    close();
    await runTask('Berekeningen', async (_p, signal) => {
      const c = await storeCalculation(doc, await calculate(matching(doc), doc, a, b, o, signal), as);
      if (c) addDoc(c);
    });
  };
  return (
    <Floating title="Berekeningen" en="Calculations" onClose={close}>
      <div className="form calc-dialog">
        <canvas ref={canvas} className="calc-preview" aria-label="Voorbeeld van de berekening" />
        <SourcePicker doc={doc} title="Bron 1" en="Source 1" single value={a} onChange={setA} />
        <SourcePicker doc={doc} title="Bron 2" en="Source 2" single value={b} onChange={setB} />
        <MathFields doc={doc} value={o} onChange={(p) => setO({ ...o, ...p })} />
        <label className="slider" title="Result">
          <span className="slider-label">Resultaat</span>
          <select aria-label="Resultaat" value={as} onChange={(e) => setAs(e.target.value as CalcResult)}>{RESULTS.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}</select>
        </label>
        {live.error && <p className="error">{live.error}</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
