// Panorama samenvoegen: opnamen kiezen, automatisch plaatsen (vlak, cilinder of bol) en naadloos
// mengen, met voorvertoning. Het resultaat wordt een nieuw document.
import { useEffect, useRef, useState } from 'react';
import { runTask, setUi, toast } from '../app/store';
import { PANO_DEFAULTS, endSet, finishPanorama, loadPanorama, preparePanorama, renderPanorama, type PanoInfo, type PanoLayout, type PanoParams } from '../app/merge';
import { toImageData } from './RawDialog';
import { Icon } from './icons';

const api = () => window.yelu;
const LAST_KEY = 'yelu.pano.v1';

const LAYOUTS: { id: PanoLayout; nl: string; en: string; hint: string }[] = [
  { id: 'auto', nl: 'Automatisch', en: 'Auto', hint: 'Kiest zelf: perspectief als dat kan, anders cilindrisch of bolvormig.' },
  { id: 'perspective', nl: 'Perspectief', en: 'Perspective', hint: 'Rechte lijnen blijven recht. Goed voor 2 à 3 opnamen, gebouwen en interieurs.' },
  { id: 'cylindrical', nl: 'Cilindrisch', en: 'Cylindrical', hint: 'Voor brede panorama\'s (landschap, showroom): geen uitgerekte randen.' },
  { id: 'spherical', nl: 'Bolvormig', en: 'Spherical', hint: 'Voor panorama\'s die ook in de hoogte veel bestrijken.' },
  { id: 'collage', nl: 'Collage', en: 'Collage', hint: 'Alleen verschuiven, draaien en schalen (vlakke onderwerpen, scans).' },
  { id: 'reposition', nl: 'Alleen verschuiven', en: 'Reposition', hint: 'Alleen verschuiven, zonder vervorming.' },
];

const SIZES = [25, 40, 60, 80, 120];

function readLast() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function PanoramaDialog() {
  const last = readLast();
  const [files, setFiles] = useState<string[]>([]);
  const [layout, setLayout] = useState<PanoLayout>(last.layout ?? 'auto');
  const [params, setParams] = useState<PanoParams>({ ...PANO_DEFAULTS, ...(last.params ?? {}) });
  const [info, setInfo] = useState<PanoInfo | null>(null);
  const [img, setImg] = useState<ImageData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);

  const close = () => {
    endSet();
    setUi({ dialog: null });
  };
  useEffect(() => () => void endSet(), []);

  const addFiles = async () => {
    const r = await api().openImageDialog();
    if (r?.length) setFiles((f) => [...new Set([...f, ...r.filter((p) => !p.toLowerCase().endsWith('.yelu'))])]);
  };
  const addFolder = async () => {
    const dir = await api().openFolderDialog('Map met de opnamen kiezen');
    if (!dir) return;
    const list = await api().listImages(dir);
    if (!list.length) return toast('In deze map staan geen foto\'s die YeluStudio kan openen.', 'info');
    setFiles((f) => [...new Set([...f, ...list])]);
  };

  const report = (r: PanoInfo) => {
    if (r.failed.length) toast(`Niet in het panorama geraakt (te weinig overlap): ${r.failed.map((i) => r.names[i]).join(', ')}.`, 'warning', 9000);
  };

  const load = async () => {
    const r = await runTask(`${files.length} opnamen laden en plaatsen`, (progress, signal) => loadPanorama(files, layout, progress, signal));
    if (!r) return;
    setInfo(r);
    report(r);
  };

  const changeLayout = async (l: PanoLayout) => {
    setLayout(l);
    if (!info) return;
    const r = await runTask('Panorama opnieuw plaatsen', () => preparePanorama(l), false);
    if (r) {
      setInfo(r);
      report(r);
    }
  };

  useEffect(() => {
    if (!info) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const out = await renderPanorama(params, 1400);
        if (my !== seq.current) return;
        setImg(toImageData({ w: out.w, h: out.h, pixels: out.pixels } as any));
        setError(null);
      } catch (e: any) {
        if (my === seq.current) setError(e?.message ?? String(e));
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [info, params]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [img]);

  const apply = async () => {
    if (!info) return;
    localStorage.setItem(LAST_KEY, JSON.stringify({ layout, params }));
    const ok = await runTask('Panorama samenvoegen op volle grootte', async (_p, signal) => {
      await finishPanorama(info, params, signal);
      return true;
    });
    if (ok) close();
  };

  const set = (patch: Partial<PanoParams>) => setParams((p) => ({ ...p, ...patch }));
  const fullMp = info ? (info.fullW * info.fullH) / 1e6 : 0;
  const lay = LAYOUTS.find((l) => l.id === layout)!;

  return (
    <div className="modal-back">
      <div className="modal raw-dialog merge-dialog pano-dialog" role="dialog" aria-modal aria-label="Panorama samenvoegen">
        <header title="Photomerge">
          <h2>Panorama samenvoegen</h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        {!info ? (
          <div className="form merge-pick">
            <p className="hint">Kies de opnamen van het panorama, met 20 à 40% overlap. De volgorde maakt niet uit. Draai bij voorkeur rond het objectief en houd de belichting gelijk. RAW-bestanden worden neutraal ontwikkeld.</p>
            <div className="row">
              <button type="button" onClick={addFiles} title="Add Files">Foto's toevoegen…</button>
              <button type="button" onClick={addFolder} title="Add Folder">Map toevoegen…</button>
              {files.length > 0 && (
                <button type="button" onClick={() => setFiles([])} title="Clear">Lijst leegmaken</button>
              )}
            </div>
            <ul className="batch-files merge-files">
              {files.map((f) => (
                <li key={f}>
                  <span>{f.split(/[\\/]/).pop()}</span>
                  <button className="icon-btn" title="Verwijderen (Remove)" onClick={() => setFiles((x) => x.filter((y) => y !== f))}>
                    <Icon.close size={12} />
                  </button>
                </li>
              ))}
              {!files.length && <li className="dim">Nog geen opnamen gekozen.</li>}
            </ul>
            <label className="row" title="Projectie (Layout)">
              <span>Projectie</span>
              <select value={layout} onChange={(e) => setLayout(e.target.value as PanoLayout)}>
                {LAYOUTS.map((l) => (
                  <option key={l.id} value={l.id} title={l.en}>{l.nl}</option>
                ))}
              </select>
            </label>
            <footer className="raw-footer">
              <span className="spacer" />
              <button type="button" onClick={close}>Annuleren</button>
              <button className="primary" disabled={files.length < 2} onClick={load} title="Load and Place">
                Laden en plaatsen
              </button>
            </footer>
          </div>
        ) : (
          <>
            <div className="raw-body">
              <div className="raw-preview">
                {img ? <canvas ref={canvas} /> : <p className="hint">Voorvertoning wordt gemaakt…</p>}
                <div className="raw-badges">{busy && <span className="badge">Bezig…</span>}</div>
              </div>
              <aside className="raw-side">
                <div className="raw-controls merge-controls">
                  <label className="adj-row" title="Projectie (Layout)">
                    <span>Projectie</span>
                    <select value={layout} onChange={(e) => changeLayout(e.target.value as PanoLayout)}>
                      {LAYOUTS.map((l) => (
                        <option key={l.id} value={l.id} title={l.en}>{l.nl}</option>
                      ))}
                    </select>
                  </label>
                  <p className="hint">
                    {lay.hint}
                    {layout === 'auto' && ` Gekozen: ${LAYOUTS.find((l) => l.id === info.layout)?.nl.toLowerCase() ?? info.layout}.`}
                  </p>
                  <label className="check" title="Seamless Tones and Colors">
                    <input type="checkbox" checked={params.tones} onChange={(e) => set({ tones: e.target.checked })} /> Helderheid en kleur gelijktrekken
                  </label>
                  <label className="check" title="Blend Images Together">
                    <input type="checkbox" checked={params.blend} onChange={(e) => set({ blend: e.target.checked })} /> Naadloos mengen
                  </label>
                  <label className="check" title="Auto Crop">
                    <input type="checkbox" checked={params.crop} onChange={(e) => set({ crop: e.target.checked })} /> Bijsnijden tot rechthoek (geen lege hoeken)
                  </label>
                  <label className="adj-row" title="Grootste uitvoer (Maximum Size)">
                    <span>Hoogstens</span>
                    <select value={params.maxMp} onChange={(e) => set({ maxMp: Number(e.target.value) })}>
                      {SIZES.map((s) => (
                        <option key={s} value={s}>{s} megapixel</option>
                      ))}
                    </select>
                  </label>
                  <p className="hint dim">
                    Volledig panorama: {Math.round(info.fullW)} × {Math.round(info.fullH)} px ({fullMp.toFixed(0)} MP)
                    {fullMp > params.maxMp ? `, wordt verkleind tot ${params.maxMp} MP.` : '.'} Meer megapixels vraagt meer geheugen.
                  </p>
                  <h3 title="Images">Opnamen</h3>
                  <ul className="merge-frames">
                    {info.names.map((n, i) => (
                      <li key={i}>
                        <span className="merge-name">{n}</span>
                        {info.failed.includes(i) && <span className="badge warn" title="Not placed">niet geplaatst</span>}
                      </li>
                    ))}
                  </ul>
                </div>
                {error && <p className="hint error">Voorvertoning niet gelukt: {error}</p>}
              </aside>
            </div>
            <footer className="raw-footer">
              <button type="button" onClick={() => { endSet(); setInfo(null); setImg(null); }} title="Other Files">
                Andere opnamen
              </button>
              <span className="spacer" />
              <button type="button" onClick={close}>Annuleren</button>
              <button className="primary" disabled={!img} onClick={apply} title="Merge">
                Samenvoegen
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
