// Batch verwerken: veel foto's (ook ARW) openen, een actie afspelen en met een of meer
// exportvoorinstellingen wegschrijven. Originelen en bestaande bestanden worden nooit overschreven.
import { useEffect, useState } from 'react';
import { setUi, toast, ui, useUi } from '../app/store';
import { runBatch } from '../app/actions';
import { BUILTIN_EXPORT_PRESETS } from '../app/exportPresets';
import type { BatchOptions, BatchResult } from '../app/automation';
import type { RawPreset } from '../../shared/api';
import { Modal } from './Dialogs';

const api = () => window.yelu;
const LAST_KEY = 'yelu.batch.v1';

export function BatchDialog() {
  const prefs = useUi((s) => s.prefs);
  const actions = prefs.actions ?? [];
  const presets = [...BUILTIN_EXPORT_PRESETS, ...(prefs.exportPresets ?? [])];
  const last = (() => {
    try {
      return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}');
    } catch {
      return {};
    }
  })();
  const [files, setFiles] = useState<string[]>(() => { const f = ui().batchFiles ?? []; if (f.length) setUi({ batchFiles: undefined }); return f; });
  const [rawMode, setRawMode] = useState<BatchOptions['raw']['mode']>(last.rawMode ?? 'sidecar');
  const [rawPreset, setRawPreset] = useState<string>(last.rawPreset ?? '');
  const [rawPresets, setRawPresets] = useState<RawPreset[]>([]);
  const [actionId, setActionId] = useState<string>(actions.some((a) => a.id === last.actionId) ? last.actionId : '');
  const [chosen, setChosen] = useState<string[]>((last.presets as string[] | undefined)?.filter((id) => presets.some((p) => p.id === id)) ?? ['b-web']);
  const [outDir, setOutDir] = useState<string>(last.outDir ?? '');
  const [subfolders, setSubfolders] = useState<boolean>(last.subfolders ?? true);
  const [saveProject, setSaveProject] = useState<boolean>(last.saveProject ?? false);
  const [result, setResult] = useState<BatchResult | null>(null);
  const close = () => setUi({ dialog: null });

  useEffect(() => {
    api().presetList().then(setRawPresets).catch(() => undefined);
  }, []);

  const addFiles = async () => {
    const r = await api().openImageDialog();
    if (r?.length) setFiles((f) => [...new Set([...f, ...r.filter((p) => !p.toLowerCase().endsWith('.yelu'))])]);
  };
  const addFolder = async () => {
    const dir = await api().openFolderDialog('Map met foto\'s kiezen');
    if (!dir) return;
    const list = await api().listImages(dir);
    if (!list.length) return toast('In deze map staan geen foto\'s die YeluStudio kan openen.', 'info');
    setFiles((f) => [...new Set([...f, ...list])]);
  };
  const pickOut = async () => {
    const dir = await api().openFolderDialog('Map voor de resultaten kiezen');
    if (dir) setOutDir(dir);
  };
  const hasRaw = files.some((f) => /\.(arw|dng|nef|cr2|cr3|raf|orf|rw2|srf|sr2|pef|srw)$/i.test(f));
  const valid = files.length > 0 && !!outDir && (chosen.length > 0 || saveProject) && (rawMode !== 'preset' || !!rawPreset);

  const go = async () => {
    localStorage.setItem(LAST_KEY, JSON.stringify({ rawMode, rawPreset, actionId, presets: chosen, outDir, subfolders, saveProject }));
    const r = await runBatch({
      files,
      raw: { mode: rawMode, presetId: rawPreset || undefined },
      actionId: actionId || null,
      presets: chosen.map((id) => presets.find((p) => p.id === id)!).filter(Boolean),
      outDir,
      subfolders: subfolders && chosen.length > 0,
      saveProject,
    });
    setResult(r);
  };

  if (result)
    return (
      <Modal title="Batch klaar" en="Batch Finished" onClose={close}>
        <div className="form batch-result">
          <p>
            {result.done} van {files.length} {files.length === 1 ? 'foto' : "foto's"} verwerkt, {result.written.length} {result.written.length === 1 ? 'bestand' : 'bestanden'} geschreven
            {result.cancelled ? ' (gestopt met de annuleerknop)' : ''}.
          </p>
          {result.failed.length > 0 && (
            <>
              <p className="error">Niet gelukt:</p>
              <ul className="batch-errors">
                {result.failed.map((f) => <li key={f.file}><b>{f.file.split(/[\\/]/).pop()}</b>: {f.error}</li>)}
              </ul>
            </>
          )}
          <p className="hint">Map: {outDir}</p>
          <footer>
            <button className="primary" onClick={close}>Sluiten</button>
          </footer>
        </div>
      </Modal>
    );

  return (
    <Modal title="Batch verwerken" en="Batch" onClose={close} wide>
      <div className="form batch-dialog">
        <section>
          <h3>1. Foto's</h3>
          <div className="range-row">
            <button type="button" onClick={addFiles} title="Bestanden toevoegen (Add Files)">Bestanden…</button>
            <button type="button" onClick={addFolder} title="Alle foto's uit een map toevoegen (Add Folder)">Map…</button>
            {files.length > 0 && <button type="button" onClick={() => setFiles([])}>Lijst leegmaken</button>}
            <span className="dim batch-count">{files.length} {files.length === 1 ? 'foto' : "foto's"}</span>
          </div>
          {files.length > 0 && (
            <ul className="batch-files">
              {files.map((f) => (
                <li key={f}>
                  <span title={f}>{f.split(/[\\/]/).pop()}</span>
                  <button className="icon-btn" aria-label="Weghalen" title="Uit de lijst halen" onClick={() => setFiles((x) => x.filter((y) => y !== f))}>×</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="export-cols batch-cols">
          <section>
            <h3>2. Bewerken</h3>
            <label title="RAW Settings">
              RAW-bestanden ontwikkelen met
              <select value={rawMode} onChange={(e) => setRawMode(e.target.value as BatchOptions['raw']['mode'])} disabled={!hasRaw && files.length > 0}>
                <option value="sidecar">Lightroom-.xmp naast de foto, anders standaard</option>
                <option value="default">Standaardinstellingen</option>
                <option value="preset">Een voorinstelling…</option>
              </select>
            </label>
            {rawMode === 'preset' && (
              <label title="RAW Preset">
                RAW-voorinstelling
                <select value={rawPreset} onChange={(e) => setRawPreset(e.target.value)}>
                  <option value="">Kies…</option>
                  {rawPresets.map((p) => <option key={p.id} value={p.id}>{p.group ? `${p.group} / ` : ''}{p.name}</option>)}
                </select>
              </label>
            )}
            <label title="Action">
              Actie afspelen
              <select value={actionId} onChange={(e) => setActionId(e.target.value)}>
                <option value="">Geen</option>
                {actions.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.steps.length})</option>)}
              </select>
            </label>
            {actions.length === 0 && <p className="hint">Acties neem je op in het paneel Acties.</p>}
          </section>

          <section>
            <h3>3. Exporteren</h3>
            <div className="batch-presets">
              {presets.map((p) => (
                <label key={p.id} className="check">
                  <input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, p.id] : c.filter((x) => x !== p.id)))} /> {p.name}
                </label>
              ))}
            </div>
          </section>

          <section>
            <h3>4. Waar naartoe</h3>
            <label title="Destination Folder">
              Map
              <span className="range-row">
                <span className="wm-path" title={outDir}>{outDir || 'Nog geen map gekozen'}</span>
                <button type="button" onClick={pickOut}>Kiezen…</button>
              </span>
            </label>
            <label className="check" title="Subfolder per Preset">
              <input type="checkbox" checked={subfolders} onChange={(e) => setSubfolders(e.target.checked)} /> Submap per voorinstelling
            </label>
            <label className="check" title="Also Save Project">
              <input type="checkbox" checked={saveProject} onChange={(e) => setSaveProject(e.target.checked)} /> Ook als YeluStudio-project bewaren
            </label>
            <p className="hint">Bestaande bestanden worden nooit overschreven: er komt dan (2), (3), … achter de naam. Originelen blijven onaangeroerd.</p>
          </section>
        </div>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" className="primary" disabled={!valid} onClick={go} title="Start Batch">Start ({files.length})</button>
        </footer>
      </div>
    </Modal>
  );
}
