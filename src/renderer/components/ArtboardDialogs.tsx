// Nieuw tekengebied, en laagcomposities of tekengebieden elk als eigen bestand exporteren.
import { useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { SOCIAL_FORMATS } from '../app/social';
import { BUILTIN_EXPORT_PRESETS, encodeOptionsFor, FORMAT_EXT, prepareExport } from '../app/exportPresets';
import { freePath, safeName } from '../app/automation';
import { addArtboard, boardsOf } from '../doc/artboards';
import { compLayers, pixelsOf } from '../doc/compOps';
import { Floating } from './SelectionDialogs';
import { opaqueBounds } from '../doc/clipOps';
import type { DocSession } from '../doc/session';
import type { Layer } from '../../core/document';

export function ArtboardDialog() {
  const doc = activeDoc();
  const [fid, setFid] = useState(SOCIAL_FORMATS[0].id);
  const [v, setV] = useState({ name: 'Tekengebied', w: SOCIAL_FORMATS[0].w, h: SOCIAL_FORMATS[0].h, color: '#ffffff', clear: false });
  if (!doc) return null;
  const close = () => setUi({ dialog: null });
  const valid = [v.w, v.h].every((n) => Number.isInteger(n) && n >= 1 && n <= 16000);
  const pick = (id: string) => {
    setFid(id);
    const f = id === 'doc' ? { w: doc.state.width, h: doc.state.height } : SOCIAL_FORMATS.find((x) => x.id === id);
    if (f) setV({ ...v, w: f.w, h: f.h });
  };
  return (
    <Floating title="Nieuw tekengebied" en="New Artboard" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (!valid) return; close(); void runTask('Nieuw tekengebied', (p, s) => addArtboard(doc, v.name.trim() || 'Tekengebied', v.w, v.h, v.clear ? null : v.color, p, s)); }}>
        <label title="Name">Naam<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label title="Size Preset">
          Formaat
          <select value={fid} onChange={(e) => pick(e.target.value)}>
            <option value="doc">Zoals het canvas – {doc.state.width} × {doc.state.height}</option>
            {SOCIAL_FORMATS.map((f) => <option key={f.id} value={f.id} title={f.en}>{f.nl} – {f.w} × {f.h}</option>)}
            <option value="own">Eigen formaat</option>
          </select>
        </label>
        <label title="Width">Breedte (px)<input type="number" min={1} max={16000} value={v.w} onChange={(e) => { setFid('own'); setV({ ...v, w: Number(e.target.value) }); }} /></label>
        <label title="Height">Hoogte (px)<input type="number" min={1} max={16000} value={v.h} onChange={(e) => { setFid('own'); setV({ ...v, h: Number(e.target.value) }); }} /></label>
        <label title="Artboard Background Color">Achtergrond<input type="color" value={v.color} disabled={v.clear} onChange={(e) => setV({ ...v, color: e.target.value })} /></label>
        <label className="check" title="Transparent"><input type="checkbox" checked={v.clear} onChange={(e) => setV({ ...v, clear: e.target.checked })} />Doorzichtig</label>
        <p className="hint">Het tekengebied komt rechts van wat er al staat; het canvas wordt vanzelf groter.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!valid}>Maken</button>
        </footer>
      </form>
    </Floating>
  );
}

const PRESET_KEY = 'yelu.exportMany';

/** Begrenzing van een laag met haar laagstijl en masker, of null als ze leeg is. */
async function styledBounds(d: DocSession, l: Layer, signal: AbortSignal) {
  const st = d.history.current, R = { x: 0, y: 0, w: st.width, h: st.height };
  return opaqueBounds(new Uint16Array(await pixelsOf(d, [{ ...l, visible: true, clipped: false }], R, undefined, signal)), R);
}
const PNG = { ...BUILTIN_EXPORT_PRESETS.find((p) => p.id === 'b-client')!, id: 'png', name: 'PNG op ware grootte (met transparantie)', format: 'png' as const, sharpen: 0 as const };

export function ExportManyDialog() {
  const doc = activeDoc();
  const what = useUi((s) => s.exportMany);
  const own = useUi((s) => s.prefs.exportPresets);
  const presets = [PNG, ...BUILTIN_EXPORT_PRESETS, ...own];
  const items: { id: string; name: string }[] = !doc ? [] : what === 'comps' ? (doc.state.comps ?? []) : what === 'layers' ? doc.state.layers.filter((l) => l.kind !== 'adjust') : boardsOf(doc.state.layers);
  // met een meerkeuze in het lagenpaneel staan alleen die lagen aan
  const chosen = what === 'layers' && doc ? doc.selectedLayerIds() : [];
  const [off, setOff] = useState<Set<string>>(() => new Set(chosen.length > 1 ? items.filter((i) => !chosen.includes(i.id)).map((i) => i.id) : []));
  const [trim, setTrim] = useState(true);
  const [one, setOne] = useState(true);
  const [pid, setPid] = useState(() => localStorage.getItem(PRESET_KEY) ?? 'png');
  if (!doc) return null;
  const preset = presets.find((p) => p.id === pid) ?? PNG;
  const todo = items.filter((i) => !off.has(i.id));
  const close = () => setUi({ dialog: null });
  // PDF en TIFF kunnen alles als bladzijden in één bestand zetten
  const canOne = (preset.format === 'pdf' || preset.format === 'tiff') && todo.length > 1;
  const single = one && canOne;
  const go = async () => {
    const dir = await window.yelu.openFolderDialog('Map voor de bestanden');
    if (!dir) return;
    localStorage.setItem(PRESET_KEY, preset.id);
    close();
    const base = safeName(doc.title.replace(/\.[^.]+$/, ''));
    const taken = new Set<string>();
    const n = await runTask('Exporteren', async (progress, signal) => {
      const st = doc.history.current;
      let path = '';
      for (const [i, it] of todo.entries()) {
        progress(i / todo.length);
        const board = what === 'boards' ? boardsOf(st.layers).find((b) => b.id === it.id)! : null;
        const lay = what === 'layers' ? st.layers.find((l) => l.id === it.id)! : null;
        const box = lay && trim ? await styledBounds(doc, lay, signal) : board?.artboard;
        const layers = lay ? [{ ...lay, visible: true, clipped: false }] : board ? [{ ...board, visible: true }] : await compLayers(doc, st.comps!.find((c) => c.id === it.id)!, undefined, signal);
        const px = await pixelsOf(doc, layers, box ?? undefined, undefined, signal);
        const { w, h } = box ?? { w: st.width, h: st.height };
        const out = await prepareExport(window.yelu, px, w, h, st.space, preset);
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        if (!single || !i) path = await freePath(dir, single ? `${base}${preset.suffix}` : `${base}_${safeName(it.name)}${preset.suffix}`, FORMAT_EXT[preset.format], taken);
        const o = encodeOptionsFor(preset, path, out.width, out.height, st.space, doc.sourcePath, st);
        // 32-bit TIFF met meer bladzijden bestaat niet: dan 16-bit
        await window.yelu.encodeImage({ ...o, ppi: st.ppi ?? 300, ...(single && { bitDepth: o.bitDepth === 8 ? 8 : 16, paged: true, first: !i, more: i < todo.length - 1 }) }, out.pixels);
      }
      return todo.length;
    });
    if (n) toast(single ? `Eén bestand met ${n} bladzijden geëxporteerd naar ${dir}.` : `${n} ${n === 1 ? 'bestand' : 'bestanden'} geëxporteerd naar ${dir}.`);
  };
  return (
    <Floating title={{ comps: 'Laagcomposities exporteren', layers: 'Lagen exporteren', boards: 'Tekengebieden exporteren' }[what]} en={{ comps: 'Layer Comps to Files', layers: 'Layers to Files', boards: 'Artboards to Files' }[what]} onClose={close}>
      <div className="form export-many">
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              <label className="check"><input type="checkbox" checked={!off.has(i.id)} onChange={(e) => { const s = new Set(off); if (e.target.checked) s.delete(i.id); else s.add(i.id); setOff(s); }} />{i.name}</label>
            </li>
          ))}
        </ul>
        <label title="Export Preset">
          Voorinstelling
          <select value={preset.id} onChange={(e) => setPid(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        {canOne && <label className="check" title="Multi-Page File"><input type="checkbox" checked={one} onChange={(e) => setOne(e.target.checked)} />Alles als bladzijden in één {preset.format === 'pdf' ? 'PDF' : 'TIFF'}</label>}
        {what === 'layers' && <label className="check" title="Trim Layers"><input type="checkbox" checked={trim} onChange={(e) => setTrim(e.target.checked)} />Bijsnijden tot de rand van elke laag</label>}
        <p className="hint">{single ? 'Elk onderdeel wordt een bladzijde.' : 'Elk onderdeel wordt een eigen bestand.'} Bestaande bestanden worden niet overschreven.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" className="primary" disabled={!todo.length || !!ui().task} onClick={go}>Map kiezen en exporteren</button>
        </footer>
      </div>
    </Floating>
  );
}
