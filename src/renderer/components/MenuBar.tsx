// Menubalk (eigen ontwerp, in de titelbalk van het venster).
import { useEffect, useRef, useState } from 'react';
import { useUi, activeDoc, setUi } from '../app/store';
import { run, openFiles } from '../app/actions';
import { ACTION_BY_ID, prettyChord } from '../../core/keymap';
import { Icon, Logo } from './icons';
import { FILTERS, FILTER_GROUPS } from '../app/filters';
import { ADJUST_INFO, ADJUST_MENU, FILL_TYPES, type AdjustType } from '../../core/adjust';

type Item = { id: string; nl?: string; en?: string; check?: () => boolean } | 'sep' | { recent: true } | { sub: string; en: string; items: Item[] };

const EXTRA: Record<string, { nl: string; en: string }> = {
  'layer.addMaskHide': { nl: 'Laagmasker toevoegen (alles verbergen)', en: 'Add Layer Mask: Hide All' },
  'layer.deleteMask': { nl: 'Laagmasker verwijderen', en: 'Delete Layer Mask' },
  'layer.toggleMask': { nl: 'Laagmasker aan/uit', en: 'Enable/Disable Layer Mask' },
  'image.convert': { nl: 'Kleurprofiel omzetten of toewijzen…', en: 'Convert / Assign Profile' },
  'edit.prefs': { nl: 'Voorkeuren…', en: 'Preferences' },
  'help.about': { nl: 'Over YeluStudio', en: 'About' },
  'file.quit': { nl: 'Afsluiten', en: 'Exit' },
};

const adjustItem = (t: AdjustType): Item => ({ id: 'adjust.' + t, nl: ADJUST_INFO[t].nl + (t === 'invert' ? '' : '…'), en: ADJUST_INFO[t].en });

const MENUS: { nl: string; en: string; items: Item[] }[] = [
  {
    nl: 'Bestand',
    en: 'File',
    items: [{ id: 'file.new' }, { id: 'file.open' }, { id: 'file.openProject' }, { recent: true }, { id: 'view.library' }, { id: 'file.tether' }, 'sep', { id: 'file.place' }, 'sep', { id: 'file.save' }, { id: 'file.saveAs' }, { id: 'file.savePsd' }, { id: 'file.export' }, { id: 'file.print' }, 'sep', { sub: 'Automatisch', en: 'Automate', items: [{ id: 'file.batch' }, 'sep', { id: 'file.mergeHdr' }, { id: 'file.panorama' }, { id: 'file.stack' }, { id: 'file.focusStack' }, 'sep', { id: 'file.script' }] }, 'sep', { id: 'file.close' }, { id: 'file.quit' }],
  },
  {
    nl: 'Bewerken',
    en: 'Edit',
    items: [{ id: 'edit.undo' }, { id: 'edit.redo' }, { id: 'history.snapshot' }, 'sep', { id: 'edit.cut' }, { id: 'edit.copy' }, { id: 'edit.copyMerged' }, { id: 'edit.paste' }, { id: 'edit.pastePlace' }, { id: 'edit.pasteInto' }, { id: 'edit.pasteNew' }, 'sep', { id: 'edit.prompt' }, 'sep', { id: 'edit.fillFg' }, { id: 'edit.fillBg' }, { id: 'edit.contentFill' }, { id: 'edit.genFill' }, { id: 'edit.removeObject' }, { id: 'edit.removePeople' }, { id: 'edit.replaceSky' }, { id: 'edit.glare' }, { id: 'edit.clear' }, { id: 'edit.definePattern' }, 'sep', { id: 'edit.freeTransform' }, { id: 'edit.warp' }, { id: 'edit.puppet' }, { id: 'edit.caScale' }, { id: 'edit.flipH' }, { id: 'edit.flipV' }, { id: 'edit.rot90' }, { id: 'edit.rot-90' }, { id: 'edit.rot180' }, 'sep', { id: 'path.fill' }, { id: 'path.stroke' }, 'sep', { id: 'edit.shortcuts' }, { id: 'edit.prefs' }],
  },
  {
    nl: 'Afbeelding',
    en: 'Image',
    items: [{ id: 'image.convert' }, 'sep', { id: 'image.autoTone' }, { id: 'image.autoContrast' }, { id: 'image.autoColor' }, { id: 'adjust.matchColor', nl: 'Kleur afstemmen op andere foto…', en: 'Match Color' }, 'sep', { id: 'image.size' }, { id: 'image.canvas' }, 'sep', { id: 'image.crop' }, { id: 'image.straighten' }, { id: 'image.geometry' }, 'sep', { id: 'image.genExpand' }, { id: 'image.upscale2' }, { id: 'image.upscale4' }, 'sep', { id: 'image.social' }, { sub: 'Portret', en: 'Portrait', items: [{ id: 'image.portrait' }, { id: 'layer.freqSep' }] }, { sub: 'Vastgoed', en: 'Real Estate', items: [{ id: 'image.windowPull' }, { id: 'image.dusk' }] }],
  },
  {
    nl: 'Laag',
    en: 'Layer',
    items: [
      { id: 'layer.new' }, { id: 'layer.duplicate' }, { id: 'layer.delete' }, 'sep',
      { id: 'layer.mergeDown' }, { id: 'layer.mergeVisible' }, { id: 'layer.stampVisible' }, { id: 'layer.flatten' }, 'sep',
      { id: 'layer.group' }, { id: 'layer.ungroup' }, { id: 'layer.clip' }, 'sep',
      { id: 'layer.addMask' }, { id: 'layer.addMaskHide' }, { id: 'layer.toggleMask' }, { id: 'layer.invertMask' }, { id: 'layer.toggleMaskTarget' }, { id: 'layer.deleteMask' }, { id: 'layer.removeBg' }, 'sep',
      { sub: 'Nieuwe aanpassingslaag', en: 'New Adjustment Layer', items: ADJUST_MENU.map((t) => (t === '-' ? ('sep' as const) : adjustItem(t))) },
      { sub: 'Nieuwe vullaag', en: 'New Fill Layer', items: FILL_TYPES.map(adjustItem) }, 'sep',
      { id: 'layer.rawEdit' }, { id: 'raw.copySettings' }, { id: 'raw.pasteSettings' }, { id: 'raw.pasteAll' }, { id: 'raw.virtualCopy' }, { id: 'layer.freqSep' }, { id: 'layer.autoAlign' }, 'sep',
      { id: 'layer.style' }, { id: 'layer.clearStyle' }, 'sep',
      { id: 'layer.toSmart' }, { id: 'layer.editContents' }, { id: 'layer.rasterize' }, 'sep',
      { id: 'layer.lock' },
      { sub: 'Uitlijnen', en: 'Align', items: ['left', 'centerH', 'right', 'top', 'centerV', 'bottom'].map((k) => ({ id: `align.${k}` })) },
      { sub: 'Verdelen', en: 'Distribute', items: ['h', 'v', 'gapsH', 'gapsV'].map((k) => ({ id: `distribute.${k}` })) }, 'sep',
      { id: 'layer.raise' }, { id: 'layer.lower' }, { id: 'layer.selectUp' }, { id: 'layer.selectDown' },
    ],
  },
  {
    nl: 'Filter',
    en: 'Filter',
    items: [
      { id: 'filter.last' }, 'sep',
      { id: 'filter.liquify' }, { id: 'filter.lensBlur' }, { id: 'filter.reflection' }, { id: 'filter.aiDenoise' }, 'sep',
      ...FILTER_GROUPS.map((g) => ({ sub: g, en: g, items: FILTERS.filter((f) => f.group === g).map((f) => ({ id: `filter.open:${f.id}`, nl: `${f.nl}${f.params.length ? '…' : ''}`, en: f.en })) })),
    ],
  },
  {
    nl: 'Selecteren',
    en: 'Select',
    items: [
      { id: 'select.all' }, { id: 'select.deselect' }, { id: 'select.reselect' }, { id: 'select.invert' }, { id: 'select.save' }, 'sep',
      { id: 'select.transform' }, { id: 'select.quickMask', check: () => !!activeDoc()?.state.quickMask }, 'sep',
      { id: 'select.subject' }, { id: 'select.text' }, { id: 'select.colorRange' }, { id: 'select.refine' }, 'sep',
      { id: 'path.toSelection' }, { id: 'path.fromSelection' }, 'sep',
      { id: 'select.feather' }, { id: 'select.expand' }, { id: 'select.contract' }, { id: 'select.border' }, { id: 'select.smooth' }, 'sep',
      { id: 'layer.cutToLayer' },
    ],
  },
  {
    nl: 'Weergave',
    en: 'View',
    items: [
      { id: 'view.library' }, 'sep',
      { id: 'view.zoomIn' }, { id: 'view.zoomOut' }, { id: 'view.fit' }, { id: 'view.actual' }, { id: 'view.resetRotation' }, 'sep',
      { id: 'view.proof', check: () => useUi.getState().proof.on },
      { id: 'view.gamut', check: () => useUi.getState().proof.on && useUi.getState().proof.gamut },
      { id: 'view.proofSetup' },
      { sub: 'Kanaal', en: 'Channel', items: [0, 1, 2, 3].map((i) => ({ id: `view.chan${i}`, check: () => useUi.getState().viewChannel === i })) },
      { id: 'view.clipping', check: () => useUi.getState().clipWarn },
      { id: 'view.before', check: () => !!activeDoc()?.beforeView }, 'sep',
      { id: 'view.rulers', check: () => useUi.getState().showRulers },
      { id: 'view.guides', check: () => useUi.getState().showGuides },
      { id: 'view.lockGuides', check: () => useUi.getState().lockGuides },
      { id: 'view.clearGuides' }, 'sep',
      { id: 'view.snap', check: () => useUi.getState().snap },
      { id: 'view.grid', check: () => useUi.getState().showGrid },
      { id: 'view.gridSize' },
    ],
  },
  { nl: 'Help', en: 'Help', items: [{ id: 'help.about' }] },
];

export function MenuBar() {
  const [open, setOpen] = useState<number | null>(null);
  const keymap = useUi((s) => s.keymap);
  const recent = useUi((s) => s.prefs.recentFiles);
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

  const choose = (id: string) => {
    setOpen(null);
    run(id);
  };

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
            <div className="menu-pop" role="menu">
              {m.items.map(function item(it: Item, j: number): React.ReactElement {
                if (it === 'sep') return <div key={j} className="menu-sep" />;
                if ('sub' in it) {
                  return (
                    <div key={j} className="menu-sub">
                      <div className="menu-item has-sub" title={it.en}>
                        <span className="mi-check" />
                        <span className="mi-label">{it.sub}</span>
                        <Icon.chevronRight size={12} />
                      </div>
                      <div className="menu-pop sub">{it.items.map(item)}</div>
                    </div>
                  );
                }
                if ('recent' in it) {
                  return (
                    <div key={j} className="menu-sub">
                      <div className="menu-item has-sub" title="Open Recent">
                        <span className="mi-check" />
                        <span className="mi-label">Recente bestanden</span>
                        <Icon.chevronRight size={12} />
                      </div>
                      <div className="menu-pop sub">
                        {recent.length === 0 && <div className="menu-item disabled">Nog geen recente bestanden</div>}
                        {recent.map((p) => (
                          <button key={p} className="menu-item" title={p} onClick={() => { setOpen(null); openFiles([p]); }}>
                            <span className="mi-check" />
                            <span className="mi-label">{p.split(/[\\/]/).pop()}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }
                const def = ACTION_BY_ID[it.id] ?? EXTRA[it.id];
                const k = keymap[it.id]?.[0];
                return (
                  <button key={j} className="menu-item" role="menuitem" title={it.en ?? def?.en} onClick={() => choose(it.id)}>
                    <span className="mi-check">{it.check?.() ? '✓' : ''}</span>
                    <span className="mi-label">{it.nl ?? def?.nl ?? it.id}</span>
                    <span className="mi-key">{k ? prettyChord(k) : ''}</span>
                  </button>
                );
              })}
            </div>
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
      <button role="tab" className={view === 'library' ? 'on' : ''} title="Bibliotheek (Library) – Ctrl+Alt+L" onClick={() => setUi({ view: 'library' })}>Bibliotheek</button>
      <button role="tab" className={view === 'edit' ? 'on' : ''} title="Bewerken (Develop) – Ctrl+Alt+L" onClick={() => setUi({ view: 'edit' })}>Bewerken</button>
    </div>
  );
}
