// Effecten schalen (Scale Effects): alle maten van de laagstijl samen groter of kleiner.
import { useEffect, useState } from 'react';
import { activeDoc, setUi } from '../app/store';
import { mapLayer, type DocState } from '../../core/document';
import { scaleStyle } from '../../core/fxCompute';
import { Floating, Slider } from './SelectionDialogs';

export function ScaleStyleDialog() {
  const [doc] = useState(activeDoc);
  const [k, setK] = useState(100);
  const next = (): DocState => {
    let st = doc!.history.current;
    for (const id of doc!.selectedLayerIds()) st = { ...st, layers: mapLayer(st.layers, id, (l) => (l.style ? { ...l, style: scaleStyle(l.style, k / 100) } : l)) };
    return st;
  };
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => { doc.previewLayers = k === 100 ? null : next().layers; doc.emit(); }, 8);
    return () => clearTimeout(t);
  }, [k]);
  useEffect(() => () => { if (doc) { doc.previewLayers = null; doc.emit(); } }, []);
  if (!doc) return null;
  const close = () => setUi({ dialog: null });
  return (
    <Floating title="Effecten schalen" en="Scale Effects" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); doc.previewLayers = null; if (k !== 100) doc.commit(next(), 'Effecten schalen'); close(); }}>
        <Slider label="Schaal" en="Scale" value={k} def={100} min={1} max={1000} unit="%" onChange={setK} />
        <p className="hint">Maakt schaduwen, randen en gloed samen groter of kleiner. De laag zelf verandert niet.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary">Toepassen</button>
        </footer>
      </form>
    </Floating>
  );
}
