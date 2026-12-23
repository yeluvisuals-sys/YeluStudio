// Histogrampaneel: verdeling van de helderheden van de hele samengestelde foto, in de
// werkruimte van het document, met het aandeel uitgebeten en dichtgelopen pixels.
import { useEffect, useState } from 'react';
import { useActiveDoc, useUi, setUi } from '../app/store';
import { run, spaceName } from '../app/actions';
import { compile } from '../gpu/compositor';
import { histogram, HistogramView, type Histogram } from '../components/RawDialog';

export function HistogramPanel() {
  const doc = useActiveDoc();
  const clipWarn = useUi((s) => s.clipWarn);
  const [h, setH] = useState<Histogram | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setH(null);
    if (!doc) return;
    let alive = true;
    let timer = 0;
    let tries = 0;
    let lastLayers: unknown = null;
    let seq = 0;
    const job = async () => {
      if (!alive) return;
      const my = ++seq;
      const st = doc.state;
      setBusy(true);
      try {
        const img = await doc.compositor.thumbnail(st, compile(st, { fx: doc.fx }), 360, 'histogram', st.space);
        if (!alive || my !== seq) return; // er is intussen een nieuwere berekening gestart
        if (!img) {
          if (++tries < 20) timer = window.setTimeout(job, 300);
          return;
        }
        tries = 0;
        setH(histogram(img));
      } catch (e) {
        console.warn('histogram mislukt', e);
      } finally {
        if (alive && my === seq) setBusy(false);
      }
    };
    const schedule = () => {
      if (doc.state.layers === lastLayers) return;
      lastLayers = doc.state.layers;
      clearTimeout(timer);
      // pas rekenen als het even rustig is, zodat schuiven en schilderen niets merken
      timer = window.setTimeout(job, 600);
    };
    schedule();
    const off = doc.subscribe(schedule);
    return () => {
      alive = false;
      clearTimeout(timer);
      off();
    };
  }, [doc]);

  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const pct = (v: number) => (v * 100 < 0.1 && v > 0 ? '< 0,1' : (v * 100).toFixed(1).replace('.', ','));
  return (
    <div className="histogram-panel">
      <HistogramView h={h} height={110} />
      <div className="histo-stats">
        <span title="Shadows clipped">Dichtgelopen: {h ? pct(h.lowClip) : '–'} %</span>
        <span title="Highlights clipped">Uitgebeten: {h ? pct(h.highClip) : '–'} %</span>
        {busy && <span className="dim">bijwerken…</span>}
      </div>
      <div className="btn-row">
        <button className={clipWarn ? 'on' : ''} title="Clippingwaarschuwing (Clipping Warning) — Alt+J" onClick={() => run('view.clipping')}>
          Clipping tonen
        </button>
        <button className={doc.beforeView ? 'on' : ''} title="Before/After (\)" onClick={() => { run('view.before'); setUi({}); }}>
          Voor / na
        </button>
      </div>
      <p className="hint">Gemeten op de hele foto in de werkruimte ({spaceName(doc.state.space)}). J toont de clipping op de foto zelf.</p>
    </div>
  );
}
