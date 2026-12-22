// Hoofdvenster: menubalk, optiebalk, gereedschap links, canvas in het midden, panelen rechts.
import { loadLibraries } from './app/library';
import { startGpuChoice } from './app/aiBench';
import { LibraryView } from './components/LibraryView';
import { FILTERS } from './app/filters';
import { useEffect, useRef, useState } from 'react';
import { DockviewReact, themeDark, type DockviewReadyEvent, type IDockviewPanelProps, type DockviewApi } from 'dockview-react';
import { useUi, setUi, ui, toast, activeDoc, panels } from './app/store';
import { viewProgram } from './app/proof';
import { run, openFiles, quitApp, saveDoc, exportDoc, exportWithPreset, closeDoc, runBatch, playActionOnActive } from './app/actions';
import { BUILTIN_EXPORT_PRESETS } from './app/exportPresets';
import { RAW_DEFAULTS } from '../shared/api';
import { chordIndex, eventToChord, effectiveKeymap } from '../core/keymap';
import { screenToDoc, docToScreen } from '../core/viewport';
import { Gpu } from './gpu/gpu';
import { compile } from './gpu/compositor';
import { runBench } from './bench';
import { CanvasView, isTyping } from './components/CanvasView';
import { activeTransform } from './components/transformTool';
import { MenuBar } from './components/MenuBar';
import { OptionsBar } from './components/OptionsBar';
import { Toolbar } from './components/Toolbar';
import { DocTabs, StatusBar } from './components/DocTabs';
import { Dialogs } from './components/Dialogs';
import { Icon, Logo } from './components/icons';
import { lutFromCube } from '../core/adjust';
import { toHalf } from '../core/half';
import { LayersPanel } from './panels/LayersPanel';
import { PropertiesPanel } from './panels/PropertiesPanel';
import { HistoryPanel } from './panels/HistoryPanel';
import { PathsPanel } from './panels/PathsPanel';
import { ChannelsPanel } from './panels/ChannelsPanel';
import { HistogramPanel } from './panels/HistogramPanel';
import { ActionsPanel } from './panels/ActionsPanel';
import { BrushesPanel } from './panels/BrushesPanel';
import { ClonePanel } from './panels/ClonePanel';
import { CompsPanel } from './panels/CompsPanel';
import { checkLinks } from './doc/linkOps';

const PANELS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  layers: () => <LayersPanel />,
  properties: () => <PropertiesPanel />,
  paths: () => <PathsPanel />,
  channels: () => <ChannelsPanel />,
  histogram: () => <HistogramPanel />,
};
const TITLES: Record<string, string> = { layers: 'Lagen', properties: 'Eigenschappen', paths: 'Paden', channels: 'Kanalen', histogram: 'Histogram' };
const LAYOUT_KEY = 'yelu.layout.v2';

/** Panelen die als knop in de smalle strook naast de panelen zitten en uitklappen (zoals de pictogrammen in Photoshop). */
const FLYOUTS = [
  { id: 'brushes', nl: 'Penselen', en: 'Brushes', icon: Icon.brush, body: () => <BrushesPanel /> },
  { id: 'cloneSource', nl: 'Kloonbron', en: 'Clone Source', icon: Icon.stamp, body: () => <ClonePanel /> },
  { id: 'history', nl: 'Geschiedenis', en: 'History', icon: Icon.history, body: () => <HistoryPanel /> },
  { id: 'comps', nl: 'Composities', en: 'Layer Comps', icon: Icon.comps, body: () => <CompsPanel /> },
  { id: 'actions', nl: 'Acties', en: 'Actions', icon: Icon.actions, body: () => <ActionsPanel /> },
] as const;
type FlyoutId = (typeof FLYOUTS)[number]['id'];

function defaultLayout(api: DockviewApi) {
  api.clear();
  // bovenaan altijd zichtbaar: het histogram (klein), dan eigenschappen, onderaan lagen en paden
  api.addPanel({ id: 'histogram', component: 'histogram', title: TITLES.histogram });
  api.addPanel({ id: 'properties', component: 'properties', title: TITLES.properties, position: { referencePanel: 'histogram', direction: 'below' } });
  api.addPanel({ id: 'layers', component: 'layers', title: TITLES.layers, position: { referencePanel: 'properties', direction: 'below' } });
  api.addPanel({ id: 'paths', component: 'paths', title: TITLES.paths, position: { referencePanel: 'layers', direction: 'within' } });
  api.addPanel({ id: 'channels', component: 'channels', title: TITLES.channels, position: { referencePanel: 'layers', direction: 'within' } });
  api.getPanel('layers')?.api.setActive();
  api.getPanel('properties')?.api.setActive();
  const total = api.height || 800;
  // op een laag scherm krijgt het lagenpaneel meer plaats
  const low = total < 800, top = low ? 110 : 150;
  api.getPanel('histogram')?.group.api.setSize({ height: top });
  api.getPanel('layers')?.group.api.setSize({ height: Math.round((total - top) * (low ? 0.6 : 0.5)) });
}

function FlyoutStrip({ open, setOpen }: { open: FlyoutId | null; setOpen: (id: FlyoutId | null) => void }) {
  return (
    <div className="flyout-strip" role="toolbar" aria-label="Panelen">
      {FLYOUTS.map((f) => (
        <button
          key={f.id}
          className={'flyout-btn' + (open === f.id ? ' active' : '')}
          title={`${f.nl} (${f.en})`}
          aria-pressed={open === f.id}
          data-flyout={f.id}
          onClick={() => setOpen(open === f.id ? null : f.id)}
        >
          <f.icon size={18} />
          <span>{f.nl}</span>
        </button>
      ))}
    </div>
  );
}

function Flyout({ id, close }: { id: FlyoutId; close: () => void }) {
  const f = FLYOUTS.find((x) => x.id === id)!;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !isTyping(e) && close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  return (
    <div className={'flyout flyout-' + id} role="dialog" aria-label={f.nl}>
      <div className="flyout-head">
        <span title={f.en}>{f.nl}</span>
        <button className="icon-btn" title="Sluiten (Esc)" onClick={close}>×</button>
      </div>
      <div className="flyout-body">{f.body()}</div>
    </div>
  );
}

function RightDock() {
  const apiRef = useRef<DockviewApi | null>(null);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('yelu.dockWidth')) || 320);
  const [flyout, setFlyout] = useState<FlyoutId | null>(null);
  const onReady = (e: DockviewReadyEvent) => {
    apiRef.current = e.api;
    panels.show = (id) => {
      if (FLYOUTS.some((f) => f.id === id)) setFlyout(id as FlyoutId);
      else e.api.getPanel(id)?.api.setActive();
    };
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved) e.api.fromJSON(JSON.parse(saved));
      else defaultLayout(e.api);
    } catch {
      defaultLayout(e.api);
    }
    // Een gesloten paneel komt terug bij de volgende start; dubbelklik op de rand zet alles terug.
    for (const id of Object.keys(PANELS))
      if (!e.api.getPanel(id)) {
        const ref = id === 'histogram' && e.api.getPanel('properties') ? 'properties' : 'layers';
        const nextTo = e.api.getPanel(ref) ? { referencePanel: ref, direction: 'within' as const } : undefined;
        e.api.addPanel({ id, component: id, title: TITLES[id], position: nextTo });
        e.api.getPanel('layers')?.api.setActive();
      }
    e.api.onDidLayoutChange(() => {
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(e.api.toJSON()));
      } catch {
        /* vol: negeren */
      }
    });
  };
  const startResize = (ev: React.PointerEvent) => {
    const x0 = ev.clientX;
    const w0 = width;
    const move = (m: PointerEvent) => setWidth(Math.max(220, Math.min(700, w0 - (m.clientX - x0))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  useEffect(() => localStorage.setItem('yelu.dockWidth', String(width)), [width]);
  return (
    <>
      <div className="flyout-anchor">
        {flyout && <Flyout id={flyout} close={() => setFlyout(null)} />}
        <FlyoutStrip open={flyout} setOpen={setFlyout} />
      </div>
      <div className="right-dock" style={{ width }}>
        <div
          className="dock-resizer"
          onPointerDown={startResize}
          onDoubleClick={() => apiRef.current && defaultLayout(apiRef.current)}
          title="Sleep om de breedte te wijzigen. Dubbelklik om de panelen te herstellen (Reset Panels)."
        />
        <DockviewReact components={PANELS} onReady={onReady} theme={{ ...themeDark, className: 'dockview-theme-dark yelu-dock' }} />
      </div>
    </>
  );
}

function Welcome() {
  const gpuError = useUi((s) => s.gpuError);
  const recent = useUi((s) => s.prefs.recentFiles);
  if (gpuError)
    return (
      <div className="welcome">
        <h1>De videokaart kon niet gestart worden</h1>
        <p>{gpuError}</p>
        <p className="hint">Werk Windows en het stuurprogramma van Intel bij (Windows Update) en start YeluStudio opnieuw.</p>
      </div>
    );
  return (
    <div className="welcome">
      <Logo size={96} />
      <h1>YeluStudio</h1>
      <div className="btn-row">
        <button className="primary" onClick={() => run('file.open')} title="Open (Ctrl+O)">Foto openen…</button>
        <button onClick={() => run('file.openProject')} title="Open Project (Ctrl+Shift+O)">Project openen…</button>
        <button onClick={() => run('file.new')} title="New (Ctrl+N)">Nieuw document…</button>
      </div>
      {recent.length > 0 && (
        <div className="recent">
          <h3 title="Recent Files">Recent</h3>
          {recent.map((p) => (
            <button key={p} className="link" title={p} onClick={() => openFiles([p])}>
              {p.split(/[\\/]/).pop()}
            </button>
          ))}
        </div>
      )}
      <p className="hint">Je kunt foto's ook in dit venster slepen.</p>
    </div>
  );
}

export function App() {
  const docs = useUi((s) => s.docs);
  const activeId = useUi((s) => s.activeId);
  const gpu = useUi((s) => s.gpu);
  const view = useUi((s) => s.view);
  const doc = docs.find((d) => d.id === activeId) ?? null;
  const [dragOver, setDragOver] = useState(false);

  // gekoppelde bestanden kunnen intussen in een ander programma gewijzigd zijn
  useEffect(() => {
    const look = () => void checkLinks().catch((e) => console.warn('koppelingen', e));
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);

  // opstarten: videokaart, voorkeuren, herstel na crash
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const prefs = await window.yelu.getPrefs();
      setUi({ prefs, keymap: effectiveKeymap(prefs.keymap) });
      void loadLibraries().catch((e) => console.error(e));
      startGpuChoice(prefs);
      try {
        const g = await Gpu.create();
        if (cancelled) return;
        g.device.lost.then((info) => {
          if (info.reason !== 'destroyed') setUi({ gpuError: `De verbinding met de videokaart is verbroken (${info.message}). Je werk is automatisch bewaard; start YeluStudio opnieuw om het te herstellen.` });
        });
        g.tips.loader = async (id) => { const b = await window.yelu.loadTip(id); return b && new Uint8Array(b); };
        setUi({ gpu: g });
      } catch (e: any) {
        setUi({ gpuError: String(e?.message ?? e) });
        return;
      }
      const q = new URLSearchParams(location.search);
      if (q.has('bench')) {
        runBench(q.get('photo') || null);
        return;
      }
      const rec = await window.yelu.sessionListRecoverable();
      if (rec.length) setUi({ recoverable: rec, dialog: 'recovery' });
      const files = await window.yelu.takeLaunchFiles();
      if (files.length) openFiles(files);
    })();
    window.yelu.onCloseRequest(() => quitApp());
    window.yelu.onTetherFile((p) => void import('./app/tether').then((m) => m.onTetherFile(p)));
    window.yelu.onOpenFiles((files) => {
      if (ui().gpu) openFiles(files);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // titel van het venster
  useEffect(() => {
    window.yelu.setTitle(doc ? `${doc.title}${doc.dirty ? ' •' : ''} – YeluStudio` : 'YeluStudio');
  });

  // sneltoetsen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const s = ui();
      if (s.dialog || s.confirm || s.task) return;
      const chord = eventToChord(e);
      if (!chord) return;
      const id = chordIndex(s.keymap).get(chord);
      if (!id) return;
      if (s.view === 'library' && !['view.library', 'file.open', 'edit.prefs', 'edit.shortcuts', 'file.quit'].includes(id)) return;
      e.preventDefault();
      if (e.repeat && !id.startsWith('brush.') && !id.startsWith('view.zoom') && !id.startsWith('edit.undo') && !id.startsWith('edit.redo')) return;
      run(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // bestanden in het venster slepen
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const paths = [...e.dataTransfer.files].map((f) => window.yelu.getPathForFile(f)).filter(Boolean);
    if (!paths.length) return;
    if (!ui().gpu) {
      toast('De videokaart is nog niet klaar.', 'warning');
      return;
    }
    openFiles(paths);
  };

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <MenuBar />
      {view === 'library' ? (
        <LibraryView />
      ) : (
        <>
          <OptionsBar />
          <div className="workspace">
            <Toolbar />
            <div className="center">
              <DocTabs />
              {doc && gpu ? <CanvasView key={doc.id} doc={doc} /> : <div className="canvas-host empty"><Welcome /></div>}
            </div>
            <RightDock />
          </div>
        </>
      )}
      <StatusBar />
      <Dialogs />
      {dragOver && <div className="drop-hint">Loslaten om te openen</div>}
    </div>
  );
}

// handig bij testen vanuit de ontwikkelconsole
(window as any).__yelu = {
  ui, setUi, activeDoc, run, openFiles, saveDoc, exportDoc, exportWithPreset, closeDoc, compile,
  builtinExportPresets: () => structuredClone(BUILTIN_EXPORT_PRESETS),
  runBatch, playActionOnActive,
  savePsd: (d: any, p: string) => import('./app/psd').then((m) => m.savePsd(d, p, () => undefined)),
  /** kleur zoals ze op het canvas komt, dus met de weergave van de kleurmodus */
  viewPixel: (x: number, y: number) => { const d = activeDoc()!; return d.compositor.samplePixel(viewProgram(d), x, y); },
  automation: () => import('./app/automation'),
  textOps: () => import('./doc/textOps'),
  layerOps: () => import('./doc/layerOps'),
  shapeOps: () => import('./doc/shapeOps'),
  filterOps: () => import('./doc/filterOps'),
  transform: () => activeTransform(),
  runScript: (name: string, code: string) => import('./app/scripts').then((m) => m.runScript(name, code)),
  rawDefaults: () => structuredClone(RAW_DEFAULTS),
  filterIds: () => FILTERS.map((f) => f.id),
  lutFromCube: (name: string, text: string) => lutFromCube(name, text, toHalf),
  /** documentcoördinaat van een punt in het canvas (fracties van de breedte/hoogte) */
  toDoc(fx: number, fy: number) {
    const d = activeDoc();
    const el = document.querySelector('.canvas-host') as HTMLElement;
    return d && el ? screenToDoc(d.view, el.clientWidth, el.clientHeight, fx * el.clientWidth, fy * el.clientHeight) : null;
  },
  /** canvaspunt (CSS-pixels) van een documentcoördinaat */
  toScreen(x: number, y: number) {
    const d = activeDoc();
    const el = document.querySelector('.canvas-host') as HTMLElement;
    return d && el ? docToScreen(d.view, el.clientWidth, el.clientHeight, x, y) : null;
  },
};
