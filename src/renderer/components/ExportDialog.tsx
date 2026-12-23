// Exporteren met voorinstellingen: bestandstype, grootte, verscherpen, watermerk en kleurprofiel.
import { useMemo, useState } from 'react';
import { activeDoc, setUi, toast, ui, useUi } from '../app/store';
import { resetOn } from '../panels/NumSlider';
import { exportWithPreset, spaceName } from '../app/actions';
import { BUILTIN_EXPORT_PRESETS, DEFAULT_WATERMARK, exportMode, FORMAT_DEPTHS, FORMAT_EXT, FORMAT_MODES, FORMAT_NAMES, exportFileName, newPresetId, planSize } from '../app/exportPresets';
import { MODE_NAMES } from '../app/inks';
import type { ColorMode } from '../../core/inks';
import { InkSelect } from './PrintDialogs';
import { FontPicker } from './FontPicker';
import { Modal } from './Dialogs';
import type { ExportPreset, ExportSize, SpaceId, Watermark, WatermarkPos } from '../../shared/api';

const api = () => window.yelu;
const SPACES: SpaceId[] = ['srgb', 'adobergb', 'displayp3', 'prophoto'];
const FORMATS = Object.keys(FORMAT_EXT) as ExportPreset['format'][];
const SIZE_MODES: { id: ExportSize['mode']; nl: string; en: string }[] = [
  { id: 'original', nl: 'Volle grootte', en: 'Original size' },
  { id: 'long', nl: 'Lange zijde', en: 'Long edge' },
  { id: 'short', nl: 'Korte zijde', en: 'Short edge' },
  { id: 'width', nl: 'Breedte', en: 'Width' },
  { id: 'height', nl: 'Hoogte', en: 'Height' },
  { id: 'box', nl: 'Passend binnen', en: 'Fit within' },
  { id: 'fill', nl: 'Precies (bijsnijden)', en: 'Exact size (crop to fill)' },
];
const POSITIONS: { id: WatermarkPos; nl: string }[] = [
  { id: 'tl', nl: 'Linksboven' }, { id: 'tc', nl: 'Boven midden' }, { id: 'tr', nl: 'Rechtsboven' },
  { id: 'cl', nl: 'Links midden' }, { id: 'c', nl: 'Midden' }, { id: 'cr', nl: 'Rechts midden' },
  { id: 'bl', nl: 'Linksonder' }, { id: 'bc', nl: 'Onder midden' }, { id: 'br', nl: 'Rechtsonder' },
];
const LAST_KEY = 'yelu.lastExportPreset';

export function allExportPresets(): ExportPreset[] {
  return [...BUILTIN_EXPORT_PRESETS, ...(ui().prefs.exportPresets ?? [])];
}

async function savePresets(list: ExportPreset[]) {
  const p = await api().setPrefs({ exportPresets: list });
  setUi({ prefs: p });
}

export function ExportDialog() {
  const doc = activeDoc();
  const prefs = useUi((s) => s.prefs);
  const presets = useMemo(() => [...BUILTIN_EXPORT_PRESETS, ...(prefs.exportPresets ?? [])], [prefs]);
  const startId = localStorage.getItem(LAST_KEY);
  const start = presets.find((p) => p.id === startId) ?? presets[0];
  const [selId, setSelId] = useState(start.id);
  const [p, setP] = useState<ExportPreset>(structuredClone(start));
  const [naming, setNaming] = useState<string | null>(null);
  const close = () => setUi({ dialog: null });
  if (!doc) return null;
  const st = doc.state;
  const plan = planSize(st.width, st.height, p.size);
  const mode = exportMode(p, st.mode);
  const depths = FORMAT_DEPTHS[p.format].filter((x) => x < 32 || mode === 'rgb');
  const depth = depths.includes(p.bitDepth) ? p.bitDepth : depths[depths.length - 1];
  const set = (patch: Partial<ExportPreset>) => setP((x) => ({ ...x, ...patch }));
  const setSize = (patch: Partial<ExportSize>) => setP((x) => ({ ...x, size: { ...x.size, ...patch } }));
  const setWm = (patch: Partial<Watermark>) => setP((x) => ({ ...x, watermark: { ...(x.watermark ?? DEFAULT_WATERMARK), ...patch } }));
  const sel = presets.find((x) => x.id === selId);
  const changed = !sel || JSON.stringify(sel) !== JSON.stringify(p);
  const choose = (id: string) => {
    const q = presets.find((x) => x.id === id);
    if (!q) return;
    setSelId(id);
    setP(structuredClone(q));
  };
  const valid = plan.outW >= 1 && plan.outH >= 1 && plan.outW <= 60000 && plan.outH <= 60000 && (p.watermark?.kind !== 'image' || !!p.watermark.imagePath);

  const go = async () => {
    const name = exportFileName(doc.title, p);
    const ext = FORMAT_EXT[p.format];
    let path = await api().saveDialog({ title: 'Exporteren', defaultPath: name, filters: [{ name: FORMAT_NAMES[p.format], extensions: p.format === 'jpeg' ? ['jpg', 'jpeg'] : p.format === 'tiff' ? ['tif', 'tiff'] : [ext] }] });
    if (!path) return;
    if (!/\.[a-z0-9]+$/i.test(path)) path += '.' + ext;
    localStorage.setItem(LAST_KEY, selId);
    close();
    await exportWithPreset(doc, { ...p, bitDepth: depth }, path);
  };
  const saveAs = async (name: string) => {
    const own = prefs.exportPresets ?? [];
    const q: ExportPreset = { ...structuredClone(p), bitDepth: depth, id: newPresetId(), name, builtin: false };
    await savePresets([...own, q]);
    setSelId(q.id);
    setP(q);
    setNaming(null);
    localStorage.setItem(LAST_KEY, q.id);
    toast(`Voorinstelling "${name}" bewaard`);
  };
  const overwrite = async () => {
    const own = prefs.exportPresets ?? [];
    await savePresets(own.map((x) => (x.id === selId ? { ...p, bitDepth: depth, id: selId } : x)));
    toast(`Voorinstelling "${p.name}" bijgewerkt`);
  };
  const remove = async () => {
    const own = prefs.exportPresets ?? [];
    await savePresets(own.filter((x) => x.id !== selId));
    const first = BUILTIN_EXPORT_PRESETS[0];
    setSelId(first.id);
    setP(structuredClone(first));
  };
  const pickLogo = async () => {
    const r = await api().openImageDialog();
    if (r?.[0]) setWm({ kind: 'image', imagePath: r[0] });
  };
  const wm = p.watermark;

  return (
    <Modal title="Exporteren" en="Export" onClose={close} wide>
        <div className="form export-dialog">
          <div className="export-top">
            <label title="Export Preset">
              Voorinstelling
              <select value={selId} onChange={(e) => choose(e.target.value)} className="export-preset">
                <optgroup label="Ingebouwd">
                  {BUILTIN_EXPORT_PRESETS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </optgroup>
                {(prefs.exportPresets ?? []).length > 0 && (
                  <optgroup label="Eigen">
                    {(prefs.exportPresets ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </optgroup>
                )}
              </select>
            </label>
            <div className="export-preset-btns">
              {naming === null ? (
                <>
                  <button type="button" onClick={() => setNaming(sel && !sel.builtin ? sel.name + ' (kopie)' : '')} title="Huidige instellingen als nieuwe voorinstelling bewaren (Save as Preset)">Bewaren als…</button>
                  {sel && !sel.builtin && <button type="button" disabled={!changed} onClick={overwrite} title="Deze voorinstelling bijwerken (Update Preset)">Bijwerken</button>}
                  {sel && !sel.builtin && <button type="button" onClick={remove} title="Deze voorinstelling verwijderen (Delete Preset)">Verwijderen</button>}
                </>
              ) : (
                <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) void saveAs(naming.trim()); }}>
                  <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="Naam van de voorinstelling" aria-label="Naam van de voorinstelling" />
                  <button type="submit" className="primary" disabled={!naming.trim()}>Bewaren</button>
                  <button type="button" onClick={() => setNaming(null)}>Annuleren</button>
                </form>
              )}
            </div>
          </div>

          <div className="export-cols">
            <section>
              <h3>Bestand</h3>
              <label title="Format">
                Bestandstype
                <select value={p.format} onChange={(e) => set({ format: e.target.value as ExportPreset['format'] })}>
                  {FORMATS.map((f) => <option key={f} value={f}>{FORMAT_NAMES[f]}</option>)}
                </select>
              </label>
              <label title="Bit Depth">
                Bitdiepte
                <select value={depth} disabled={depths.length === 1} onChange={(e) => set({ bitDepth: Number(e.target.value) as 8 | 16 | 32 })}>
                  {depths.map((x) => <option key={x} value={x}>{x === 32 ? '32-bit kommagetal' : p.format === 'avif' && x === 16 ? '10-bit' : `${x}-bit`}</option>)}
                </select>
              </label>
              {(p.format === 'jpeg' || p.format === 'webp' || p.format === 'avif' || p.format === 'pdf') && (
                <label title="Quality. Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => set({ quality: BUILTIN_EXPORT_PRESETS.find((b) => b.id === p.id)?.quality ?? 90 }))}>
                  Kwaliteit
                  <span className="range-row">
                    <input type="range" min={1} max={100} value={p.quality} onChange={(e) => set({ quality: Number(e.target.value) })} />
                    <b>{p.quality}</b>
                  </span>
                </label>
              )}
              {(p.format === 'jpeg' || p.format === 'webp' || p.format === 'avif') && (
                <label title="Leeg = geen grens. Anders zakt de kwaliteit tot het bestand past (Limit File Size).">
                  Hoogstens (kB)
                  <input type="number" min={5} max={100000} value={p.maxKb ?? ''} placeholder="geen grens" onChange={(e) => set({ maxKb: Number(e.target.value) || undefined })} />
                </label>
              )}
              <label title="Color Mode">
                Kleurmodus
                <select value={mode} disabled={FORMAT_MODES[p.format].length === 1} onChange={(e) => set({ colorMode: e.target.value as ColorMode })}>
                  {FORMAT_MODES[p.format].map((m) => <option key={m} value={m} title={MODE_NAMES[m].en}>{MODE_NAMES[m].nl}{m === 'cmyk' ? ' (voor de drukker)' : ''}</option>)}
                </select>
              </label>
              {mode === 'cmyk' && (
                <>
                  <label title="CMYK Profile">Profiel van de drukker<InkSelect cmykOnly value={p.cmykProfile ?? st.inkProfile ?? null} onPick={(v) => set({ cmykProfile: v ?? '' })} /></label>
                  <label className="check" title="Perceptual Rendering Intent"><input type="checkbox" checked={!!p.perceptual} onChange={(e) => set({ perceptual: e.target.checked })} /> Felle kleuren zacht samendrukken (perceptueel)</label>
                </>
              )}
              {p.format === 'pdf' && (
                <>
                  <label className="check" title="Crop Marks"><input type="checkbox" checked={!!p.cropMarks} onChange={(e) => set({ cropMarks: e.target.checked })} /> Snijtekens</label>
                  <label title="Bleed (already part of the image)">Afloop in het beeld (mm)<input type="number" min={0} max={50} step={0.5} value={p.bleedMm ?? 0} onChange={(e) => set({ bleedMm: Math.max(0, Number(e.target.value)) })} /></label>
                </>
              )}
              {mode === 'rgb' && p.format !== 'avif' && p.format !== 'gif' && <label title="Target Profile">
                Kleurprofiel van het bestand
                <select value={p.targetSpace} onChange={(e) => set({ targetSpace: e.target.value as SpaceId })}>
                  {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}{s === st.space ? ' (werkruimte)' : ''}</option>)}
                </select>
              </label>}
              <label className="check" title="Embed Color Profile">
                <input type="checkbox" checked={p.embedIcc} onChange={(e) => set({ embedIcc: e.target.checked })} /> Kleurprofiel insluiten
              </label>
              <label className="check" title="Keep EXIF Metadata (camera, lens, exposure, date)">
                <input type="checkbox" checked={p.keepExif !== false} onChange={(e) => set({ keepExif: e.target.checked })} /> Cameragegevens (EXIF) meenemen
              </label>
              <label className="check" title="Keep GPS Location">
                <input type="checkbox" checked={!!p.keepGps} disabled={p.keepExif === false} onChange={(e) => set({ keepGps: e.target.checked })} /> GPS-locatie meenemen
              </label>
              <button type="button" title="Maker, copyright en omschrijving (File Info)" onClick={() => setUi({ dialog: 'fileInfo' })}>Maker en copyright…</button>
              <label title="File Name Suffix">
                Achter de bestandsnaam
                <input value={p.suffix} onChange={(e) => set({ suffix: e.target.value.replace(/[\\/:*?"<>|]/g, '') })} placeholder="bijvoorbeeld _web" />
              </label>
              <p className="hint">Bestand: {exportFileName(doc.title, p)}</p>
            </section>

            <section>
              <h3>Grootte en verscherpen</h3>
              <label title="Resize">
                Grootte
                <select value={p.size.mode} onChange={(e) => {
                  const mode = e.target.value as ExportSize['mode'];
                  setSize(mode === 'box' || mode === 'fill' ? { mode, w: p.size.w ?? 1080, h: p.size.h ?? 1080 } : mode === 'original' ? { mode } : { mode, px: p.size.px ?? 2048 });
                }}>
                  {SIZE_MODES.map((m) => <option key={m.id} value={m.id} title={m.en}>{m.nl}</option>)}
                </select>
              </label>
              {['long', 'short', 'width', 'height'].includes(p.size.mode) && (
                <label title="Pixels">
                  Pixels
                  <input type="number" min={1} max={60000} value={p.size.px ?? 2048} onChange={(e) => setSize({ px: Number(e.target.value) })} />
                </label>
              )}
              {(p.size.mode === 'box' || p.size.mode === 'fill') && (
                <div className="row2">
                  <label title="Width">Breedte (px)<input type="number" min={1} max={60000} value={p.size.w ?? 1080} onChange={(e) => setSize({ w: Number(e.target.value) })} /></label>
                  <label title="Height">Hoogte (px)<input type="number" min={1} max={60000} value={p.size.h ?? 1080} onChange={(e) => setSize({ h: Number(e.target.value) })} /></label>
                </div>
              )}
              {p.size.mode !== 'original' && (
                <label className="check" title="Allow Upscaling">
                  <input type="checkbox" checked={!!p.size.upscale} onChange={(e) => setSize({ upscale: e.target.checked })} /> Ook vergroten als de foto kleiner is
                </label>
              )}
              <p className="hint export-size">Uitvoer: {plan.outW} × {plan.outH} px{plan.crop.w !== st.width || plan.crop.h !== st.height ? `, bijgesneden vanuit het midden (${plan.crop.w} × ${plan.crop.h} van ${st.width} × ${st.height})` : ''}</p>
              <label title="Output Sharpening">
                Verscherpen voor
                <span className="row2">
                  <select value={p.medium} onChange={(e) => set({ medium: e.target.value as 'screen' | 'print' })} aria-label="Medium">
                    <option value="screen">Scherm</option>
                    <option value="print">Druk</option>
                  </select>
                  <select value={p.sharpen} onChange={(e) => set({ sharpen: Number(e.target.value) as 0 | 1 | 2 | 3 })} aria-label="Hoeveelheid">
                    <option value={0}>Uit</option>
                    <option value={1}>Laag</option>
                    <option value={2}>Standaard</option>
                    <option value={3}>Hoog</option>
                  </select>
                </span>
              </label>
            </section>

            <section>
              <h3>Watermerk</h3>
              <label title="Watermark">
                Watermerk
                <select value={wm ? wm.kind : 'none'} onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'none') set({ watermark: null });
                  else setWm({ kind: v as 'text' | 'image' });
                }}>
                  <option value="none">Geen</option>
                  <option value="text">Tekst</option>
                  <option value="image">Logo (PNG)</option>
                </select>
              </label>
              {wm?.kind === 'text' && (
                <>
                  <label title="Text">Tekst<input value={wm.text} onChange={(e) => setWm({ text: e.target.value })} /></label>
                  <div className="row2">
                    <label title="Font">Lettertype
                      <FontPicker value={wm.font} onPick={(font) => setWm({ font })} />
                    </label>
                    <label title="Color">Kleur<input type="color" value={wm.color} onChange={(e) => setWm({ color: e.target.value })} /></label>
                  </div>
                  <label className="check" title="Bold"><input type="checkbox" checked={wm.bold} onChange={(e) => setWm({ bold: e.target.checked })} /> Vet</label>
                </>
              )}
              {wm?.kind === 'image' && (
                <label title="Logo File">
                  Logo
                  <span className="range-row">
                    <span className="wm-path" title={wm.imagePath}>{wm.imagePath ? wm.imagePath.split(/[\\/]/).pop() : 'Nog geen bestand gekozen'}</span>
                    <button type="button" onClick={pickLogo}>Kiezen…</button>
                  </span>
                </label>
              )}
              {wm && (
                <>
                  <label title="Position">
                    Plaats
                    <select value={wm.position} onChange={(e) => setWm({ position: e.target.value as WatermarkPos })}>
                      {POSITIONS.map((x) => <option key={x.id} value={x.id}>{x.nl}</option>)}
                    </select>
                  </label>
                  <label title="Size (% of the short edge). Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => setWm({ size: DEFAULT_WATERMARK.size }))}>
                    Grootte
                    <span className="range-row"><input type="range" min={1} max={25} step={0.5} value={wm.size} onChange={(e) => setWm({ size: Number(e.target.value) })} /><b>{wm.size} %</b></span>
                  </label>
                  <label title="Opacity. Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => setWm({ opacity: DEFAULT_WATERMARK.opacity }))}>
                    Dekking
                    <span className="range-row"><input type="range" min={5} max={100} value={wm.opacity} onChange={(e) => setWm({ opacity: Number(e.target.value) })} /><b>{wm.opacity} %</b></span>
                  </label>
                  <label title="Margin (% of the short edge). Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => setWm({ margin: DEFAULT_WATERMARK.margin }))}>
                    Marge
                    <span className="range-row"><input type="range" min={0} max={15} step={0.5} value={wm.margin} onChange={(e) => setWm({ margin: Number(e.target.value) })} /><b>{wm.margin} %</b></span>
                  </label>
                </>
              )}
            </section>
          </div>
          {(p.format === 'jpeg' || p.format === 'pdf' || mode !== 'rgb') && <p className="hint">{mode !== 'rgb' ? MODE_NAMES[mode].nl : FORMAT_NAMES[p.format]} kent hier geen transparantie: doorzichtige delen worden wit.{p.format === 'pdf' ? ` Op ${st.ppi ?? 300} ppi wordt het blad ${((plan.outW / (st.ppi ?? 300)) * 25.4).toFixed(0)} × ${((plan.outH / (st.ppi ?? 300)) * 25.4).toFixed(0)} mm.` : ''}</p>}
          <footer>
            <button type="button" onClick={close}>Annuleren</button>
            <button type="button" className="primary" disabled={!valid} onClick={go} title="Export">Exporteren…</button>
          </footer>
        </div>
    </Modal>
  );
}
