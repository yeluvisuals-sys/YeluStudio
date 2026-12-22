// Bestand > Tethered fotograferen: een map bewaken waarin de camerasoftware elke opname zet.
import { useEffect, useState } from 'react';
import { setUi, toast } from '../app/store';
import type { RawPreset } from '../../shared/api';
import { Modal } from './Dialogs';

const LAST = 'yelu.tether.v1';

export function TetherDialog() {
  const last = (() => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}'); } catch { return {}; } })();
  const [dir, setDir] = useState<string>(last.dir ?? '');
  const [rawMode, setRawMode] = useState<'default' | 'sidecar' | 'preset'>(last.rawMode ?? 'default');
  const [presetId, setPresetId] = useState<string>(last.presetId ?? '');
  const [closePrev, setClosePrev] = useState<boolean>(last.closePrev ?? true);
  const [presets, setPresets] = useState<RawPreset[]>([]);
  useEffect(() => { window.yelu.presetList().then(setPresets).catch(() => undefined); }, []);
  const close = () => setUi({ dialog: null });
  const start = async () => {
    localStorage.setItem(LAST, JSON.stringify({ dir, rawMode, presetId, closePrev }));
    close();
    try {
      const { tetherStart } = await import('../app/tether');
      await tetherStart({ dir, count: 0, last: null, raw: rawMode === 'preset' ? { mode: 'preset', presetId } : { mode: rawMode }, closePrev });
      setUi({ view: 'edit' });
    } catch (e) {
      toast(`Tethering kon niet starten: ${String((e as Error)?.message ?? e)}`, 'error');
    }
  };
  return (
    <Modal title="Tethered fotograferen" en="Tethered Capture" onClose={close}>
      <div className="form tether-form">
        <p className="hint">
          Elke nieuwe opname in de gekozen map opent hier meteen, groot op het scherm. Voor je Sony via USB: zet in het netwerkmenu van
          de camera PC-afstandsbediening aan met verbindingsmethode USB, start Sony Imaging Edge Desktop &gt; Remote
          (gratis van Sony) en stel daar dezelfde map in als opslagmap. Je kunt dan ook vanaf de computer afdrukken. Werkt ook met andere
          merken of een kaartlezer die in een map schrijft.
        </p>
        <label title="Watched folder">Map
          <span className="row"><input readOnly value={dir} placeholder="kies de opslagmap van de camerasoftware" /><button type="button" onClick={async () => { const d = await window.yelu.openFolderDialog('Map die bewaakt wordt'); if (d) setDir(d); }}>Kiezen…</button></span>
        </label>
        <label title="RAW settings on import">RAW-instellingen
          <select value={rawMode} onChange={(e) => setRawMode(e.target.value as typeof rawMode)}>
            <option value="default">Standaard</option>
            <option value="sidecar">Uit .xmp naast het bestand (anders standaard)</option>
            <option value="preset" disabled={!presets.length}>Voorinstelling…</option>
          </select>
        </label>
        {rawMode === 'preset' && (
          <label title="RAW preset">Voorinstelling
            <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              <option value="">Kies…</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label className="check" title="Close previous capture if unchanged">
          <input type="checkbox" checked={closePrev} onChange={(e) => setClosePrev(e.target.checked)} /> Vorige opname sluiten als je er niets aan veranderde
        </label>
        <p className="hint">Alleen nieuwe bestanden tellen; wat al in de map stond blijft dicht. De map komt ook in de bibliotheek. Stoppen kan rechtsboven of via hetzelfde menu-item.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!dir || (rawMode === 'preset' && !presetId)} onClick={() => void start()}>Starten</button>
        </footer>
      </div>
    </Modal>
  );
}
