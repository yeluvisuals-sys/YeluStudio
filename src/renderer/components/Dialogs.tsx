// Dialoogvensters, meldingen en de voortgangsbalk met annuleerknop.
import { SeriesDialog } from './SeriesDialog';
import { SheetDialog } from './SheetDialog';
import { DistractionsDialog, LampsDialog, MatchDialog, VariantsDialog } from './SceneDialogs';
import { WorkspaceDialog } from './WorkspaceDialog';
import { version } from '../../../package.json';
import { LiquifyDialog } from './LiquifyDialog';
import { CaScaleDialog, PuppetDialog } from './PuppetDialog';
import { PrintDialog, ProofDialog, InkProfileDialog } from './PrintDialogs';
import { PagesDialog } from './PagesDialog';
import { SOCIAL_FORMATS } from '../app/social';
import { SocialDialog } from './SocialDialog';
import { ApplyImageDialog, CalculationsDialog } from './ApplyImageDialog';
import { ArtboardDialog, ExportManyDialog } from './ArtboardDialogs';
import { GalleryDialog } from './GalleryDialog';
import { TetherDialog } from './TetherDialog';
import { PromptDialog } from './PromptDialog';
import { runGpuTest, setGpu } from '../app/aiBench';
import { SpellDialog } from './SpellDialog';
import { FindTextDialog } from './FindTextDialog';
import { GuideDialog, GuideLayoutDialog } from './GuideDialogs';
import { ToolbarDialog } from './ToolbarDialog';
import { FringeDialog, GlareDialog, PortraitDialog, ReflectionDialog, SkyDialog, TextSelectDialog } from './ExtraDialogs';
import { LensBlurDialog } from './LensBlurDialog';
import { CropDialog } from './CropDialog';
import { TrimDialog } from './TrimDialog';
import { FileInfoDialog } from './FileInfoDialog';
import { FadeDialog, FillDialog, StrokeDialog } from './FillDialogs';
import { GeometryDialog } from './GeometryDialog';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useUi, setUi, ui, activeDoc, toast, runTask } from '../app/store';
import { addDoc, newDocument, spaceName } from '../app/actions';
import { DocSession } from '../doc/session';
import { ACTIONS, ACTION_BY_ID, conflicts, effectiveKeymap, eventToChord, prettyChord } from '../../core/keymap';
import type { SpaceId } from '../../shared/api';
import { Icon, Logo } from './icons';
import { CanvasSizeDialog, GridDialog, ImageSizeDialog } from './SizeDialogs';
import { SelectionDialogs } from './SelectionDialogs';
import { RawDialog } from './RawDialog';
import { ExportDialog } from './ExportDialog';
import { MergeDialog } from './MergeDialog';
import { PanoramaDialog } from './PanoramaDialog';
import { BatchDialog } from './BatchDialog';
import { GenExpandDialog, GenFillDialog } from './GenFillDialog';

const SPACES: SpaceId[] = ['srgb', 'adobergb', 'displayp3', 'prophoto'];
const api = () => window.yelu;

export function Modal({ title, en, children, onClose, wide }: { title: string; en?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // onClose is bij elke wijziging een nieuwe functie: alleen bij het openen de focus zetten, anders springt de cursor weg tijdens het typen
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(prev)) ref.current?.querySelector<HTMLElement>('input, select, textarea, button.primary, button')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('input, select, button, textarea')].filter((x) => !(x as HTMLButtonElement).disabled);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) {
          e.preventDefault();
          f[f.length - 1].focus();
        } else if (!e.shiftKey && i === f.length - 1) {
          e.preventDefault();
          f[0].focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      if (prev?.isConnected) prev.focus?.();
    };
  }, []);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} ref={ref} role="dialog" aria-modal aria-label={title}>
        <header title={en}>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

const close = () => setUi({ dialog: null });

// ---------- nieuw document ----------
function NewDialog() {
  const prefs = useUi((s) => s.prefs);
  const [title, setTitle] = useState('Naamloos');
  const [w, setW] = useState(6000);
  const [h, setH] = useState(4000);
  const [space, setSpace] = useState<SpaceId>(prefs.defaultSpace);
  const [bgk, setBg] = useState<'white' | 'black' | 'transparent' | 'bg'>('white');
  const valid = w >= 1 && h >= 1 && w <= 30000 && h <= 30000;
  const presets: [string, number, number][] = [
    ['Sony A7C II (33 MP)', 7008, 4672],
    ['Full HD', 1920, 1080],
    ['4K UHD', 3840, 2160],
    ['A4 300 ppi', 2480, 3508],
    ...SOCIAL_FORMATS.map((f): [string, number, number] => [f.nl, f.w, f.h]),
  ];
  return (
    <Modal title="Nieuw document" en="New Document" onClose={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          close();
          await runTask('Nieuw document', () => newDocument({ title: title || 'Naamloos', width: Math.round(w), height: Math.round(h), space, background: bgk }), false);
        }}
      >
        <label>
          Naam
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label title="Preset">
          Voorinstelling
          <select value="" onChange={(e) => { const p = presets[Number(e.target.value)]; if (p) { setW(p[1]); setH(p[2]); } }}>
            <option value="">Kies…</option>
            {presets.map((p, i) => (
              <option key={i} value={i}>{p[0]} – {p[1]} × {p[2]}</option>
            ))}
          </select>
        </label>
        <div className="row2">
          <label title="Width">
            Breedte (px)
            <input type="number" min={1} max={30000} value={w} onChange={(e) => setW(Number(e.target.value))} />
          </label>
          <label title="Height">
            Hoogte (px)
            <input type="number" min={1} max={30000} value={h} onChange={(e) => setH(Number(e.target.value))} />
          </label>
        </div>
        {!valid && <p className="error">Breedte en hoogte moeten tussen 1 en 30 000 pixels liggen.</p>}
        <label title="Working Space (Color Profile)">
          Werkruimte
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label title="Background">
          Achtergrond
          <select value={bgk} onChange={(e) => setBg(e.target.value as any)}>
            <option value="white">Wit</option>
            <option value="black">Zwart</option>
            <option value="bg">Achtergrondkleur</option>
            <option value="transparent">Transparant</option>
          </select>
        </label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="submit" className="primary" disabled={!valid}>Document maken</button>
        </footer>
      </form>
    </Modal>
  );
}

// ---------- kleurprofiel ----------
function ConvertDialog() {
  const doc = activeDoc();
  const [space, setSpace] = useState<SpaceId>(doc?.state.space === 'srgb' ? 'adobergb' : 'srgb');
  const [mode, setMode] = useState<'convert' | 'assign'>('convert');
  if (!doc) return null;
  return (
    <Modal title="Kleurprofiel" en="Convert / Assign Profile" onClose={close}>
      <div className="form">
        <p>Huidige werkruimte: <b>{spaceName(doc.state.space)}</b></p>
        <label title="Destination Profile">
          Nieuw profiel
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.filter((s) => s !== doc.state.space).map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label className="check" title="Convert to Profile">
          <input type="radio" checked={mode === 'convert'} onChange={() => setMode('convert')} /> Omzetten: de kleuren blijven er hetzelfde uitzien (aanbevolen)
        </label>
        <label className="check" title="Assign Profile">
          <input type="radio" checked={mode === 'assign'} onChange={() => setMode('assign')} /> Toewijzen: alleen het label verandert, de kleuren verschuiven
        </label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button
            className="primary"
            onClick={async () => {
              close();
              if (mode === 'assign') doc.assignSpace(space);
              else await runTask('Kleurprofiel omzetten', (p, signal) => doc.convertSpace(space, p, signal));
            }}
          >
            {mode === 'convert' ? 'Omzetten' : 'Toewijzen'}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- sneltoetsen ----------
function ShortcutsDialog() {
  const prefs = useUi((s) => s.prefs);
  const [over, setOver] = useState<Record<string, string[]>>(prefs.keymap);
  const [rec, setRec] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const map = useMemo(() => effectiveKeymap(over), [over]);

  useEffect(() => {
    if (!rec) return;
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRec(null);
        return;
      }
      const chord = eventToChord(e);
      if (!chord) return;
      const next = { ...over };
      const clash = conflicts(map, chord, rec);
      for (const id of clash) next[id] = map[id].filter((k) => k !== chord);
      next[rec] = [chord, ...map[rec].filter((k) => k !== chord)].slice(0, 2);
      setOver(next);
      setMsg(clash.length ? `${chord} werd gebruikt door "${clash.map((c) => ACTION_BY_ID[c].nl).join('", "')}"; daar is hij weggehaald.` : null);
      setRec(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [rec, over, map]);

  const save = async () => {
    // alleen afwijkingen van de standaard bewaren
    const diff: Record<string, string[]> = {};
    for (const a of ACTIONS) if (JSON.stringify(map[a.id]) !== JSON.stringify(a.keys)) diff[a.id] = map[a.id];
    const p = await api().setPrefs({ keymap: diff });
    setUi({ prefs: p, keymap: effectiveKeymap(p.keymap) });
    close();
    toast('Sneltoetsen bewaard.');
  };
  const groups = [...new Set(ACTIONS.map((a) => a.group))];
  const f = filter.toLowerCase();
  return (
    <Modal title="Sneltoetsen" en="Keyboard Shortcuts" onClose={close} wide>
      <div className="form">
        <input placeholder="Zoeken, bv. laag of undo" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Zoeken" />
        {msg && <p className="hint warn">{msg}</p>}
        <div className="keys-list">
          {groups.map((g) => {
            const items = ACTIONS.filter((a) => a.group === g && (!f || a.nl.toLowerCase().includes(f) || a.en.toLowerCase().includes(f)));
            if (!items.length) return null;
            return (
              <div key={g}>
                <h4>{g}</h4>
                {items.map((a) => (
                  <div key={a.id} className="key-row">
                    <span title={a.en}>{a.nl}</span>
                    <span className="key-chords">
                      {map[a.id].length ? map[a.id].map((k) => <kbd key={k}>{prettyChord(k)}</kbd>) : <i>geen</i>}
                    </span>
                    <button className={rec === a.id ? 'primary' : ''} onClick={() => setRec(rec === a.id ? null : a.id)}>
                      {rec === a.id ? 'Druk nu een toets…' : 'Wijzigen'}
                    </button>
                    <button onClick={() => setOver({ ...over, [a.id]: [] })} title="Remove shortcut" disabled={!map[a.id].length}>Leegmaken</button>
                    <button onClick={() => { const n = { ...over }; delete n[a.id]; setOver(n); }} title="Reset to Default">Standaard</button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <footer>
          <button type="button" onClick={() => setOver({})} title="Reset All">Alles standaard</button>
          <span className="grow" />
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={save}>Bewaren</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- herstel na crash ----------
function RecoveryDialog() {
  const list = useUi((s) => s.recoverable);
  const gpu = useUi((s) => s.gpu);
  const done = (id: string) => {
    const rest = ui().recoverable.filter((r) => r.sessionId !== id);
    setUi({ recoverable: rest, dialog: rest.length ? 'recovery' : null });
  };
  return (
    <Modal title="Werk herstellen" en="Recover Unsaved Work" onClose={close}>
      <div className="form">
        <p>YeluStudio is de vorige keer niet netjes afgesloten. Dit werk is automatisch bewaard:</p>
        {list.map((r) => (
          <div key={r.sessionId} className="recover-row">
            <div>
              <b>{r.title}</b>
              <div className="hint">
                {r.width} × {r.height} px · {r.savedAt ? new Date(r.savedAt).toLocaleString('nl-BE') : 'onbekend'}
              </div>
            </div>
            <button
              onClick={async () => {
                if (!gpu) return;
                const d = await runTask('Herstellen', () => DocSession.recover(gpu, api(), r.sessionId), false);
                if (d) addDoc(d);
                done(r.sessionId);
              }}
              className="primary"
            >
              Herstellen
            </button>
            <button
              className="danger"
              onClick={async () => {
                await api().sessionDiscard(r.sessionId);
                done(r.sessionId);
              }}
            >
              Weggooien
            </button>
          </div>
        ))}
        <footer>
          <button onClick={close} title="Later">Later beslissen</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- voorkeuren ----------
function PrefsDialog() {
  const prefs = useUi((s) => s.prefs);
  const [space, setSpace] = useState(prefs.defaultSpace);
  const [mem, setMem] = useState(prefs.historyMemoryMB);
  const [auto, setAuto] = useState(prefs.autosaveSeconds);
  const [aiGpu, setAiGpu] = useState(prefs.aiGpuMode ?? 'auto');
  const [testing, setTesting] = useState(false);
  return (
    <Modal title="Voorkeuren" en="Preferences" onClose={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const p = await api().setPrefs({ defaultSpace: space, historyMemoryMB: Math.max(256, mem), autosaveSeconds: Math.max(2, auto), aiGpuMode: aiGpu });
          void setGpu(p);
          setUi({ prefs: p });
          for (const d of ui().docs) {
            d.historyBudgetMB = p.historyMemoryMB;
            d.autosaveSeconds = p.autosaveSeconds;
          }
          close();
        }}
      >
        <label title="Default Working Space">
          Standaard werkruimte (voor foto's zonder profiel en nieuwe documenten)
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label title="History Memory">
          Geheugen voor geschiedenis (MB)
          <input type="number" min={256} max={16384} step={256} value={mem} onChange={(e) => setMem(Number(e.target.value))} />
        </label>
        <p className="hint">Daarboven gaan oudere stappen naar de schijf. Je kunt altijd terug.</p>
        <label title="Autosave Interval">
          Automatisch bewaren na (seconden zonder wijziging)
          <input type="number" min={2} max={120} value={auto} onChange={(e) => setAuto(Number(e.target.value))} />
        </label>
        <label title="AI on GPU (DirectML)">
          AI-functies berekenen op
          <select className="ai-gpu" value={aiGpu} onChange={(e) => setAiGpu(e.target.value as typeof aiGpu)}>
            <option value="auto">Automatisch: wat op deze computer het snelst is</option>
            <option value="on">De videokaart</option>
            <option value="off">De processor</option>
          </select>
        </label>
        <p className="hint">
          {prefs.aiGpuTest
            ? `Gemeten: processor ${(prefs.aiGpuTest.cpu / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 2 })} s, videokaart ${prefs.aiGpuTest.gpu === null ? 'werkt hiervoor niet' : `${(prefs.aiGpuTest.gpu / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 2 })} s`}. Automatisch kiest ${prefs.aiGpuTest.on ? 'de videokaart' : 'de processor'}. `
            : 'YeluStudio meet dit één keer op een rustig moment. '}
          <button type="button" className="link" disabled={testing} onClick={async () => { setTesting(true); await runGpuTest().catch((e) => toast(String(e?.message ?? e), 'error')); setTesting(false); }}>{testing ? 'Bezig met meten…' : 'Nu meten'}</button>
        </p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="submit" className="primary">Bewaren</button>
        </footer>
      </form>
    </Modal>
  );
}

// ---------- over ----------
function AboutDialog() {
  return (
    <Modal title="Over YeluStudio" en="About" onClose={close}>
      <div className="form about">
        <div className="about-head"><Logo size={56} /><p><b>YeluStudio</b> {version} · in ontwikkeling</p></div>
        <p>Gebouwd met open-source onderdelen:</p>
        <ul>
          <li>Electron, React, zustand, dockview (MIT)</li>
          <li>Little CMS via lcms2 (MIT) voor kleurprofielen</li>
          <li>image-rs, jpeg-encoder, tiff (MIT/Apache-2.0)</li>
          <li>libwebp via webp-crate (BSD/MIT)</li>
          <li>rayon (MIT/Apache-2.0) voor rekenwerk op alle processorkernen</li>
          <li>craft-libs van storytold: craft-raw, craft-develop, craft-color-transform, craft-metadata, craft-psd (MIT/Apache-2.0) voor RAW- en PSD-bestanden</li>
          <li>photocraft van storytold: photocraft-algo, -geom, -raster, -color (MIT/Apache-2.0) voor filters, uitvloeien, magnetische lasso, snelle selectie, retoucheren, HDR, panorama en uitlijnen</li>
          <li>Gezichtsherkenning voor rode ogen: libfacedetection-gewichten (BSD-3-Clause)</li>
          <li>Camerakleurdata afgeleid van rawtoaces-data, Academy Software Foundation (Apache-2.0; CIE-kleurfuncties CC-BY-4.0)</li>
          <li>moxcms, zune-jpeg, jxl-onderdelen, brotli-decompressor, zlib-rs en andere (MIT, Apache-2.0, BSD of Zlib)</li>
          <li>Logo-letters naar TeX Gyre Heros (GUST Font License)</li>
          <li>490 meegeleverde lettertypes uit Google Fonts en TeX Gyre (SIL Open Font License, Apache-2.0, GUST Font License), ongewijzigd</li>
        </ul>
        <p className="hint">Pictogrammen en ontwerp zijn eigen werk. De volledige lijst met licentieteksten staat in THIRD-PARTY-NOTICES.txt in de installatiemap.</p>
        <footer>
          <button className="primary" onClick={close}>Sluiten</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- bevestiging, voortgang, meldingen ----------
function Confirm() {
  const c = useUi((s) => s.confirm);
  if (!c) return null;
  const answer = (v: string) => {
    setUi({ confirm: null });
    c.resolve(v);
  };
  return (
    <Modal title={c.title} onClose={() => answer('cancel')}>
      <div className="form">
        <p>{c.text}</p>
        <footer>
          {c.buttons.map((b) => (
            <button key={b.value} className={b.primary ? 'primary' : b.danger ? 'danger' : ''} onClick={() => answer(b.value)}>
              {b.label}
            </button>
          ))}
        </footer>
      </div>
    </Modal>
  );
}

function TaskOverlay() {
  const t = useUi((s) => s.task);
  if (!t) return null;
  return (
    <div className="modal-back task-back">
      <div className="modal task" role="alertdialog" aria-label={t.label}>
        <p>{t.label}…</p>
        <div className={`progress ${t.progress === null ? 'indeterminate' : ''}`}>
          <div style={{ width: `${Math.round((t.progress ?? 0.3) * 100)}%` }} />
        </div>
        <footer>
          <span className="hint">{t.progress !== null ? `${Math.round(t.progress * 100)} %` : ''}</span>
          <span className="grow" />
          {t.cancel && <button onClick={t.cancel} title="Cancel">Annuleren</button>}
        </footer>
      </div>
    </div>
  );
}

function Toasts() {
  const list = useUi((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind !== 'info' && <Icon.warning size={16} />}
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); setUi({ toasts: ui().toasts.filter((x) => x.id !== t.id) }); }}>{t.action.label}</button>}
          <button className="icon-btn" title="Sluiten (Close)" onClick={() => setUi({ toasts: ui().toasts.filter((x) => x.id !== t.id) })}>
            <Icon.close size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Dialogs() {
  const d = useUi((s) => s.dialog);
  return (
    <>
      {d === 'new' && <NewDialog />}
      {d === 'export' && <ExportDialog />}
      {d === 'batch' && <BatchDialog />}
      {d === 'genFill' && <GenFillDialog />}
      {d === 'genExpand' && <GenExpandDialog />}
      {d === 'merge' && <MergeDialog />}
      {d === 'panorama' && <PanoramaDialog />}
      {d === 'convert' && <ConvertDialog />}
      {d === 'shortcuts' && <ShortcutsDialog />}
      {d === 'recovery' && <RecoveryDialog />}
      {d === 'prefs' && <PrefsDialog />}
      {d === 'about' && <AboutDialog />}
      {d === 'raw' && <RawDialog />}
      {d === 'imageSize' && <ImageSizeDialog />}
      {d === 'canvasSize' && <CanvasSizeDialog />}
      {d === 'grid' && <GridDialog />}
      {d === 'series' && <SeriesDialog />}
      {d === 'sheet' && <SheetDialog />}
      {d === 'match' && <MatchDialog />}
      {d === 'lamps' && <LampsDialog />}
      {d === 'distractions' && <DistractionsDialog />}
      {d === 'variants' && <VariantsDialog />}
      {d === 'workspace' && <WorkspaceDialog />}
      {d === 'crop' && <CropDialog />}
      {d === 'trim' && <TrimDialog />}
      {d === 'fileInfo' && <FileInfoDialog />}
      {d === 'fill' && <FillDialog />}
      {d === 'strokeSel' && <StrokeDialog />}
      {d === 'fade' && <FadeDialog />}
      {d === 'geometry' && <GeometryDialog />}
      {d === 'liquify' && <LiquifyDialog />}
      {d === 'puppet' && <PuppetDialog />}
      {d === 'caScale' && <CaScaleDialog />}
      {d === 'proof' && <ProofDialog />}
      {d === 'inkProfile' && <InkProfileDialog />}
      {d === 'pages' && <PagesDialog />}
      {d === 'print' && <PrintDialog />}
      {d === 'glare' && <GlareDialog />}
      {d === 'spell' && <SpellDialog />}
      {d === 'findText' && <FindTextDialog />}
      {d === 'guide' && <GuideDialog />}
      {d === 'guideLayout' && <GuideLayoutDialog />}
      {d === 'toolbar' && <ToolbarDialog />}
      {d === 'fringe' && <FringeDialog />}
      {d === 'portrait' && <PortraitDialog />}
      {d === 'lensBlur' && <LensBlurDialog />}
      {d === 'social' && <SocialDialog />}
      {d === 'applyImage' && <ApplyImageDialog />}
      {d === 'calculations' && <CalculationsDialog />}
      {d === 'artboard' && <ArtboardDialog />}
      {d === 'exportMany' && <ExportManyDialog />}
      {d === 'gallery' && <GalleryDialog />}
      {d === 'tether' && <TetherDialog />}
      {d === 'sky' && <SkyDialog />}
      {d === 'reflection' && <ReflectionDialog />}
      {d === 'textSelect' && <TextSelectDialog />}
      {d === 'prompt' && <PromptDialog />}
      <SelectionDialogs />
      <Confirm />
      <TaskOverlay />
      <Toasts />
    </>
  );
}
