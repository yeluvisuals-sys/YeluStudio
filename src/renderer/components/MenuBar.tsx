// Menubalk (eigen ontwerp, in de titelbalk van het venster).
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BUILTINS, PANEL_NAMES, currentWorkspace, ownWorkspaces } from '../app/workspaces';
import { secondOpen } from '../app/secondView';
import { useUi, activeDoc, panels, setUi, ui } from '../app/store';
import { run, openFiles } from '../app/actions';
import { ACTION_BY_ID, prettyChord } from '../../core/keymap';
import { Icon, Logo } from './icons';
import { LABELS, setLabel } from '../doc/layerTools';
import { FILTERS, FILTER_GROUPS } from '../app/filters';
import { ADJUST_INFO, ADJUST_MENU, FILL_TYPES, type AdjustType } from '../../core/adjust';

export type Item = { id: string; nl?: string; en?: string; check?: () => boolean } | 'sep' | { label: string; en?: string; act: () => void; check?: boolean } | { recent: true } | { dyn: () => Item[] } | { sub: string; en: string; items: Item[] };

const EXTRA: Record<string, { nl: string; en: string }> = {
  'layer.addMaskHide': { nl: 'Laagmasker toevoegen (alles verbergen)', en: 'Add Layer Mask: Hide All' },
  'layer.deleteMask': { nl: 'Laagmasker verwijderen', en: 'Delete Layer Mask' },
  'layer.toggleMask': { nl: 'Laagmasker aan/uit', en: 'Enable/Disable Layer Mask' },
  'image.convert': { nl: 'Kleurprofiel omzetten of toewijzen…', en: 'Convert / Assign Profile' },
  'edit.prefs': { nl: 'Voorkeuren…', en: 'Preferences' },
  'help.about': { nl: 'Over YeluStudio', en: 'About' },
  'file.quit': { nl: 'Afsluiten', en: 'Exit' },
};

/** Kleurlabels voor de gekozen lagen. */
export const labelItems = (): Item[] => {
  const d = activeDoc(), cur = d?.activeLayer?.label;
  return !d?.activeLayer ? [] : [{ label: 'Geen', en: 'None', act: () => setLabel(d, undefined), check: !cur }, ...LABELS.map((x): Item => ({ label: x.nl, act: () => setLabel(d, x.id), check: cur === x.id }))];
};

const adjustItem = (t: AdjustType): Item => ({ id: 'adjust.' + t, nl: ADJUST_INFO[t].nl + (t === 'invert' ? '' : '…'), en: ADJUST_INFO[t].en });

const MENUS: { nl: string; en: string; items: Item[] }[] = [
  {
    nl: 'Bestand',
    en: 'File',
    items: [{ id: 'file.new' }, { id: 'file.templates' }, { id: 'file.open' }, { id: 'file.openProject' }, { recent: true }, { id: 'view.library' }, { id: 'file.tether' }, 'sep', { id: 'file.place' }, { id: 'file.placeLinked' }, 'sep', { id: 'file.save' }, { id: 'file.saveAs' }, { id: 'file.savePsd' }, { id: 'file.revert' }, { id: 'file.export' }, { id: 'file.print' }, { id: 'file.info' }, 'sep', { sub: 'Automatisch', en: 'Automate', items: [{ id: 'file.batch' }, { id: 'file.series' }, { id: 'file.sheet' }, { id: 'file.exportBoards' }, { id: 'file.exportComps' }, 'sep', { id: 'file.mergeHdr' }, { id: 'file.panorama' }, { id: 'file.stack' }, { id: 'file.focusStack' }, 'sep', { id: 'file.script' }] }, 'sep', { id: 'file.close' }, { id: 'file.closeOthers' }, { id: 'file.closeAll' }, { id: 'file.quit' }],
  },
  {
    nl: 'Bewerken',
    en: 'Edit',
    items: [{ id: 'edit.undo' }, { id: 'edit.redo' }, { id: 'history.snapshot' }, 'sep', { id: 'edit.cut' }, { id: 'edit.copy' }, { id: 'edit.copyMerged' }, { id: 'edit.paste' }, { id: 'edit.pastePlace' }, { id: 'edit.pasteInto' }, { id: 'edit.pasteNew' }, 'sep', { id: 'edit.prompt' }, 'sep', { id: 'edit.fade' }, { id: 'edit.fill' }, { id: 'edit.fillFg' }, { id: 'edit.fillBg' }, { id: 'edit.strokeSelection' }, { id: 'edit.clear' }, { sub: 'Weghalen en opvullen', en: 'Remove and Fill', items: [{ id: 'edit.removeObject' }, { id: 'edit.removeWithShadow' }, { id: 'edit.distractions' }, { id: 'edit.removePeople' }, { id: 'edit.glare' }, 'sep', { id: 'edit.contentFill' }, { id: 'edit.genFill' }, { id: 'edit.genVariants' }] }, { id: 'edit.replaceSky' }, { id: 'edit.defineBrush' }, { id: 'edit.definePattern' }, 'sep', { id: 'edit.freeTransform' }, { sub: 'Transformeren', en: 'Transform', items: [{ id: 'edit.transformAgain' }, { id: 'edit.transformCopy' }, 'sep', { id: 'edit.warp' }, { id: 'edit.perspectiveWarp' }, { id: 'edit.puppet' }, { id: 'edit.caScale' }, 'sep', { id: 'edit.flipH' }, { id: 'edit.flipV' }, { id: 'edit.rot90' }, { id: 'edit.rot-90' }, { id: 'edit.rot180' }] }, 'sep', { id: 'path.fill' }, { id: 'path.stroke' }, 'sep', { id: 'edit.shortcuts' }, { id: 'edit.prefs' }],
  },
  {
    nl: 'Afbeelding',
    en: 'Image',
    items: [{ sub: 'Modus', en: 'Mode', items: [...(['Rgb', 'Gray', 'Cmyk', 'Lab'].map((m) => ({ id: 'image.mode' + m, check: () => (activeDoc()?.state.mode ?? 'rgb') === m.toLowerCase() }))), 'sep' as const, { id: 'image.inkProfile' }] }, { id: 'image.convert' }, 'sep', { id: 'image.autoTone' }, { id: 'image.autoContrast' }, { id: 'image.autoColor' }, { id: 'adjust.matchColor', nl: 'Kleur afstemmen op andere foto…', en: 'Match Color' }, 'sep', { id: 'image.size' }, { id: 'image.canvas' }, 'sep', { id: 'image.duplicate' }, { id: 'image.applyImage' }, { id: 'image.calculations' }, 'sep', { sub: 'Foto draaien', en: 'Image Rotation', items: [{ id: 'image.rot180' }, { id: 'image.rot90' }, { id: 'image.rot-90' }, 'sep', { id: 'image.flipH' }, { id: 'image.flipV' }] }, { id: 'image.crop' }, { id: 'image.cropSelection' }, { id: 'image.trim' }, { id: 'image.revealAll' }, { id: 'image.straighten' }, { id: 'image.geometry' }, 'sep', { id: 'image.genExpand' }, { id: 'image.upscale2' }, { id: 'image.upscale4' }, 'sep', { id: 'image.social' }, { sub: 'Portret', en: 'Portrait', items: [{ id: 'image.portrait' }, { id: 'layer.freqSep' }] }, { sub: 'Vastgoed', en: 'Real Estate', items: [{ id: 'image.windowPull' }, { id: 'image.dusk' }] }],
  },
  {
    nl: 'Laag',
    en: 'Layer',
    items: [
      { id: 'layer.new' }, { id: 'layer.duplicate' }, { id: 'layer.copyToDoc' }, { id: 'layer.delete' }, { id: 'layer.deleteHidden' }, { id: 'layer.exportEach' }, 'sep',
      { id: 'layer.mergeDown' }, { id: 'layer.mergeVisible' }, { id: 'layer.stampVisible' }, { id: 'layer.flatten' }, 'sep',
      { id: 'layer.group' }, { id: 'layer.ungroup' }, { id: 'layer.clip' },
      { sub: 'Tekengebied', en: 'Artboard', items: [{ id: 'layer.newArtboard' }, { id: 'layer.artboardFromLayers' }, { id: 'layer.releaseArtboard' }] }, { id: 'view.comps' }, 'sep',
      { id: 'layer.addMask' }, { id: 'layer.addMaskHide' }, { id: 'layer.toggleMask' }, { id: 'layer.invertMask' }, { id: 'layer.toggleMaskTarget' }, { id: 'layer.linkMask', check: () => !!activeDoc()?.activeLayer?.mask && !activeDoc()!.activeLayer!.maskLoose }, { id: 'layer.applyMask' }, { id: 'layer.deleteMask' }, { id: 'layer.removeBg' }, { id: 'layer.decontaminate' }, { id: 'layer.match' }, 'sep',
      { sub: 'Vectormasker', en: 'Vector Mask', items: [{ id: 'layer.addVectorMask' }, { id: 'layer.rasterizeVectorMask' }, { id: 'layer.deleteVectorMask' }] }, 'sep',
      { sub: 'Nieuwe aanpassingslaag', en: 'New Adjustment Layer', items: ADJUST_MENU.map((t) => (t === '-' ? ('sep' as const) : adjustItem(t))) },
      { sub: 'Nieuwe vullaag', en: 'New Fill Layer', items: FILL_TYPES.map(adjustItem) }, 'sep',
      { id: 'layer.rawEdit' }, { id: 'raw.copySettings' }, { id: 'raw.pasteSettings' }, { id: 'raw.pasteAll' }, { id: 'raw.virtualCopy' }, { id: 'layer.freqSep' }, { id: 'layer.autoAlign' }, 'sep',
      { id: 'layer.style' }, { id: 'layer.styles' }, { id: 'layer.design' }, { id: 'layer.dragLight' }, { id: 'layer.sparkles' }, { id: 'layer.blendOptions' }, { id: 'layer.copyStyle' }, { id: 'layer.pasteStyle' }, { id: 'layer.scaleStyle' }, { id: 'layer.clearStyle' }, { id: 'layer.styleToLayers' }, 'sep',
      { sub: 'Tekst', en: 'Type', items: [{ id: 'text.toShape' }, { id: 'text.spell' }, { id: 'text.find' }] },
      { sub: 'Vorm', en: 'Shape', items: [{ id: 'shape.unite' }, { id: 'shape.subtract' }, { id: 'shape.intersect' }, { id: 'shape.exclude' }, 'sep', { id: 'shape.points' }, { id: 'layer.toPath' }, { id: 'path.toShape' }] }, 'sep',
      { id: 'layer.toSmart' }, { id: 'layer.editContents' }, { id: 'layer.replaceContents' }, { id: 'layer.updateLinks' }, { id: 'layer.rasterize' }, 'sep',
      { id: 'layer.lock' },
      { sub: 'Uitlijnen', en: 'Align', items: ['left', 'centerH', 'right', 'top', 'centerV', 'bottom'].map((k) => ({ id: `align.${k}` })) },
      { sub: 'Verdelen', en: 'Distribute', items: ['h', 'v', 'gapsH', 'gapsV'].map((k) => ({ id: `distribute.${k}` })) }, 'sep',
      { id: 'layer.link' }, { sub: 'Kleurlabel', en: 'Color', items: [{ dyn: labelItems }] },
      { sub: 'Volgorde', en: 'Arrange', items: [{ id: 'layer.toFront' }, { id: 'layer.raise' }, { id: 'layer.lower' }, { id: 'layer.toBack' }] }, 'sep', { id: 'layer.selectAll' }, { id: 'layer.selectUp' }, { id: 'layer.selectDown' },
    ],
  },
  {
    nl: 'Filter',
    en: 'Filter',
    items: [
      { id: 'filter.last' }, 'sep',
      { id: 'filter.liquify' }, { id: 'filter.lensBlur' }, { id: 'filter.lamps' }, { id: 'filter.reflection' }, { id: 'filter.aiDenoise' }, 'sep',
      ...FILTER_GROUPS.map((g) => ({ sub: g, en: g, items: FILTERS.filter((f) => f.group === g).map((f) => ({ id: `filter.open:${f.id}`, nl: `${f.nl}${f.params.length ? '…' : ''}`, en: f.en })) })),
    ],
  },
  {
    nl: 'Selecteren',
    en: 'Select',
    items: [
      { id: 'select.all' }, { id: 'select.deselect' }, { id: 'select.reselect' }, { id: 'select.invert' }, { id: 'select.save' }, 'sep',
      { id: 'select.transform' }, { id: 'select.quickMask', check: () => !!activeDoc()?.state.quickMask }, 'sep',
      { id: 'select.subject' }, { id: 'select.text' }, { id: 'select.colorRange' }, { id: 'select.focus' }, { id: 'select.refine' }, { id: 'select.addShadow' }, 'sep',
      { id: 'path.toSelection' }, { id: 'path.fromSelection' }, 'sep',
      { id: 'select.feather' }, { id: 'select.expand' }, { id: 'select.contract' }, { id: 'select.border' }, { id: 'select.smooth' }, 'sep', { id: 'select.grow' }, { id: 'select.similar' }, 'sep',
      { id: 'layer.cutToLayer' },
    ],
  },
  {
    nl: 'Weergave',
    en: 'View',
    items: [
      { id: 'view.library' }, 'sep',
      { id: 'view.zoomIn' }, { id: 'view.zoomOut' }, { id: 'view.fit' }, { id: 'view.actual' }, { id: 'view.resetRotation' }, 'sep',
      { id: 'view.panels', check: () => useUi.getState().hidePanels }, { id: 'view.fullscreen', check: () => useUi.getState().fullscreen }, { id: 'view.nextDoc' }, { id: 'view.prevDoc' }, 'sep',
      { id: 'view.proof', check: () => useUi.getState().proof.on },
      { id: 'view.gamut', check: () => useUi.getState().proof.on && useUi.getState().proof.gamut },
      { id: 'view.proofSetup' },
      { sub: 'Kanaal', en: 'Channel', items: [0, 1, 2, 3].map((i) => ({ id: `view.chan${i}`, check: () => useUi.getState().viewChannel === i })) },
      { id: 'view.clipping', check: () => useUi.getState().clipWarn },
      { id: 'view.sideBySide', check: () => !!ui().compare },
      { id: 'view.split', check: () => ui().split !== null },
      { id: 'view.before', check: () => !!activeDoc()?.beforeView }, 'sep',
      { id: 'view.rulers', check: () => useUi.getState().showRulers },
      { id: 'view.edges', check: () => useUi.getState().showEdges },
      { id: 'view.guides', check: () => useUi.getState().showGuides },
      { id: 'view.lockGuides', check: () => useUi.getState().lockGuides },
      { id: 'view.newGuide' }, { id: 'view.guideLayout' }, { id: 'view.clearGuides' }, 'sep',
      { id: 'view.snap', check: () => useUi.getState().snap },
      { id: 'view.grid', check: () => useUi.getState().showGrid },
      { id: 'view.gridSize' },
      { id: 'view.notes', check: () => useUi.getState().showNotes },
    ],
  },
  {
    nl: 'Venster',
    en: 'Window',
    items: [
      {
        sub: 'Werkruimte',
        en: 'Workspace',
        items: [
          ...BUILTINS.map((b): Item => ({ id: `workspace:${b.id}`, nl: b.nl, en: b.en, check: () => currentWorkspace() === b.id })),
          { dyn: () => { const own = ownWorkspaces(); return own.length ? ['sep', ...own.map((w): Item => ({ id: `workspace:${w.id}`, nl: w.name, en: 'Workspace', check: () => currentWorkspace() === w.id }))] : []; } },
          'sep', { id: 'window.resetWorkspace' }, { id: 'window.saveWorkspace' },
        ],
      },
      { id: 'window.second', check: secondOpen }, 'sep',
      ...PANEL_NAMES.map((p): Item => ({ id: `panel:${p.id}`, nl: p.nl, en: p.en, check: () => panels.isOpen(p.id) })),
    ],
  },
  { nl: 'Help', en: 'Help', items: [{ id: 'help.about' }] },
];

/** Een lijst die nooit van het scherm loopt: is ze te lang, dan kan ze scrollen en toont een pijl dat er meer is. */
export function MenuList({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ up: false, down: false });
  const look = () => {
    const el = ref.current;
    if (!el) return;
    const up = el.scrollTop > 2, down = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setMore((m) => (m.up === up && m.down === down ? m : { up, down }));
  };
  useLayoutEffect(() => {
    look();
    const o = new ResizeObserver(look);
    o.observe(ref.current!);
    return () => o.disconnect();
  }, []);
  const go = (by: number) => ref.current?.scrollBy({ top: by * ref.current.clientHeight * 0.6, behavior: 'smooth' });
  return (
    <div className={className} role="menu">
      {more.up && <button className="menu-more" tabIndex={-1} title="Naar boven" onClick={() => go(-1)}><Icon.chevronDown size={12} /></button>}
      <div className="menu-scroll" ref={ref} onScroll={look}>{children}</div>
      {more.down && <button className="menu-more down" tabIndex={-1} title="Er staat nog meer onder" onClick={() => go(1)}><Icon.chevronDown size={12} /></button>}
    </div>
  );
}

/** Submenu naast zijn regel, binnen het venster gehouden. */
function SubMenu({ nl, en, children }: { nl: string; en: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null), pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const r = row.current!.getBoundingClientRect(), p = pop.current!, b = p.getBoundingClientRect();
    p.style.left = `${r.right + b.width <= innerWidth ? r.right : Math.max(0, r.left - b.width)}px`;
    p.style.top = `${Math.max(36, Math.min(r.top - 5, innerHeight - b.height - 6))}px`;
  }, [open]);
  return (
    <div className="menu-sub" ref={row} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button className="menu-item has-sub" role="menuitem" aria-haspopup="menu" aria-expanded={open} title={en} onClick={() => setOpen(true)}>
        <span className="mi-check" />
        <span className="mi-label">{nl}</span>
        <Icon.chevronRight size={12} />
      </button>
      {open && <div className="menu-fixed" ref={pop}><MenuList className="menu-pop sub">{children}</MenuList></div>}
    </div>
  );
}

/** De regels van een menu, ook van een rechtsklikmenu. */
export function MenuItems({ items, close }: { items: Item[]; close: () => void }) {
  const keymap = useUi((s) => s.keymap);
  const recent = useUi((s) => s.prefs.recentFiles);
  const item = (it: Item, j: number): React.ReactElement => {
    if (it === 'sep') return <div key={j} className="menu-sep" />;
    if ('dyn' in it) return <Fragment key={j}>{it.dyn().map(item)}</Fragment>;
    if ('sub' in it) return <SubMenu key={j} nl={it.sub} en={it.en}>{it.items.map(item)}</SubMenu>;
    if ('recent' in it) {
      return (
        <SubMenu key={j} nl="Recente bestanden" en="Open Recent">
          {recent.length === 0 && <div className="menu-item disabled">Nog geen recente bestanden</div>}
          {recent.map((p) => (
            <button key={p} className="menu-item" title={p} onClick={() => { close(); openFiles([p]); }}>
              <span className="mi-check" />
              <span className="mi-label">{p.split(/[\\/]/).pop()}</span>
            </button>
          ))}
        </SubMenu>
      );
    }
    if ('act' in it) {
      return (
        <button key={j} className="menu-item" role="menuitem" title={it.en} onClick={() => { close(); it.act(); }}>
          <span className="mi-check">{it.check ? '✓' : ''}</span>
          <span className="mi-label">{it.label}</span>
          <span className="mi-key" />
        </button>
      );
    }
    const def = ACTION_BY_ID[it.id] ?? EXTRA[it.id];
    const k = keymap[it.id]?.[0];
    return (
      <button key={j} className="menu-item" role="menuitem" title={it.en ?? def?.en} onClick={() => { close(); run(it.id); }}>
        <span className="mi-check">{it.check?.() ? '✓' : ''}</span>
        <span className="mi-label">{it.nl ?? def?.nl ?? it.id}</span>
        <span className="mi-key">{k ? prettyChord(k) : ''}</span>
      </button>
    );
  };
  return <>{items.map(item)}</>;
}

export function MenuBar() {
  const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open === null) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <div className="menubar" ref={ref}>
      <span className="app-logo" title="YeluStudio">
        <Logo size={20} />
      </span>
      {MENUS.map((m, i) => (
        <div key={m.nl} className={`menu ${open === i ? 'open' : ''}`}>
          <button className="menu-title" title={m.en} onMouseDown={() => setOpen(open === i ? null : i)} onMouseEnter={() => open !== null && setOpen(i)}>
            {m.nl}
          </button>
          {open === i && (
            <MenuList className="menu-pop">
              <MenuItems items={m.items} close={() => setOpen(null)} />
            </MenuList>
          )}
        </div>
      ))}
      <div className="menubar-drag" />
      <TetherBadge />
      <ViewSwitch />
    </div>
  );
}

/** Zichtbaar zolang tethered fotograferen loopt, met stopknop. */
function TetherBadge() {
  const t = useUi((s) => s.tether);
  if (!t) return null;
  return (
    <div className="tether-badge" title={`Tethered fotograferen: ${t.dir}`}>
      <span className="dot" /> Tethering · {t.count} {t.count === 1 ? 'opname' : 'opnamen'}{t.last ? ` · ${t.last}` : ''}
      <button onClick={() => void import('../app/tether').then((m) => m.tetherStop())} title="Stop tethering">Stoppen</button>
    </div>
  );
}

/** Wisselen tussen bibliotheek en bewerken, rechts in de menubalk. */
function ViewSwitch() {
  const view = useUi((s) => s.view);
  return (
    <div className="view-switch" role="tablist">
      <button role="tab" className={view === 'library' ? 'on' : ''} title={view === 'library' ? 'Terug naar bewerken – Ctrl+Alt+L' : 'Bibliotheek (Library) – Ctrl+Alt+L'} onClick={() => setUi({ view: view === 'library' ? 'edit' : 'library' })}>Bibliotheek</button>
      <button role="tab" className={view === 'edit' ? 'on' : ''} title="Bewerken (Develop) – Ctrl+Alt+L" onClick={() => setUi({ view: 'edit' })}>Bewerken</button>
    </div>
  );
}
