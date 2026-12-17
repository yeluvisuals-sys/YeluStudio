// Lens en perspectief voor een gewone pixellaag (JPG, TIFF, ...): vervorming, vignettering,
// rechte verticalen (automatisch of met hulplijnen) en handmatig perspectief.
// Bij een RAW-laag zit hetzelfde in het RAW-venster en blijft het later aan te passen.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { GEOMETRY_DEFAULTS, type GeometrySettings, type GeometrySummary } from '../../shared/api';
import { gatherColor, scatterColor, wholeDoc } from '../doc/region';
import { updateLayer } from '../../core/document';
import { GeometryControls, GuideOverlay } from './GeometryPanel';
import { toImageData } from './RawDialog';
import { Icon } from './icons';
import { recordStep } from '../app/automation';

const PREVIEW_LONG = 1600;
const api = () => window.yelu;

export function GeometryDialog() {
  const doc = activeDoc();
  const [ready, setReady] = useState(false);
  const [g, setG] = useState<GeometrySettings>(GEOMETRY_DEFAULTS);
  const [img, setImg] = useState<ImageData | null>(null);
  const [summary, setSummary] = useState<GeometrySummary | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [grid, setGrid] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);
  const layerId = useRef<string | null>(null);

  const close = () => {
    api().geomUnload().catch(() => undefined);
    setUi({ dialog: null });
  };

  // 1. pixels van de laag naar de beeldmotor
  useEffect(() => {
    const d = doc;
    const l = d?.activeLayer;
    if (!d || !l || l.kind !== 'pixel') return close();
    layerId.current = l.id;
    runTask('Foto voorbereiden', async (_p, signal) => {
      const R = wholeDoc(d.state);
      const data = await gatherColor(d, l.tiles, R, signal);
      await api().geomLoad(R.w, R.h, d.sourcePath, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
      return true;
    }, false).then((ok) => (ok ? setReady(true) : close()));
  }, []);

  // 2. voorvertoning na elke wijziging
  useEffect(() => {
    if (!ready) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await api().geomRender(g, PREVIEW_LONG);
        if (my !== seq.current) return;
        setImg(toImageData(r));
        setSummary(r.geometry);
        setError(null);
      } catch (e: any) {
        if (my === seq.current) setError(e?.message ?? String(e));
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 90);
    return () => clearTimeout(t);
  }, [ready, g]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [img]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      } else if (e.key.toLowerCase() === 'g' && !e.ctrlKey) {
        e.preventDefault();
        setGrid((v) => !v);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const set = (patch: Partial<GeometrySettings>) => setG((s) => ({ ...s, ...patch }));

  const apply = async () => {
    const d = doc;
    const id = layerId.current;
    if (!d || !id) return;
    const geo = g;
    setUi({ dialog: null });
    recordStep({ type: 'geometry', nl: 'Lens en perspectief', geometry: structuredClone(geo) });
    await runTask('Lens en perspectief toepassen', async (_p, signal) => {
      const r = await api().geomRender(geo, null);
      if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      const R = wholeDoc(d.state);
      if (r.w !== R.w || r.h !== R.h) throw new Error('de foto is intussen van grootte veranderd');
      const tiles = scatterColor(d, new Uint16Array(r.pixels), R);
      const clean: Record<string, any> = {};
      for (const [k, v] of Object.entries(tiles)) if (v !== undefined) clean[k] = v;
      d.commit(updateLayer(d.history.current, id, { tiles: clean }), 'Lens en perspectief');
    });
    api().geomUnload().catch(() => undefined);
    if (geo.upright !== 'off' && summary && !summary.report.applied) toast(summary.report.message, 'warning');
  };

  return (
    <div className="modal-back">
      <div className="modal raw-dialog" role="dialog" aria-modal aria-label="Lens en perspectief">
        <header title="Lens and Perspective Correction">
          <h2>
            Lens en perspectief <span className="dim">— {doc?.activeLayer?.name}</span>
          </h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        <div className="raw-body">
          <div className="raw-preview">
            {img ? (
              <div className="preview-stack">
                <canvas ref={canvas} />
                <GuideOverlay w={img.width} h={img.height} g={g} summary={summary} grid={grid} onGuides={(guides) => set({ guides })} />
              </div>
            ) : (
              <p className="hint">Voorvertoning wordt gemaakt…</p>
            )}
            <div className="raw-badges">{busy && <span className="badge">Bezig…</span>}</div>
          </div>
          <aside className="raw-side">
            <div className="raw-controls">
              <GeometryControls g={g} set={set} lensProfile={null} summary={summary} />
            </div>
            <p className="hint">Dit verandert de pixels van deze laag (Ctrl+Z zet het terug). Bij een RAW-foto doe je dit beter in het RAW-venster: daar blijft het altijd aan te passen.</p>
            {error && <p className="hint error">Voorvertoning niet gelukt: {error}</p>}
          </aside>
        </div>
        <footer className="raw-footer">
          <button type="button" className={grid ? 'active' : ''} onClick={() => setGrid((v) => !v)} title="Raster om rechte lijnen te controleren (Grid) — G">
            Raster
          </button>
          <span className="spacer" />
          <button type="button" onClick={() => setG(GEOMETRY_DEFAULTS)} title="Reset">
            Standaard
          </button>
          <button type="button" onClick={close}>
            Annuleren
          </button>
          <button className="primary" disabled={!img} onClick={apply}>
            Toepassen
          </button>
        </footer>
      </div>
    </div>
  );
}
