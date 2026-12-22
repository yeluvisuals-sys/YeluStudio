// Bibliotheek > Klantgalerij: gekozen foto's als offline webgalerij voor de klant.
import { useState } from 'react';
import { setUi, toast, ui, useUi } from '../app/store';
import { BUILTIN_EXPORT_PRESETS } from '../app/exportPresets';
import { makeGallery } from '../app/gallery';
import { Modal } from './Dialogs';

const LAST = 'yelu.gallery.v1';

export function GalleryDialog() {
  const prefs = useUi((s) => s.prefs);
  const presets = [...BUILTIN_EXPORT_PRESETS, ...(prefs.exportPresets ?? [])].filter((p) => p.format === 'jpeg');
  const last = (() => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}'); } catch { return {}; } })();
  const [files] = useState<string[]>(() => { const f = ui().batchFiles ?? []; setUi({ batchFiles: undefined }); return f; });
  const [title, setTitle] = useState('Galerij');
  const [message, setMessage] = useState<string>(last.message ?? 'Klik op het hartje bij de foto\'s die u wilt, schrijf eventueel een opmerking en klik op "Keuze bewaren". Stuur het bestand dat dan in uw Downloads komt terug.');
  const [presetId, setPresetId] = useState<string>(presets.some((p) => p.id === last.presetId) ? last.presetId : 'b-web');
  const [outDir, setOutDir] = useState<string>(last.outDir ?? '');
  const close = () => setUi({ dialog: null });
  const go = async () => {
    const preset = presets.find((p) => p.id === presetId);
    if (!preset || !outDir || !files.length) return;
    localStorage.setItem(LAST, JSON.stringify({ message, presetId, outDir }));
    close();
    try {
      const r = await makeGallery({ files, title: title.trim() || 'Galerij', message, preset, outDir });
      const fail = r.res.failed.length ? ` ${r.res.failed.length} foto('s) lukten niet: ${r.res.failed.map((f) => f.file.split(/[\\/]/).pop()).join(', ')}.` : '';
      if (r.res.cancelled) toast('Klantgalerij geannuleerd; de half gemaakte map blijft staan.', 'warning');
      else toast(`Klantgalerij met ${r.photos.length} foto's gemaakt in ${r.root}. Open index.html om te kijken; deel de hele map zelf (bv. als zip of via je eigen cloudmap).${fail}`, 'info');
      setUi({ view: 'library' });
      void window.yelu.showInFolder(r.root + (r.root.includes('\\') ? '\\' : '/') + 'index.html');
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Modal title="Klantgalerij maken" en="Client Gallery" onClose={close}>
      <div className="form gallery-form">
        <p className="hint">{files.length} foto's. Je krijgt een map met webfoto's en een pagina (index.html) die je klant zonder internet opent. Er wordt niets verstuurd of geüpload.</p>
        <label title="Title">Titel <input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label title="Message to the client">Bericht voor de klant <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <label title="Export preset (size, sharpening, watermark)">Foto's als
          <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}{p.watermark ? ' (met watermerk)' : ''}</option>)}</select>
        </label>
        <label title="Output folder">Map
          <span className="row"><input readOnly value={outDir} placeholder="kies een map" /><button type="button" onClick={async () => { const d = await window.yelu.openFolderDialog('Map voor de klantgalerij'); if (d) setOutDir(d); }}>Kiezen…</button></span>
        </label>
        <p className="hint">Tip: maak bij Exporteren een eigen voorinstelling met watermerk als de klant nog niet betaald heeft.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!outDir || !files.length} onClick={() => void go()}>Galerij maken</button>
        </footer>
      </div>
    </Modal>
  );
}
