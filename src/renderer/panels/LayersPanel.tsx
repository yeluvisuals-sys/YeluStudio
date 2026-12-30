// Lagenpaneel: boom met groepen, zichtbaarheid, miniaturen, maskers, slepen om te ordenen.
import { createPortal } from 'react-dom';
import { recordSelectLayer } from '../app/automation';
import { useRef, useEffect, useState, type DragEvent } from 'react';
import { runTask, setUi, useActiveDoc, useUi } from '../app/store';
import { LABELS, layerToSelection, moveLayersTo, moveMaskTo, soloLayer } from '../doc/layerTools';
import { layerMenu, maskMenu } from '../app/contextMenus';
import { resetOn, fillVars } from './NumSlider';
import { FX_LIST, canStyle, hasEffects, type FxKey } from '../doc/layerStyles';
import { fxList, moveStyle, putFx } from '../doc/styleLive';
import { run } from '../app/actions';
import { linkState } from '../doc/linkOps';
import { VMASK, type DocSession } from '../doc/session';
import { flatten } from '../../core/path';
import { BLEND_GROUPS } from '../../core/blend';
import { compile } from '../gpu/compositor';
import type { Layer, Locks, Mask } from '../../core/document';
import { flatList } from '../../core/document';
import { Icon, AdjustIcon } from '../components/icons';
import { artCss } from './ArtPanel';
import { ADJUST_INFO, ADJUST_MENU, FILL_TYPES, isFill, type AdjustType } from '../../core/adjust';
import { panels } from '../app/store';

// ---------- miniaturen ----------
const thumbCache = new WeakMap<object, string>();
let queue: Promise<void> = Promise.resolve();

function useThumb(doc: DocSession, layer: Layer, kind: 'layer' | 'mask'): string | null {
  const key: object | null = kind === 'mask' ? (layer.mask as Mask | null) : layer;
  const [url, setUrl] = useState<string | null>(key ? (thumbCache.get(key) ?? null) : null);
  useEffect(() => {
    if (!key) return;
    const hit = thumbCache.get(key);
    if (hit) {
      setUrl(hit);
      return;
    }
    let alive = true;
    let tries = 0;
    let t = 0;
    const job = () => {
      queue = queue
        .then(async () => {
          if (!alive) return;
          const st = doc.state;
          const p = kind === 'mask' ? compile(st, { maskView: layer.id }) : compile(st, { solo: layer.id });
          let img: ImageData | null = null;
          try {
            img = await doc.compositor.thumbnail(st, p, 48, `thumb-${layer.id}-${kind}`);
          } catch (e) {
            console.warn('miniatuur mislukt', e);
          }
          if (!img) {
            // tegels nog aan het laden: later opnieuw proberen
            if (alive && ++tries < 20) t = window.setTimeout(job, 300);
            return;
          }
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          c.getContext('2d')!.putImageData(img, 0, 0);
          const u = c.toDataURL();
          thumbCache.set(key, u);
          if (alive) setUrl(u);
        })
        .catch((e) => console.warn('miniatuur mislukt', e));
    };
    t = window.setTimeout(job, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key, doc]);
  return url;
}

function Thumb({ doc, layer, kind, active, onClick, ...rest }: { doc: DocSession; layer: Layer; kind: 'layer' | 'mask'; active: boolean; onClick: (e: React.MouseEvent) => void } & Pick<React.HTMLAttributes<HTMLSpanElement>, 'onContextMenu' | 'onDragStart' | 'draggable' | 'onDoubleClick'>) {
  const url = useThumb(doc, layer, kind);
  const disabled = kind === 'mask' && layer.mask && !layer.mask.enabled;
  return (
    <span className={`thumb ${active ? 'target' : ''} ${disabled ? 'disabled' : ''}`} {...rest} onClick={(e) => (e.ctrlKey || e.metaKey ? (e.stopPropagation(), thumbSelection(doc, layer, kind, e)) : onClick(e))} title={kind === 'mask' ? 'Laagmasker (Layer Mask) — Alt-klik: alleen het masker tonen, Shift-klik: aan/uit, Ctrl-klik: als selectie laden. Sleep naar een andere laag om het te verplaatsen, met Alt om te kopiëren.' : 'Laagpixels (Layer Thumbnail)'}>
      {url ? <img src={url} alt="" /> : <span className="thumb-empty" />}
      {disabled && <span className="thumb-x">✕</span>}
    </span>
  );
}

function VectorThumb({ doc, layer, active, onClick }: { doc: DocSession; layer: Layer; active: boolean; onClick: (e: React.MouseEvent) => void }) {
  const v = layer.vectorMask!, { width: w, height: h } = doc.state;
  const d = v.subpaths.map((s) => { const p = flatten(s); return p.length > 2 ? `M${p.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}Z` : ''; }).join('');
  return (
    <span className={`thumb ${active ? 'target' : ''} ${v.enabled ? '' : 'disabled'}`} onClick={onClick} title="Vectormasker (Vector Mask) — klik om het pad te tonen, Shift-klik: aan/uit">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ background: v.invert ? '#fff' : '#777' }} aria-hidden="true">
        <path d={d} fill={v.invert ? '#777' : '#fff'} fillRule="evenodd" />
      </svg>
      {!v.enabled && <span className="thumb-x">✕</span>}
    </span>
  );
}

// ---------- rijen ----------
/** Ctrl+klik op een miniatuur: als selectie laden; met Shift erbij, met Alt eraf, met beide de overlap. */
function thumbSelection(doc: DocSession, layer: Layer, kind: 'layer' | 'mask', e: React.MouseEvent) {
  const mode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
  void runTask('Selectie laden', (_p, signal) => layerToSelection(doc, layer.id, kind, mode, signal));
}

interface DragInfo {
  id: string;
  /** het masker van deze laag wordt versleept, niet de laag zelf */
  mask?: boolean;
  /** (een deel van) de laagstijl wordt versleept */
  fx?: 'all' | { k: FxKey; i: number };
}
/** lagen waarvan de lijst met effecten openstaat */
const openFx = new Set<string>();

/** over de ogen slepen: elke laag die je raakt wordt hetzelfde */
let eyes: boolean | null = null;
let dragging: DragInfo | null = null;

function Row({ doc, layer, depth, parentId, index, flat }: { doc: DocSession; layer: Layer; depth: number; parentId: string | null; index: number; /** zoekresultaat: zonder boom en zonder slepen */ flat?: boolean }) {
  const st = doc.state;
  const active = st.activeLayerId === layer.id;
  const picked = !active && !!st.selectedIds?.includes(layer.id);
  const linked = layer.kind === 'pixel' ? layer.smart?.linked : undefined;
  useUi((s) => (linked ? s.links : null));
  const link = linked ? linkState(doc, linked) : null;
  const [editing, setEditing] = useState(false);
  const [drop, setDrop] = useState<'before' | 'after' | 'into' | null>(null);
  const [fxOpen, setFxOpen] = useState(() => openFx.has(layer.id));

  // de gekozen laag blijft in beeld, ook als ze elders gekozen of net gemaakt is
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // een aanpassingslaag heeft geen pixels: schilderen gaat altijd naar haar masker
  const select = (mask: boolean) => {
    const m = (mask || layer.kind === 'adjust') && !!layer.mask;
    recordSelectLayer(doc, layer.id, m);
    doc.setUiState({ activeLayerId: layer.id, editMask: m });
  };

  const onDragOver = (e: DragEvent) => {
    if (!dragging || dragging.id === layer.id) return;
    e.preventDefault();
    if (dragging.mask) return setDrop('into');
    if (dragging.fx) return canStyle(layer) ? setDrop('into') : undefined;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = (e.clientY - r.top) / r.height;
    if (layer.kind === 'group' && f > 0.3 && f < 0.7) setDrop('into');
    else setDrop(f < 0.5 ? 'before' : 'after');
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const d = dragging;
    setDrop(null);
    if (!d) return;
    if (d.fx) return moveStyle(doc, d.id, layer.id, d.fx, e.altKey);
    if (d.mask) return moveMaskTo(doc, d.id, layer.id, e.altKey);
    // hoort de versleepte laag bij de keuze, dan gaan alle gekozen lagen mee
    const chosen = doc.selectedLayerIds(), ids = chosen.includes(d.id) ? chosen : [d.id];
    if (drop === 'into') moveLayersTo(doc, ids, layer.id, 0);
    else moveLayersTo(doc, ids, parentId, drop === 'before' ? index : index + 1);
  };

  return (
    <>
      <div
        ref={row}
        className={`layer-row ${active ? 'active' : ''} ${picked ? 'picked' : ''} ${drop ? 'drop-' + drop : ''} ${layer.visible ? '' : 'hidden-layer'}`}
        style={{ paddingLeft: 4 + depth * 16, ...(layer.label && { boxShadow: `inset 4px 0 0 ${LABELS.find((x) => x.id === layer.label)?.css}` }) }}
        draggable={!editing && !flat}
        onContextMenu={(e) => { e.preventDefault(); layerMenu(doc, layer.id, e.clientX, e.clientY); }}
        onDoubleClick={() => {
          if (canStyle(layer) && layer.kind !== 'adjust') setUi({ dialog: 'layerStyle', styleDialog: { layerId: layer.id } });
          else if (layer.kind === 'adjust') panels.show('properties');
        }}
        data-layer={layer.id}
        onDragStart={(e) => {
          if (eyes !== null) return e.preventDefault();
          dragging = { id: layer.id };
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          dragging = null;
          setDrop(null);
        }}
        onDragOver={onDragOver}
        onDragLeave={() => setDrop(null)}
        onDrop={onDrop}
        onClick={(e) => {
          // Ctrl-klik: laag erbij of eraf; Shift-klik: alles tussen de actieve laag en deze
          if ((e.ctrlKey || e.metaKey) && st.activeLayerId && st.activeLayerId !== layer.id) {
            const cur = new Set(st.selectedIds ?? []);
            if (cur.has(layer.id)) cur.delete(layer.id);
            else cur.add(layer.id);
            doc.setUiState({ selectedIds: [...cur] });
            return;
          }
          if (e.shiftKey && st.activeLayerId && st.activeLayerId !== layer.id) {
            const flat = flatList(st.layers).map((l) => l.id);
            const a = flat.indexOf(st.activeLayerId), b = flat.indexOf(layer.id);
            doc.setUiState({ selectedIds: flat.slice(Math.min(a, b), Math.max(a, b) + 1).filter((id) => id !== st.activeLayerId) });
            return;
          }
          select(false);
        }}
      >
        <button
          className="icon-btn eye"
          title={`${layer.visible ? 'Verbergen (Hide)' : 'Tonen (Show)'}. Sleep over de ogen voor meer lagen tegelijk, Alt+klik: alleen deze laag tonen`}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            if (e.button || e.altKey) return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            eyes = !layer.visible;
            window.addEventListener('pointerup', () => (eyes = null), { once: true });
            doc.setLayerProps(layer.id, { visible: eyes }, eyes ? 'Laag tonen' : 'Laag verbergen');
          }}
          onPointerEnter={() => {
            if (eyes !== null && eyes !== layer.visible) doc.setLayerProps(layer.id, { visible: eyes }, eyes ? 'Lagen tonen' : 'Lagen verbergen');
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (e.altKey) soloLayer(doc, layer.id);
            else if (!e.detail) doc.setLayerProps(layer.id, { visible: !layer.visible }, layer.visible ? 'Laag verbergen' : 'Laag tonen');
          }}
        >
          {layer.visible ? <Icon.eye size={16} /> : <Icon.eyeOff size={16} />}
        </button>
        {layer.clipped && <span className="clip-mark" title="Geknipt op de laag eronder (Clipping Mask)">↳</span>}
        {layer.kind === 'group' ? (
          <button
            className="icon-btn"
            title={layer.expanded ? 'Inklappen (Collapse)' : 'Uitklappen (Expand)'}
            onClick={(e) => {
              e.stopPropagation();
              doc.setUiState({});
              doc.setLayerProps(layer.id, { expanded: !layer.expanded } as any, layer.expanded ? 'Groep inklappen' : 'Groep uitklappen', 'expand');
            }}
          >
            {layer.expanded ? <Icon.chevronDown size={14} /> : <Icon.chevronRight size={14} />}
            {layer.artboard ? <Icon.artboard size={16} /> : layer.expanded ? <Icon.folderOpen size={16} /> : <Icon.folder size={16} />}
          </button>
        ) : layer.kind === 'adjust' ? (
          <span
            className="thumb adjust-thumb"
            title={`${ADJUST_INFO[layer.adjust.type].nl} (${ADJUST_INFO[layer.adjust.type].en}) — klik voor de instellingen`}
            onClick={(e) => {
              e.stopPropagation();
              select(true);
              panels.show('properties');
            }}
          >
            {layer.adjust.type === 'fillColor' ? <i className="fill-swatch" style={{ background: layer.adjust.color }} /> : layer.adjust.type === 'fillArt' ? <i className="fill-swatch" style={{ background: artCss(layer.adjust.colors) }} /> : <AdjustIcon type={layer.adjust.type} />}
          </span>
        ) : (
          <Thumb doc={doc} layer={layer} kind="layer" active={active && !st.editMask} onClick={(e) => { e.stopPropagation(); select(false); }} />
        )}
        {layer.mask && (
          <>
            <button
              className={`icon-btn mask-link ${layer.maskLoose ? 'loose' : ''}`}
              aria-pressed={!layer.maskLoose}
              title={layer.maskLoose ? 'Het masker is los: laag en masker verplaatsen apart. Klik om te koppelen (Link)' : 'Laag en masker bewegen samen. Klik om ze los te maken (Unlink)'}
              onClick={(e) => { e.stopPropagation(); doc.setLayerProps(layer.id, { maskLoose: layer.maskLoose ? undefined : true }, layer.maskLoose ? 'Masker koppelen' : 'Masker loskoppelen'); }}
            >
              <Icon.link size={12} />
            </button>
            <Thumb
              doc={doc}
              layer={layer}
              kind="mask"
              draggable
              onDragStart={(e) => { e.stopPropagation(); dragging = { id: layer.id, mask: true }; e.dataTransfer.effectAllowed = 'copyMove'; }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); maskMenu(doc, layer.id, e.clientX, e.clientY); }}
              onDoubleClick={(e) => { e.stopPropagation(); panels.show('properties'); }}
              active={active && st.editMask}
              onClick={(e) => {
                e.stopPropagation();
                if (e.shiftKey) {
                  doc.setUiState({ activeLayerId: layer.id });
                  doc.toggleMaskEnabled();
                } else if (e.altKey) {
                  doc.maskViewLayer = doc.maskViewLayer === layer.id ? null : layer.id;
                  select(true);
                } else select(true);
              }}
            />
          </>
        )}
        {layer.vectorMask && (
          <VectorThumb
            doc={doc}
            layer={layer}
            active={active && st.activePathId === VMASK + layer.id}
            onClick={(e) => {
              e.stopPropagation();
              doc.setUiState({ activeLayerId: layer.id, editMask: false, activePathId: VMASK + layer.id });
              if (e.shiftKey) doc.setLayerProps(layer.id, { vectorMask: { ...layer.vectorMask!, enabled: !layer.vectorMask!.enabled } }, layer.vectorMask!.enabled ? 'Vectormasker uitschakelen' : 'Vectormasker inschakelen');
            }}
          />
        )}
        {editing ? (
          <input
            className="layer-name-input"
            autoFocus
            defaultValue={layer.name}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                doc.renameLayer(layer.id, (e.target as HTMLInputElement).value);
                setEditing(false);
              } else if (e.key === 'Escape') setEditing(false);
              e.stopPropagation();
            }}
            onBlur={(e) => {
              doc.renameLayer(layer.id, e.target.value);
              setEditing(false);
            }}
          />
        ) : (
          <span className="layer-name" onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }} title="Dubbelklik om de naam te wijzigen (Rename)">
            {layer.name}
          </span>
        )}
        {layer.blend !== 'normal' && layer.blend !== 'passThrough' && <span className="badge" title="Overvloeimodus (Blend Mode)">{BLEND_GROUPS.flat().find((b) => b.id === layer.blend)?.nl}</span>}
        {layer.link && <span className="badge" title="Gekoppeld aan andere lagen (Linked): ze bewegen samen"><Icon.link size={12} /></span>}
        {layer.locks && (
          <span className="badge lock" title={`Vergrendeld (Locked): ${LOCKS.filter((k) => layer.locks![k.id]).map((k) => k.nl.toLowerCase()).join(', ')}`}>
            <Icon.lock size={12} />
          </span>
        )}
        {layer.opacity < 1 && <span className="badge">{Math.round(layer.opacity * 100)}%</span>}
        {(layer.fillOpacity ?? 1) < 1 && <span className="badge" title="Vuldekking (Fill)">vul {Math.round(layer.fillOpacity! * 100)}%</span>}
        {layer.blendIf && (
          <span className="badge" role="button" title="Overvloeien op helderheid (Blend If): klik om aan te passen" onClick={(e) => { e.stopPropagation(); setUi({ dialog: 'layerStyle', styleDialog: { layerId: layer.id, focus: 'blend' } }); }}>◐</span>
        )}
        {layer.style && (
          <button className="icon-btn fx-fold" aria-expanded={fxOpen} title={fxOpen ? 'Effecten inklappen' : 'Effecten tonen (Effects)'} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (fxOpen) openFx.delete(layer.id); else openFx.add(layer.id); setFxOpen(!fxOpen); }}>
            {fxOpen ? <Icon.chevronDown size={12} /> : <Icon.chevronRight size={12} />}
          </button>
        )}
        {layer.style && (
          <span
            className={`badge fx ${hasEffects(layer.style) ? '' : 'off'}`}
            onDoubleClick={(e) => e.stopPropagation()}
            role="button"
            title="Laagstijl (Layer Style): klik om aan te passen"
            onClick={(e) => {
              e.stopPropagation();
              setUi({ dialog: 'layerStyle', styleDialog: { layerId: layer.id } });
            }}
          >
            fx
          </span>
        )}
        {layer.kind === 'pixel' && layer.text && (
          <span className="badge smart" title="Tekstlaag (Type Layer): kies het tekstgereedschap (T) en klik op de tekst om te bewerken">T</span>
        )}
        {layer.kind === 'pixel' && layer.shape && (
          <span className="badge smart" title="Vormlaag (Shape Layer): kies een vormgereedschap (U) om kleur en lijn aan te passen">◆</span>
        )}
        {layer.kind === 'pixel' && layer.smart && !((layer.text || layer.shape) && !layer.smart.filters.length) && (
          <span className={`badge smart ${link && link !== 'ok' ? 'warn' : ''}`} onDoubleClick={(e) => { e.stopPropagation(); doc.setUiState({ activeLayerId: layer.id, editMask: false }); run('layer.editContents'); }} title={`Dubbelklik om de inhoud te bewerken. Slim object (Smart Object)${layer.smart.filters.length ? ` met ${layer.smart.filters.length} slim${layer.smart.filters.length === 1 ? '' : 'me'} filter${layer.smart.filters.length === 1 ? '' : 's'}` : ''}`}>
            {link ? LINK_NL[link] : 'Slim'}{layer.smart.filters.length ? ` · ${layer.smart.filters.length} fx` : ''}
          </span>
        )}
      </div>
      {layer.style && fxOpen && !flat && <EffectRows doc={doc} layer={layer} depth={depth} />}
      {layer.kind === 'group' && layer.expanded && !flat && layer.children.map((c, i) => <Row key={c.id} doc={doc} layer={c} depth={depth + 1} parentId={layer.id} index={i} />)}
    </>
  );
}

/** De effecten van een laag als rijen: oog, dubbelklikken om aan te passen, slepen naar een andere laag. */
function EffectRows({ doc, layer, depth }: { doc: DocSession; layer: Layer; depth: number }) {
  const style = layer.style!, pad = { paddingLeft: 34 + depth * 16 };
  const eye = (on: boolean, what: string, flip: () => void) => (
    <button className="icon-btn eye" title={on ? `${what} verbergen (Hide)` : `${what} tonen (Show)`} aria-label={on ? `${what} verbergen` : `${what} tonen`} onClick={flip}>{on ? <Icon.eye size={13} /> : <Icon.eyeOff size={13} />}</button>
  );
  const drag = (fx: DragInfo['fx']) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => { e.stopPropagation(); dragging = { id: layer.id, fx }; e.dataTransfer.effectAllowed = 'copyMove' as const; },
    onDragEnd: () => { dragging = null; },
  });
  const edit = (focus?: FxKey, i = 0) => setUi({ dialog: 'layerStyle', styleDialog: { layerId: layer.id, focus, i } });
  const tip = 'Dubbelklik om aan te passen. Sleep naar een andere laag om te verplaatsen, met Alt om te kopiëren.';
  return (
    <div className={`fx-rows ${layer.visible ? '' : 'hidden-layer'}`} data-fx-of={layer.id}>
      <div className="fx-row" style={pad} title={`Alle effecten samen (Effects). ${tip}`} {...drag('all')} onDoubleClick={() => edit()} onContextMenu={(e) => { e.preventDefault(); layerMenu(doc, layer.id, e.clientX, e.clientY); }}>
        {eye(!style.off, 'Effecten', () => doc.setLayerProps(layer.id, { style: { ...style, off: style.off ? undefined : true } }, style.off ? 'Effecten tonen' : 'Effecten verbergen'))}
        <span>Effecten</span>
      </div>
      {FX_LIST.flatMap(({ id, nl, en }) => fxList(style, id).map((f, i) => (
        <div key={id + i} className={`fx-row one ${style.off || !f.enabled ? 'off' : ''}`} style={pad} title={`${en}. ${tip}`} {...drag({ k: id, i })} onDoubleClick={() => edit(id, i)}>
          {eye(f.enabled, nl, () => doc.setLayerProps(layer.id, { style: putFx(style, id, i, { ...f, enabled: !f.enabled }) }, f.enabled ? 'Effect verbergen' : 'Effect tonen'))}
          <span>{nl}{i ? ` ${i + 1}` : ''}</span>
        </div>
      )))}
    </div>
  );
}

const LINK_NL = { ok: 'Gekoppeld', changed: 'Gewijzigd', missing: 'Ontbreekt' };

const LOCKS: { id: keyof Locks; nl: string; en: string; icon: keyof typeof Icon }[] = [
  { id: 'alpha', nl: 'Transparante pixels', en: 'Lock Transparent Pixels', icon: 'lockAlpha' },
  { id: 'pixels', nl: 'Pixels', en: 'Lock Image Pixels', icon: 'brush' },
  { id: 'position', nl: 'Positie', en: 'Lock Position', icon: 'move' },
  { id: 'all', nl: 'Alles', en: 'Lock All', icon: 'lock' },
];

const KINDS: { id: string; nl: string; test: (l: Layer) => boolean }[] = [
  { id: 'pixel', nl: 'Pixellagen', test: (l) => l.kind === 'pixel' && !l.smart },
  { id: 'adjust', nl: 'Aanpassingslagen', test: (l) => l.kind === 'adjust' && !isFill(l.adjust) },
  { id: 'fill', nl: 'Vullagen', test: (l) => l.kind === 'adjust' && isFill(l.adjust) },
  { id: 'text', nl: 'Tekst', test: (l) => l.kind === 'pixel' && !!l.text },
  { id: 'shape', nl: 'Vormen', test: (l) => l.kind === 'pixel' && !!l.shape },
  { id: 'smart', nl: 'Slimme objecten', test: (l) => l.kind === 'pixel' && !!l.smart && !l.text && !l.shape },
  { id: 'linked', nl: 'Gekoppelde objecten', test: (l) => l.kind === 'pixel' && !!l.smart?.linked },
  { id: 'group', nl: 'Groepen', test: (l) => l.kind === 'group' && !l.artboard },
  { id: 'board', nl: 'Tekengebieden', test: (l) => l.kind === 'group' && !!l.artboard },
  { id: 'mask', nl: 'Met masker', test: (l) => !!l.mask || !!l.vectorMask },
  { id: 'blendIf', nl: 'Met beperkt bereik (Blend If)', test: (l) => !!l.blendIf },
  { id: 'style', nl: 'Met laagstijl', test: (l) => !!l.style },
  { id: 'hidden', nl: 'Verborgen', test: (l) => !l.visible },
  { id: 'locked', nl: 'Vergrendeld', test: (l) => !!l.locks },
];

/** Waar een laag in de boom zit, met alle lagen erin (ook in ingeklapte groepen). */
function places(ls: Layer[], parentId: string | null = null): { layer: Layer; parentId: string | null; index: number }[] {
  return ls.flatMap((layer, index) => [{ layer, parentId, index }, ...(layer.kind === 'group' ? places(layer.children, layer.id) : [])]);
}

export function LayersPanel() {
  const filter = useUi((s) => s.layerFilter);
  const [search, setSearch] = useState(false);
  // een filter dat nog aanstaat blijft zichtbaar, anders lijken er lagen te ontbreken
  const searching = search || !!filter.text || !!filter.kind;
  const doc = useActiveDoc();
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const st = doc.state;
  const l = doc.activeLayer;
  const fill = (v: number) => l && doc.setLayerProps(l.id, { fillOpacity: v < 100 ? Math.max(0, v) / 100 : undefined }, 'Vuldekking', 'fill:' + l.id);
  const text = filter.text.trim().toLowerCase();
  const kind = KINDS.find((k) => k.id === filter.kind);
  const found = text || kind ? places(st.layers).filter((p) => (!text || p.layer.name.toLowerCase().includes(text)) && (!kind || kind.test(p.layer))) : null;
  return (
    <div className="layers-panel">
      <div className="layer-controls">
        <select
          title="Overvloeimodus (Blend Mode)"
          value={l?.blend ?? 'normal'}
          disabled={!l}
          onChange={(e) => l && doc.setLayerProps(l.id, { blend: e.target.value as any }, 'Overvloeimodus')}
        >
          {l?.kind === 'group' && <option value="passThrough">Doorlaten</option>}
          {BLEND_GROUPS.map((g, i) => (
            <optgroup key={i} label="──────────">
              {g.map((b) => (
                <option key={b.id} value={b.id} title={b.en}>
                  {b.nl}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <label className="opacity" style={fillVars(0, 100, (l?.opacity ?? 1) * 100)} title="Dekking (Opacity). Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => l && doc.setLayerProps(l.id, { opacity: 1 }, 'Dekking', 'opacity:' + l.id))}>
          <span>Dekking</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round((l?.opacity ?? 1) * 100)}
            disabled={!l}
            onChange={(e) => l && doc.setLayerProps(l.id, { opacity: Number(e.target.value) / 100 }, 'Dekking', 'opacity:' + l.id)}
          />
          <input
            type="number"
            min={0}
            max={100}
            value={Math.round((l?.opacity ?? 1) * 100)}
            disabled={!l}
            onChange={(e) => l && doc.setLayerProps(l.id, { opacity: Math.max(0, Math.min(100, Number(e.target.value))) / 100 }, 'Dekking', 'opacity:' + l.id)}
          />
          %
        </label>
        <button className={`icon-btn ${searching ? 'active' : ''}`} aria-expanded={searching} title="Lagen zoeken en filteren (Filter Layers)" onClick={() => { if (searching) setUi({ layerFilter: { text: '', kind: '' } }); setSearch(!searching); }}>
          <Icon.search size={16} />
        </button>
      </div>
      <div className="layer-locks" role="group" aria-label="Vergrendelen">
        {LOCKS.map((k) => {
          const I = Icon[k.icon], on = !!l?.locks?.[k.id];
          return (
            <button key={k.id} className={`icon-btn ${on ? 'active' : ''}`} aria-pressed={on} disabled={!l} title={`${k.nl} vergrendelen (${k.en})`} onClick={() => doc.toggleLock(k.id)}>
              <I size={14} />
            </button>
          );
        })}
        <span className="grow" />
        <label className="opacity" style={fillVars(0, 100, (l?.fillOpacity ?? 1) * 100)} title="Vuldekking (Fill): alleen de laag zelf, de laagstijl blijft staan. Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => l && fill(100))}>
          <span>Vulling</span>
          <input type="range" min={0} max={100} value={Math.round((l?.fillOpacity ?? 1) * 100)} disabled={!l || (l.kind === 'group' && !!l.artboard)} onChange={(e) => fill(Number(e.target.value))} />
          <input type="number" min={0} max={100} value={Math.round((l?.fillOpacity ?? 1) * 100)} disabled={!l || (l.kind === 'group' && !!l.artboard)} onChange={(e) => fill(Number(e.target.value))} />
          %
        </label>
      </div>
      {searching && (
        <div className="layer-search">
          <input type="search" autoFocus aria-label="Laag zoeken" placeholder="Laag zoeken" title="Zoeken op naam (Filter by Name)" value={filter.text} onChange={(e) => setUi({ layerFilter: { ...filter, text: e.target.value } })} />
          <select aria-label="Soort laag" title="Filteren op soort (Filter by Kind)" value={filter.kind} onChange={(e) => setUi({ layerFilter: { ...filter, kind: e.target.value } })}>
            <option value="">Alle soorten</option>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.nl}</option>)}
          </select>
        </div>
      )}
      {doc.maskViewLayer && (
        <div className="notice">
          Je ziet alleen het laagmasker.{' '}
          <button className="link" onClick={() => { doc.maskViewLayer = null; doc.emit(); }}>Terug naar de foto</button>
        </div>
      )}
      <div className="layer-list">
        {found
          ? found.map((f) => <Row key={f.layer.id} doc={doc} layer={f.layer} depth={0} parentId={f.parentId} index={f.index} flat />)
          : st.layers.map((layer, i) => <Row key={layer.id} doc={doc} layer={layer} depth={0} parentId={null} index={i} />)}
        {found && !found.length && (
          <div className="notice">
            Geen lagen gevonden.{' '}
            <button className="link" onClick={() => setUi({ layerFilter: { text: '', kind: '' } })}>Alle lagen tonen</button>
          </div>
        )}
      </div>
      <div className="layer-buttons">
        <button className="icon-btn" title="Uitknipmasker maken/opheffen (Clipping Mask)" onClick={() => run('layer.clip')}><Icon.clip /></button>
        <button className="icon-btn" title="Laagmasker toevoegen (Add Layer Mask) — Alt: alles verbergen" onClick={(e) => run(e.altKey ? 'layer.addMaskHide' : 'layer.addMask')}><Icon.mask /></button>
        <AdjustMenu />
        <button className="icon-btn" title="Nieuwe groep (New Group)" onClick={() => run('layer.group')}><Icon.group /></button>
        <button className="icon-btn" title="Nieuwe laag (New Layer)" onClick={() => run('layer.new')}><Icon.plus /></button>
        <button className="icon-btn" title="Laag verwijderen (Delete Layer)" onClick={() => run('layer.delete')}><Icon.trash /></button>
      </div>
    </div>
  );
}

const ADJUST_ORDER: (AdjustType | '-')[] = [...FILL_TYPES, '-', ...ADJUST_MENU];

/** Knop met een lijstje: nieuwe aanpassingslaag kiezen. */
function AdjustMenu() {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<{ right: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span className="adjust-menu-wrap">
      <button ref={btn} className="icon-btn" title="Nieuwe aanpassings- of vullaag (New Fill or Adjustment Layer)" onClick={() => {
        const r = btn.current!.getBoundingClientRect();
        setOpen(open ? null : { right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 4 });
      }} onPointerDown={(e) => e.stopPropagation()}>
        <AdjustIcon type="hsl" />
      </button>
      {/* los van het paneel, dat anders een stuk van de lijst afsnijdt */}
      {open && createPortal(
        <div className="adjust-menu" style={open} role="menu" onPointerDown={(e) => e.stopPropagation()}>
          {ADJUST_ORDER.map((t, i) => (t === '-' ? <hr key={i} /> :
            <button
              key={t}
              role="menuitem"
              title={ADJUST_INFO[t].en}
              onClick={() => {
                setOpen(null);
                run('adjust.' + t);
              }}
            >
              <AdjustIcon type={t} size={16} />
              <span>{ADJUST_INFO[t].nl}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}
