// Afbeelding > Socialmediaformaat: platform kiezen, in het voorbeeld klikken om de uitsnede te plaatsen.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { cropFor, makeSocial, SOCIAL_FORMATS, socialSource, type SocialSource } from '../app/social';
import { Floating } from './SelectionDialogs';

export function SocialDialog() {
  const d = activeDoc();
  const [src, setSrc] = useState<SocialSource | null>(null);
  const [fid, setFid] = useState('ig-45');
  const [c, setC] = useState({ x: 0.5, y: 0.5 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const close = () => setUi({ dialog: null });
  const f = SOCIAL_FORMATS.find((x) => x.id === fid)!;

  useEffect(() => {
    if (!d) return;
    let live = true;
    runTask('Voorbeeld maken', (p, signal) => socialSource(d, p, signal))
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
    const cv = canvas.current;
    if (!src || !cv) return;
    const img = src.small;
    cv.width = img.width;
    cv.height = img.height;
    const g = cv.getContext('2d')!;
    g.putImageData(img, 0, 0);
    // buiten de uitsnede verdonkeren, veilige zone stippelen
    const k = img.width / src.W;
    const r = cropFor(src.W, src.H, f, c.x, c.y);
    const x = r.x * k, y = r.y * k, w = r.w * k, h = r.h * k;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(0, 0, cv.width, y);
    g.fillRect(0, y + h, cv.width, cv.height - y - h);
    g.fillRect(0, y, x, h);
    g.fillRect(x + w, y, cv.width - x - w, h);
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.strokeRect(x, y, w, h);
    if (f.safe) {
      const s = w / f.w;
      g.setLineDash([4, 3]);
      g.strokeStyle = '#4cc2ff';
      g.strokeRect(x + f.safe.left * s, y + f.safe.top * s, w - (f.safe.left + f.safe.right) * s, h - (f.safe.top + f.safe.bottom) * s);
      g.setLineDash([]);
    }
  }, [src, fid, c]);

  if (!d) return null;
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = canvas.current!.getBoundingClientRect();
    setC({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };
  const apply = async () => {
    if (!src) return;
    close();
    try {
      await runTask('Socialmediaformaat', () => makeSocial(d, src, f, c.x, c.y), false);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Floating title="Socialmediaformaat" en="Social Media Format" onClose={close}>
      <div className="form">
        <label title="Platform (Platform)">
          Formaat
          <select value={fid} onChange={(e) => setFid(e.target.value)}>
            {SOCIAL_FORMATS.map((x) => (
              <option key={x.id} value={x.id} title={x.en}>
                {x.nl} – {x.w} × {x.h}
              </option>
            ))}
          </select>
        </label>
        <canvas ref={canvas} className="social-preview" onClick={pick} title="Klik om de uitsnede te plaatsen (Click to position the crop)" style={{ maxWidth: 560, maxHeight: 380, width: '100%', objectFit: 'contain', cursor: 'crosshair', background: '#222' }} />
        <p className="hint">{src ? `Klik in het voorbeeld op wat in het midden moet staan. ${f.safe ? 'De blauwe stippellijn is de veilige zone: daarbuiten kan het platform knoppen, tekst of een profielfoto over je beeld leggen.' : ''} Je krijgt een nieuw document; het origineel blijft ongewijzigd.` : 'Voorbeeld wordt gemaakt…'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={apply}>Maken</button>
        </footer>
      </div>
    </Floating>
  );
}
