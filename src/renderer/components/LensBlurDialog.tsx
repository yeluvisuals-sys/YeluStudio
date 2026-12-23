// Filter > Lensvervaging met diepte (AI): scherpstellen door in het voorbeeld te klikken.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { applyLensBlur, depthAt, lensPreview, lensSource, type LensSource } from '../doc/lensBlur';
import { Floating, Slider } from './SelectionDialogs';

export function LensBlurDialog() {
  const d = activeDoc();
  const [src, setSrc] = useState<LensSource | null>(null);
  const [focus, setFocus] = useState(90);
  const [range, setRange] = useState(15);
  const [defRadius] = useState(() => (d ? Math.max(4, Math.round(Math.max(d.state.width, d.state.height) / 120)) : 20));
  const [radius, setRadius] = useState(defRadius);
  const canvas = useRef<HTMLCanvasElement>(null);
  const busy = useRef(0);
  const close = () => setUi({ dialog: null });

  useEffect(() => {
    if (!d) return;
    let live = true;
    runTask('Dieptekaart maken', (p, signal) => lensSource(d, p, signal))
      .then((s) => {
        if (!live) return;
        if (!s) return close();
        setSrc(s);
      })
      .catch((e) => {
        toast(String((e as Error)?.message ?? e), 'error');
        close();
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!d || !src) return;
    const id = ++busy.current;
    const t = setTimeout(async () => {
      try {
        const img = await lensPreview(d, src, { focus: focus / 100, range: range / 100, radius });
        if (id !== busy.current || !canvas.current) return;
        canvas.current.width = img.width;
        canvas.current.height = img.height;
        canvas.current.getContext('2d')!.putImageData(img, 0, 0);
      } catch (e) {
        toast(String((e as Error)?.message ?? e), 'error');
      }
    }, 120);
    return () => clearTimeout(t);
  }, [src, focus, range, radius]);

  if (!d) return null;
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!src || !canvas.current) return;
    const r = canvas.current.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * src.small.w, y = ((e.clientY - r.top) / r.height) * src.small.h;
    setFocus(Math.round(depthAt(src, x, y) * 100));
  };
  const apply = async () => {
    if (!src) return;
    setUi({ dialog: null });
    try {
      await runTask('Lensvervaging', (p) => applyLensBlur(d, src, { focus: focus / 100, range: range / 100, radius }, p), false);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Floating title="Lensvervaging met diepte" en="Lens Blur (Depth)" onClose={close}>
      <div className="form">
        <canvas ref={canvas} className="lens-preview" onClick={pick} title="Klik om scherp te stellen (Click to focus)" style={{ maxWidth: 560, maxHeight: 380, width: '100%', objectFit: 'contain', cursor: 'crosshair', background: '#222' }} />
        <Slider label="Scherpstelafstand" en="Focal Distance" value={focus} def={90} min={0} max={100} unit="" onChange={setFocus} />
        <Slider label="Scherptediepte" en="Depth of Field" value={range} def={15} min={0} max={100} unit="%" onChange={setRange} />
        <Slider label="Vervaging" en="Blur Radius" value={radius} def={defRadius} min={0} max={200} unit="px" onChange={setRadius} />
        <p className="hint">{src ? 'Klik in het voorbeeld op wat scherp moet blijven. De dieptekaart staat als kanaal "Diepte" in het kanalenpaneel; pas die aan met een penseel als iets verkeerd vervaagt, en open dit venster opnieuw.' : 'Dieptekaart wordt gemaakt…'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
