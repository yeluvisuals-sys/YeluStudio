// Opnamen samenvoegen: HDR (belichtingsreeks), belichtingsfusie, stapelen (lightpainting,
// polarisatiefilter, mensen weg, ruis) of als lagen met maskers om zelf te mengen.
import { useEffect, useRef, useState } from 'react';
import { runTask, setUi, toast, useUi } from '../app/store';
import {
  FOCUS_DEFAULTS, FUSION_DEFAULTS, HDR_DEFAULTS, endSet, finishMerge, focusAsLayers, loadAsLayers, loadSet, mergeAsLayers, runMerge,
  type AlignMode, type FocusParams, type FusionParams, type HdrParams, type MergeMode, type MergeRun, type MergeSet, type StackStat,
} from '../app/merge';
import { NumSlider } from '../panels/AdjustProps';
import { toImageData } from './RawDialog';
import { Icon } from './icons';
import type { BlendMode } from '../../core/blend';

const api = () => window.yelu;
const LAST_KEY = 'yelu.merge.v1';

const MODES: { id: MergeMode; nl: string; en: string; hint: string }[] = [
  { id: 'fusion', nl: 'Natuurlijk (belichtingsfusie)', en: 'Exposure Fusion', hint: 'Neemt per plek de best belichte opname. Natuurlijk resultaat zonder HDR-look, ideaal voor interieurs met ramen.' },
  { id: 'hdr', nl: 'HDR met tonemapping', en: 'Merge to HDR', hint: 'Voegt samen tot één beeld met groot bereik en zet dat om met tonemapping. Meer instellingen, sterkere look mogelijk.' },
  { id: 'layers', nl: 'Als lagen met maskers', en: 'Layers with Luminosity Masks', hint: 'Elke opname als laag met een helderheidsmasker: je mengt zelf verder met penseel en maskers.' },
  { id: 'stack', nl: 'Stapelen', en: 'Stack Mode', hint: 'Combineert per pixel alle opnamen: voor lightpainting, polarisatiefilter, bewegende mensen weg of minder ruis.' },
  { id: 'focus', nl: 'Focus stacking (scherpte samenvoegen)', en: 'Focus Stacking', hint: 'Neemt per plek de scherpste opname: voor details en producten (velgen, logo\'s, interieurdetails) die met verschillende scherpstelling zijn gefotografeerd.' },
  { id: 'focusLayers', nl: 'Focus stacking als lagen met maskers', en: 'Focus Stack as Layers (Auto-Blend)', hint: 'Elke opname als laag met een masker waar ze het scherpst is. Halo\'s of fouten werk je bij door op de maskers te schilderen.' },
  { id: 'stackLayers', nl: 'Als lagen (zelf maskeren)', en: 'Load Files into Stack', hint: 'Elke opname als uitgelijnde laag, zonder samen te voegen. Met overvloeimodus Lichter zie je meteen alle lightpainting en kies je met maskers wat blijft.' },
];
const MODES_FOR = { hdr: ['fusion', 'hdr', 'layers'], stack: ['stack', 'focus', 'focusLayers', 'stackLayers'] } as const;

const LAYER_BLENDS: { id: BlendMode; nl: string; en: string }[] = [
  { id: 'lighten', nl: 'Lichter (lightpainting)', en: 'Lighten' },
  { id: 'darken', nl: 'Donkerder', en: 'Darken' },
  { id: 'screen', nl: 'Bleken', en: 'Screen' },
  { id: 'normal', nl: 'Normaal', en: 'Normal' },
];

const STATS: { id: StackStat; nl: string; en: string; hint: string }[] = [
  { id: 'max', nl: 'Lichtste (maximum)', en: 'Maximum', hint: 'Lightpainting en lichtsporen: het licht van elke opname blijft staan.' },
  { id: 'min', nl: 'Donkerste (minimum)', en: 'Minimum', hint: 'Polarisatiefilter op verschillende standen: per plek de minste reflectie (lak, ramen).' },
  { id: 'median', nl: 'Mediaan', en: 'Median', hint: 'Mensen en auto\'s die door het beeld lopen verdwijnen (statief, 5 of meer opnamen).' },
  { id: 'mean', nl: 'Gemiddelde', en: 'Mean', hint: 'Minder ruis, en water of wolken worden zijdezacht (zoals een lange sluitertijd).' },
];

const ALIGN: { id: AlignMode; nl: string; en: string }[] = [
  { id: 'auto', nl: 'Automatisch (verschuiven en draaien)', en: 'Auto' },
  { id: 'perspective', nl: 'Perspectief (uit de hand, groothoek)', en: 'Perspective' },
  { id: 'shift', nl: 'Alleen verschuiven', en: 'Reposition' },
  { id: 'none', nl: 'Niet uitlijnen (statief)', en: 'None' },
];

const TONES: { id: HdrParams['tone']; nl: string; en: string }[] = [
  { id: 'local', nl: 'Lokale aanpassing', en: 'Local Adaptation' },
  { id: 'highlight', nl: 'Hoge lichten comprimeren', en: 'Highlight Compression' },
  { id: 'exposure', nl: 'Belichting en gamma', en: 'Exposure and Gamma' },
  { id: 'equalize', nl: 'Histogram egaliseren', en: 'Equalize Histogram' },
];

const fmtEv = (ev: number) => (Math.abs(ev) < 0.05 ? '0' : `${ev > 0 ? '+' : '−'}${Math.abs(ev).toFixed(1).replace('.', ',')}`);

function readLast() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function MergeDialog() {
  const start = useUi((s) => s.mergeStart);
  const last = readLast();
  const [files, setFiles] = useState<string[]>([]);
  const kind = start === 'stack' || start === 'focus' ? 'stack' : 'hdr';
  const [align, setAlign] = useState<AlignMode>(kind === 'stack' ? (last.alignStack ?? 'auto') : (last.align ?? 'auto'));
  const [set, setSet] = useState<MergeSet | null>(null);
  const allowed = MODES_FOR[kind] as readonly MergeMode[];
  const remembered: MergeMode | undefined = kind === 'stack' ? last.stackMode : last.mode;
  const [mode, setMode] = useState<MergeMode>(start === 'focus' ? 'focus' : remembered && allowed.includes(remembered) && remembered !== 'focus' ? remembered : allowed[0]);
  const [focus, setFocus] = useState<FocusParams>({ ...FOCUS_DEFAULTS, ...(last.focus ?? {}) });
  const [layerBlend, setLayerBlend] = useState<BlendMode>(last.layerBlend ?? 'lighten');
  const [fusion, setFusion] = useState<FusionParams>({ ...FUSION_DEFAULTS, ...(last.fusion ?? {}) });
  const [hdr, setHdr] = useState<HdrParams>({ ...HDR_DEFAULTS, ...(last.hdr ?? {}), ghostBase: null });
  const [stat, setStat] = useState<StackStat>(last.stat ?? 'max');
  const [use, setUse] = useState<number[]>([]);
  const [reference, setReference] = useState(0);
  const [softness, setSoftness] = useState<number>(last.softness ?? 0.4);
  const [img, setImg] = useState<ImageData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);

  const close = () => {
    endSet();
    setUi({ dialog: null, mergeStart: null });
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

  const load = async () => {
    const r = await runTask(`${files.length} opnamen laden en uitlijnen`, (progress, signal) => loadSet(files, align, (f) => progress(f), signal));
    if (!r) return;
    setSet(r);
    setUse(r.frames.map((_, i) => i));
    setReference(r.reference);
    if (r.failed.length) toast(`${r.failed.map((i) => r.frames[i].name).join(', ')}: kon niet automatisch uitgelijnd worden. Kijk of het resultaat scherp is.`, 'warning', 9000);
  };

  const run = (): MergeRun | null => {
    if (mode === 'layers' || mode === 'stackLayers' || mode === 'focusLayers') return null;
    const params = mode === 'fusion' ? fusion : mode === 'focus' ? focus : mode === 'hdr' ? { ...hdr, ghostBase: hdr.ghosts ? hdr.ghostBase : null } : { stat };
    return { mode, params, use };
  };

  // voorvertoning
  useEffect(() => {
    if (!set || use.length === 0) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        // lagen: de basisopname, of bij lightpainting alvast het resultaat met Lichter/Donkerder
        const asStat: Partial<Record<BlendMode, StackStat>> = { lighten: 'max', darken: 'min' };
        const r =
          run() ??
          (mode === 'stackLayers' && asStat[layerBlend]
            ? { mode: 'stack' as const, params: { stat: asStat[layerBlend]! }, use }
            : { mode: 'stack' as const, params: { stat: 'mean' as const }, use: mode === 'stackLayers' ? [use[0]] : [reference] });
        const out = await runMerge(r, true);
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
  }, [set, mode, fusion, hdr, stat, use, reference, layerBlend, focus]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [img]);

  const apply = async () => {
    if (!set) return;
    localStorage.setItem(
      LAST_KEY,
      JSON.stringify({
        ...last,
        align: kind === 'stack' ? last.align : align,
        alignStack: kind === 'stack' ? align : last.alignStack,
        mode: kind === 'hdr' ? mode : last.mode,
        stackMode: kind === 'stack' ? mode : last.stackMode,
        fusion,
        focus,
        hdr: { ...hdr, ghostBase: null },
        stat,
        softness,
        layerBlend,
      }),
    );
    const r = run();
    const ok = await runTask(r ? 'Samenvoegen op volle grootte' : 'Lagen maken', async (_p, signal) => {
      if (r) await finishMerge(set, r, signal);
      else if (mode === 'stackLayers') await loadAsLayers(set, use, layerBlend, signal);
      else if (mode === 'focusLayers') await focusAsLayers(set, use, focus, signal);
      else await mergeAsLayers(set, use, reference, softness / 100, signal);
      return true;
    });
    if (ok) close();
  };

  const toggleUse = (i: number) => setUse((u) => (u.includes(i) ? u.filter((x) => x !== i) : [...u, i].sort((a, b) => a - b)));
  const modeInfo = MODES.find((m) => m.id === mode)!;

  return (
    <div className="modal-back">
      <div className="modal raw-dialog merge-dialog" role="dialog" aria-modal aria-label="Opnamen samenvoegen">
        <header title="Merge / Stack">
          <h2>{start === 'focus' ? 'Focus stacking' : kind === 'stack' ? 'Opnamen stapelen' : 'HDR en belichtingen samenvoegen'}</h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        {!set ? (
          <div className="form merge-pick">
            <p className="hint">
              {start === 'focus'
                ? 'Kies de opnamen met verschillende scherpstelling (van voor naar achter). Ze worden uitgelijnd, ook als het beeld een beetje verschuift of vergroot. RAW-bestanden worden neutraal ontwikkeld.'
                : kind === 'stack'
                ? 'Kies de opnamen van één reeks (bij voorkeur vanaf statief). RAW-bestanden worden neutraal ontwikkeld.'
                : 'Kies de opnamen van één belichtingsreeks (bracketing), bijvoorbeeld −2, 0 en +2 EV. RAW-bestanden worden neutraal ontwikkeld; de belichting komt uit de EXIF-gegevens.'}
            </p>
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
            <label className="row" title="Uitlijnen (Align)">
              <span>Uitlijnen</span>
              <select value={align} onChange={(e) => setAlign(e.target.value as AlignMode)}>
                {ALIGN.map((a) => (
                  <option key={a.id} value={a.id} title={a.en}>{a.nl}</option>
                ))}
              </select>
            </label>
            <footer className="raw-footer">
              <span className="spacer" />
              <button type="button" onClick={close}>Annuleren</button>
              <button className="primary" disabled={files.length < 2} onClick={load} title="Load and Align">
                Laden en uitlijnen
              </button>
            </footer>
          </div>
        ) : (
          <>
            <div className="raw-body">
              <div className="raw-preview">
                {img ? <canvas ref={canvas} /> : <p className="hint">Voorvertoning wordt gemaakt…</p>}
                <div className="raw-badges">
                  {busy && <span className="badge">Bezig…</span>}
                  <span className="badge">{set.w} × {set.h}</span>
                </div>
              </div>
              <aside className="raw-side">
                <div className="raw-controls merge-controls">
                  <label className="adj-row" title="Methode (Method)">
                    <span>Methode</span>
                    <select value={mode} onChange={(e) => setMode(e.target.value as MergeMode)}>
                      {MODES.filter((m) => allowed.includes(m.id)).map((m) => (
                        <option key={m.id} value={m.id} title={m.en}>{m.nl}</option>
                      ))}
                    </select>
                  </label>
                  <p className="hint">{modeInfo.hint}</p>

                  {mode === 'fusion' && (
                    <>
                      <NumSlider label="Contrast" en="Contrast weight" min={0} max={2} step={0.05} value={fusion.contrast} def={1} onChange={(v) => setFusion({ ...fusion, contrast: v })} />
                      <NumSlider label="Verzadiging" en="Saturation weight" min={0} max={2} step={0.05} value={fusion.saturation} def={1} onChange={(v) => setFusion({ ...fusion, saturation: v })} />
                      <NumSlider label="Goede belichting" en="Well-exposedness weight" min={0} max={2} step={0.05} value={fusion.exposedness} def={1} onChange={(v) => setFusion({ ...fusion, exposedness: v })} />
                      <NumSlider label="Middentonen" en="Mid-tone width" min={0.05} max={0.5} step={0.01} value={fusion.sigma} def={0.2} onChange={(v) => setFusion({ ...fusion, sigma: v })} />
                    </>
                  )}

                  {mode === 'hdr' && (
                    <>
                      <label className="adj-row" title="Tonemapping (Tone Mapping Method)">
                        <span>Tonemapping</span>
                        <select value={hdr.tone} onChange={(e) => setHdr({ ...hdr, tone: e.target.value as HdrParams['tone'] })}>
                          {TONES.map((t) => (
                            <option key={t.id} value={t.id} title={t.en}>{t.nl}</option>
                          ))}
                        </select>
                      </label>
                      {hdr.tone === 'local' && (
                        <>
                          <NumSlider label="Gloed: straal" en="Edge Glow Radius" min={1} max={500} step={1} value={hdr.radius} def={7.68} unit="px" onChange={(v) => setHdr({ ...hdr, radius: v })} />
                          <NumSlider label="Gloed: sterkte" en="Edge Glow Strength" min={0.1} max={4} step={0.01} value={hdr.strength} def={0.53} onChange={(v) => setHdr({ ...hdr, strength: v })} />
                          <NumSlider label="Gamma" en="Gamma" min={0.1} max={3} step={0.01} value={hdr.gamma} def={1} onChange={(v) => setHdr({ ...hdr, gamma: v })} />
                          <NumSlider label="Belichting" en="Exposure" min={-5} max={5} step={0.05} value={hdr.exposure} def={0} onChange={(v) => setHdr({ ...hdr, exposure: v })} />
                          <NumSlider label="Detail" en="Detail" min={-100} max={300} step={1} value={hdr.detail} def={30} unit="%" onChange={(v) => setHdr({ ...hdr, detail: v })} />
                          <NumSlider label="Levendigheid" en="Vibrance" min={-100} max={100} step={1} value={hdr.vibrance} def={0} unit="%" onChange={(v) => setHdr({ ...hdr, vibrance: v })} />
                          <NumSlider label="Verzadiging" en="Saturation" min={-100} max={100} step={1} value={hdr.saturation} def={20} unit="%" onChange={(v) => setHdr({ ...hdr, saturation: v })} />
                        </>
                      )}
                      {hdr.tone === 'exposure' && (
                        <>
                          <NumSlider label="Belichting" en="Exposure" min={-5} max={5} step={0.05} value={hdr.exposure} def={0} onChange={(v) => setHdr({ ...hdr, exposure: v })} />
                          <NumSlider label="Gamma" en="Gamma" min={0.1} max={3} step={0.01} value={hdr.gamma} def={1} onChange={(v) => setHdr({ ...hdr, gamma: v })} />
                        </>
                      )}
                      <label className="check" title="Geesten verwijderen (Remove Ghosts): wat bewoog, komt uit één opname">
                        <input type="checkbox" checked={hdr.ghosts} onChange={(e) => setHdr({ ...hdr, ghosts: e.target.checked })} /> Geesten verwijderen (bewegende mensen, takken)
                      </label>
                      {hdr.ghosts && (
                        <label className="adj-row" title="Basisopname voor bewegende delen (Ghost Base)">
                          <span>Uit opname</span>
                          <select value={hdr.ghostBase ?? ''} onChange={(e) => setHdr({ ...hdr, ghostBase: e.target.value === '' ? null : Number(e.target.value) })}>
                            <option value="">Automatisch</option>
                            {set.frames.map((f, i) => (
                              <option key={i} value={i}>{f.name} ({fmtEv(f.ev)} EV)</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}

                  {mode === 'stack' && (
                    <>
                      <label className="adj-row" title="Stapelmodus (Stack Mode)">
                        <span>Stapelen op</span>
                        <select value={stat} onChange={(e) => setStat(e.target.value as StackStat)}>
                          {STATS.map((s) => (
                            <option key={s.id} value={s.id} title={s.en}>{s.nl}</option>
                          ))}
                        </select>
                      </label>
                      <p className="hint">{STATS.find((s) => s.id === stat)!.hint}</p>
                    </>
                  )}

                  {(mode === 'focus' || mode === 'focusLayers') && (
                    <>
                      <NumSlider label="Meetstraal" en="Focus measure radius" min={0.3} max={10} step={0.1} value={focus.radius} def={1.5} unit="‰" onChange={(v) => setFocus({ ...focus, radius: v })} />
                      <NumSlider label="Strengheid" en="Selection sharpness" min={1} max={10} step={0.5} value={focus.sharpness} def={4} onChange={(v) => setFocus({ ...focus, sharpness: v })} />
                      <p className="hint">Meer strengheid kiest harder de scherpste opname (minder waas, maar soms meer randen). Een grotere meetstraal geeft rustigere overgangen.</p>
                    </>
                  )}

                  {mode === 'stackLayers' && (
                    <label className="adj-row" title="Overvloeimodus van de bovenste lagen (Blend Mode)">
                      <span>Overvloeien</span>
                      <select value={layerBlend} onChange={(e) => setLayerBlend(e.target.value as BlendMode)}>
                        {LAYER_BLENDS.map((b) => (
                          <option key={b.id} value={b.id} title={b.en}>{b.nl}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {mode === 'layers' && (
                    <>
                      <label className="adj-row" title="Basisopname (Base Exposure)">
                        <span>Basis</span>
                        <select value={reference} onChange={(e) => setReference(Number(e.target.value))}>
                          {set.frames.map((f, i) => (
                            <option key={i} value={i}>{f.name} ({fmtEv(f.ev)} EV)</option>
                          ))}
                        </select>
                      </label>
                      <NumSlider label="Zachte overgang" en="Mask Feather" min={0} max={2} step={0.05} value={softness} def={0.4} unit="%" onChange={setSoftness} />
                      <p className="hint">Voorvertoning toont de basisopname. Donkere opnamen komen erboven met een masker op de hoge lichten (ramen, lucht), lichte opnamen met een masker op de schaduwen.</p>
                    </>
                  )}

                  <h3 title="Exposures">Opnamen</h3>
                  <ul className="merge-frames">
                    {set.frames.map((f, i) => (
                      <li key={i} title={f.method ? `Uitgelijnd via ${f.method}: ${f.dx}, ${f.dy} px` : undefined}>
                        <label className="check">
                          <input type="checkbox" checked={use.includes(i)} onChange={() => toggleUse(i)} disabled={mode === 'layers' && i === reference} />
                          <span className="merge-name">{f.name}</span>
                        </label>
                        <span className="dim">{fmtEv(f.ev)} EV</span>
                        {set.failed.includes(i) && <span className="badge warn" title="Not aligned">niet uitgelijnd</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="hint dim">
                    Belichting {set.exposureSource === 'exif' ? 'uit de EXIF-gegevens' : set.exposureSource === 'geschat' ? 'geschat uit de beelden (geen bruikbare EXIF)' : 'opgegeven'}.
                  </p>
                </div>
                {error && <p className="hint error">Voorvertoning niet gelukt: {error}</p>}
              </aside>
            </div>
            <footer className="raw-footer">
              <button type="button" onClick={() => { endSet(); setSet(null); setImg(null); }} title="Other Files">
                Andere opnamen
              </button>
              <span className="spacer" />
              <button type="button" onClick={close}>Annuleren</button>
              <button className="primary" disabled={(!img && mode !== 'focusLayers') || use.length < (mode === 'layers' || mode === 'stackLayers' || mode === 'focusLayers' ? 2 : 1)} onClick={apply} title="Merge">
                {mode === 'layers' || mode === 'stackLayers' || mode === 'focusLayers' ? 'Lagen maken' : 'Samenvoegen'}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
