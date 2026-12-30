// Hoofdvenster: menubalk, optiebalk, gereedschap links, canvas in het midden, panelen rechts.
import { loadLibraries } from './app/library';
import { startAiPrepare } from './app/aiBench';
import { LibraryView } from './components/LibraryView';
import { FILTERS } from './app/filters';
import { useEffect, useRef, useState } from 'react';
import { DockviewReact, themeDark, type DockviewReadyEvent, type IDockviewPanelProps, type DockviewApi } from 'dockview-react';
import { useUi, setUi, ui, toast, activeDoc, panels } from './app/store';
import { viewProgram } from './app/proof';
import { run, openFiles, quitApp, saveDoc, exportDoc, exportWithPreset, closeDoc, runBatch, playActionOnActive, digitKey, placePaths } from './app/actions';
import { ContextMenu } from './components/ContextMenu';
import { BUILTIN_EXPORT_PRESETS } from './app/exportPresets';
import { RAW_DEFAULTS } from '../shared/api';
import { chordIndex, eventToChord, effectiveKeymap } from '../core/keymap';
import { screenToDoc, docToScreen } from '../core/viewport';
import { Gpu } from './gpu/gpu';
import { compile } from './gpu/compositor';
import { runBench } from './bench';
import { CompareView } from './components/CompareView';
import { installSums } from './app/sums';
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
import { NavigatorPanel } from './panels/NavigatorPanel';
import { InfoPanel } from './panels/InfoPanel';
import { SwatchesPanel } from './panels/SwatchesPanel';
import { StylesPanel } from './panels/StylesPanel';
import { ArtPanel } from './panels/ArtPanel';
import { DesignPanel } from './panels/DesignPanel';
import { TemplatePanel } from './panels/TemplatePanel';
import { applyBuiltin, BUILTINS, currentWorkspace, ownWorkspaces, PANEL_NAMES, PANEL_TITLES, setCurrent } from './app/workspaces';
import { checkLinks } from './doc/linkOps';

const BODY: Record<string, () => React.ReactElement> = {
  layers: () => <LayersPanel />,
  properties: () => <PropertiesPanel />,
  paths: () => <PathsPanel />,
  channels: () => <ChannelsPanel />,
  histogram: () => <HistogramPanel />,
  navigator: () => <NavigatorPanel />,
  info: () => <InfoPanel />,
  swatches: () => <SwatchesPanel />,
  gradients: () => <ArtPanel />,
  design: () => <DesignPanel />,
  templates: () => <TemplatePanel />,
  styles: () => <StylesPanel />,
  brushes: () => <BrushesPanel />,
  cloneSource: () => <ClonePanel />,
  history: () => <HistoryPanel />,
  comps: () => <CompsPanel />,
  actions: () => <ActionsPanel />,
};
const PANELS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(Object.entries(BODY).map(([id, f]) => [id, () => f()]));
const LAYOUT_KEY = 'yelu.layout.v3';

/** Panelen die als knop in de smalle strook naast de panelen zitten en uitklappen (zoals de pictogrammen in Photoshop). */
const STRIP = ['navigator', 'info', 'swatches', 'gradients', 'design', 'templates', 'styles', 'brushes', 'cloneSource', 'history', 'comps', 'actions'];
const STRIP_ICON: Record<string, keyof typeof Icon> = { navigator: 'zoom', info: 'info', swatches: 'swatches', gradients: 'art', design: 'design', templates: 'template', styles: 'styles', brushes: 'brush', cloneSource: 'stamp', history: 'history', comps: 'comps', actions: 'actions' };
const FLYOUTS = PANEL_NAMES.filter((p) => STRIP.includes(p.id)).map((p) => ({ ...p, icon: Icon[STRIP_ICON[p.id]], body: BODY[p.id] }));

function FlyoutStrip({ open, setOpen }: { open: string | null; setOpen: (id: string | null) => void }) {
  return (
    <div className="flyout-strip" role="toolbar" aria-label="Panelen">
      {FLYOUTS.map((f) => (
        <button
          key={f.id}
          className={'flyout-btn' + (open === f.id ? ' active' : '')}
          title={`${f.nl} (${f.en})`}
          aria-label={f.nl}
          aria-pressed={open === f.id}
          data-flyout={f.id}
          onClick={() => setOpen(open === f.id ? null : f.id)}
        >
          <f.icon size={18} />
        </button>
      ))}
    </div>
  );
}

function Flyout({ id, close, pin }: { id: string; close: () => void; pin: () => void }) {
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
        <span className="grow" />
        <button className="icon-btn" title="Vastzetten bij de andere panelen (Dock)" onClick={pin}><Icon.pin size={14} /></button>
        <button className="icon-btn" title="Sluiten (Esc)" onClick={close}>×</button>
      </div>
      <div className="flyout-body">{f.body()}</div>
    </div>
  );
}

function RightDock() {
  const apiRef = useRef<DockviewApi | null>(null);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('yelu.dockWidth')) || BUILTINS[0].width);
  const [flyout, setFlyout] = useState<string | null>(null);
  const open = useRef<string | null>(null);
  open.current = flyout;
  const widthNow = useRef(width);
  widthNow.current = width;
  /** In het dok zetten: bij de panelen waar het hoort, of onderaan. */
  const dock = (api: DockviewApi, id: string) => {
    const there = api.getPanel(id);
    if (there) return there.api.setActive();
    const near = ['paths', 'channels', 'layers', 'comps', 'actions', 'history'].includes(id) ? ['layers', 'channels', 'paths'] : ['histogram', 'navigator', 'info', 'swatches', 'gradients', 'design', 'templates', 'styles', 'properties'];
    const ref = [...near, ...api.panels.map((p) => p.id)].find((x) => api.getPanel(x));
    api.addPanel({ id, component: id, title: PANEL_TITLES[id], ...(ref && { position: { referencePanel: ref, direction: 'within' as const } }) });
    api.getPanel(id)?.api.setActive();
  };
  const onReady = (e: DockviewReadyEvent) => {
    apiRef.current = e.api;
    panels.show = (id) => {
      if (STRIP.includes(id) && !e.api.getPanel(id)) setFlyout(id);
      else dock(e.api, id);
    };
    panels.isOpen = (id) => !!e.api.getPanel(id) || open.current === id;
    panels.toggle = (id) => {
      const p = e.api.getPanel(id);
      if (p) e.api.removePanel(p);
      else if (open.current === id) setFlyout(null);
      else panels.show(id);
    };
    panels.snapshot = () => ({ layout: e.api.toJSON(), width: widthNow.current });
    panels.workspace = (id) => {
      const own = ownWorkspaces().find((w) => w.id === id), b = BUILTINS.find((x) => x.id === id) ?? BUILTINS[0];
      setFlyout(null);
      try {
        if (own) e.api.fromJSON(own.layout as Parameters<DockviewApi['fromJSON']>[0]);
        else applyBuiltin(e.api, b);
      } catch {
        applyBuiltin(e.api, b);
      }
      setWidth(own?.width || b.width);
      setCurrent(own ? own.id : b.id);
    };
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved) e.api.fromJSON(JSON.parse(saved));
      else panels.workspace(currentWorkspace());
    } catch {
      applyBuiltin(e.api, BUILTINS[0]);
    }
    // zonder lagen of eigenschappen kun je niet werken: die staan er na een nieuwe start altijd
    for (const id of ['layers', 'properties']) if (!e.api.getPanel(id)) dock(e.api, id);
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
        {flyout && <Flyout id={flyout} close={() => setFlyout(null)} pin={() => { setFlyout(null); if (apiRef.current) dock(apiRef.current, flyout); }} />}
        <FlyoutStrip open={flyout} setOpen={setFlyout} />
      </div>
      <div className="right-dock" style={{ width }}>
        <div
          className="dock-resizer"
          onPointerDown={startResize}
          onDoubleClick={() => panels.workspace(currentWorkspace())}
          title="Sleep om de breedte te wijzigen. Dubbelklik om de werkruimte te herstellen (Reset Workspace)."
        />
        <DockviewReact components={PANELS} onReady={onReady} theme={{ ...themeDark, gap: 8, className: 'dockview-theme-dark yelu-dock' }} />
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
        <button onClick={() => run('file.templates')} title="New from Template">Ontwerp kiezen…</button>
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
  const [dragOver, setDragOver] = useState<'open' | 'layer' | false>(false);
  const hide = useUi((s) => s.hidePanels), full = useUi((s) => s.fullscreen);
  const opening = useUi((s) => s.opening);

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
      if (!location.search.includes('bench')) startAiPrepare(prefs); // de prestatietest mag niet op de AI-meting wachten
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

  // Esc sluit het volledige scherm van Windows zelf af: dan hoort de rest terug te komen
  useEffect(() => {
    const change = () => !document.fullscreenElement && ui().fullscreen && setUi({ fullscreen: false });
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  // sommen in getalvakken
  useEffect(installSums, []);

  // twee foto's naast elkaar: kies je de foto ernaast, dan wisselen ze van plaats
  const compare = useUi((s) => s.compare), before = useRef<string | null>(null);
  useEffect(() => {
    if (!doc) return;
    if (compare === doc.id) setUi({ compare: before.current && ui().docs.some((d) => d.id === before.current) ? before.current : null });
    before.current = doc.id;
  }, [doc, compare]);
  const beside = compare && compare !== doc?.id ? ui().docs.find((d) => d.id === compare) : undefined;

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
      // cijfers zonder eigen sneltoets: dekking, met Shift stroom
      const digit = /^(Shift\+)?(\d)$/.exec(chord);
      if (!id && digit && s.view === 'edit' && s.activeId) {
        e.preventDefault();
        return digitKey(digit[2], !!digit[1]);
      }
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
    if (dragOver === 'layer') void placePaths(paths);
    else openFiles(paths);
  };

  return (
    <div
      className={'app' + (hide ? ' no-panels' : '') + (full ? ' full' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          // op de foto = als laag erin; op de tabbladen of ernaast = apart openen
          const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
          const picture = files.every((i) => !i.type || i.type.startsWith('image/'));
          setDragOver(picture && doc && (e.target as Element).closest?.('.canvas-host') ? 'layer' : 'open');
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <MenuBar />
      {view === 'library' ? (
        <>
          <LibraryView />
          <StatusBar />
        </>
      ) : (
        <>
          <div className="workspace">
            <Toolbar />
            <div className="center">
              <OptionsBar />
              <DocTabs />
              <div className="stage">
              {doc && gpu ? <div className="views"><CanvasView key={doc.id} doc={doc} />{beside && <CompareView key={beside.id} doc={beside} main={doc} />}</div> : <div className="canvas-host empty"><Welcome /></div>}
              {opening && <div className="opening-photo"><img src={opening.url} alt="" /><span className="badge">Foto wordt geladen…</span></div>}
              </div>
              <StatusBar />
            </div>
            <RightDock />
          </div>
        </>
      )}
      <Dialogs />
      <ContextMenu />
      {dragOver && <div className="drop-hint">{dragOver === 'layer' ? <span>Loslaten om als laag in deze foto te zetten.<br />Laat los op de tabbladen om apart te openen.</span> : 'Loslaten om te openen'}</div>}
    </div>
  );
}

// handig bij testen vanuit de ontwikkelconsole
(window as any).__yelu = {
  ui, setUi, activeDoc, run, openFiles, placePaths, saveDoc, exportDoc, exportWithPreset, closeDoc, compile,
  builtinExportPresets: () => structuredClone(BUILTIN_EXPORT_PRESETS),
  runBatch, playActionOnActive,
  savePsd: (d: any, p: string) => import('./app/psd').then((m) => m.savePsd(d, p, () => undefined)),
  /** kleur zoals ze op het canvas komt, dus met de weergave van de kleurmodus */
  viewPixel: (x: number, y: number) => { const d = activeDoc()!; return d.compositor.samplePixel(viewProgram(d), x, y); },
  secondProbe: (x: number, y: number) => import('./app/secondView').then((m) => m.secondProbe(x, y)),
  marks: () => import('./doc/marks'),
  automation: () => import('./app/automation'),
  textOps: () => import('./doc/textOps'),
  layerOps: () => import('./doc/layerOps'),
  pick: () => import('./doc/pick'),
  layerTools: () => import('./doc/layerTools'),
  cropOps: () => import('./doc/cropOps'),
  selectionOps: () => import('./doc/selectionOps'),
  shapeOps: () => import('./doc/shapeOps'),
  filterOps: () => import('./doc/filterOps'),
  designOps: () => import('./doc/designOps'),
  design: () => import('../core/design'),
  templateOps: () => import('./doc/templateOps'),
  half: () => import('../core/half'),
  templates: () => import('../core/templateList'),
  sceneOps: () => import('./doc/sceneOps'),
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
