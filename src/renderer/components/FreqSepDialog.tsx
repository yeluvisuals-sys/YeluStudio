// Venster voor frequentiescheiding: straal kiezen met voorvertoning van de lage frequentie.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi } from '../app/store';
import { applyFreqSep, freqPreview, freqSource, type FreqSource } from '../doc/freqsep';
import { Floating, Slider } from './SelectionDialogs';

export function FreqSepDialog() {
  const doc = activeDoc();
  const [src, setSrc] = useState<FreqSource | null>(null);
  const [defRadius] = useState(() => (doc ? Math.max(2, Math.round(Math.min(doc.state.width, doc.state.height) / 600)) : 4));
  const [radius, setRadius] = useState(defRadius);
  const [preview, setPreview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  const srcRef = useRef<FreqSource | null>(null);
  srcRef.current = src;
  // venster verdwijnt (ook bij wisselen van document): voorvertoning opruimen
  useEffect(
    () => () => {
      job.current?.abort();
      if (doc && srcRef.current) doc.previewLayerTiles(srcRef.current.layerId, undefined);
    },
    [],
  );

  const stopPreview = () => {
    job.current?.abort();
    if (doc && src) doc.previewLayerTiles(src.layerId, undefined);
  };
  const close = () => {
    stopPreview();
    setUi({ dialog: null });
  };

  useEffect(() => {
    if (!doc) return;
    runTask('Frequentiescheiding voorbereiden', (_p, signal) => freqSource(doc, signal)).then((s) => {
      if (s) setSrc(s);
      else setUi({ dialog: null });
    });
  }, []);

  useEffect(() => {
    if (!doc || !src) return;
    job.current?.abort();
    if (!preview) {
      doc.previewLayerTiles(src.layerId, undefined);
      return;
    }
    const ctl = new AbortController();
    job.current = ctl;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const tiles = await freqPreview(doc, src, radius, ctl.signal);
        if (!ctl.signal.aborted) {
          doc.previewLayerTiles(src.layerId, tiles);
          setError(null);
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e?.message ?? String(e));
      } finally {
        if (job.current === ctl) setBusy(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [src, radius, preview]);

  if (!doc) return null;
  const apply = async () => {
    if (!src) return;
    stopPreview();
    setUi({ dialog: null });
    await runTask('Frequentiescheiding', (_p, signal) => applyFreqSep(doc, src, radius, signal));
  };
  return (
    <Floating title="Frequentiescheiding" en="Frequency Separation" onClose={close}>
      <div className="form">
        <Slider label="Straal" en="Radius" value={radius} def={defRadius} min={1} max={100} step={0.5} unit="px" onChange={setRadius} />
        <label className="check" title="Voorvertoning (Preview)">
          <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
          Voorvertoning van de lage frequentie
        </label>
        <p className="hint">
          {!src
            ? 'Laag wordt voorbereid…'
            : busy
              ? 'Voorvertoning wordt berekend…'
              : error
                ? `Niet gelukt: ${error}`
                : 'Kies de kleinste straal waarbij de fijne structuur (poriën, krasjes, stof) net verdwijnt. Je krijgt een groep met een laag voor kleur en licht en een laag voor structuur; de originele laag blijft verborgen bewaard.'}
        </p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
