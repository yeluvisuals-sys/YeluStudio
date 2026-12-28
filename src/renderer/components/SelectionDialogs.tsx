// Vensters om een selectie te wijzigen, met voorvertoning in het beeld:
// Doezelen/Uitbreiden/Inkrimpen/Rand/Vloeiend, Rand verfijnen en Kleurbereik.
// De vensters liggen naast het beeld (geen donkere achtergrond), zodat je het resultaat ziet.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { activeDoc, runTask, setUi, ui, useUi } from '../app/store';
import { resetOn, fillVars } from '../panels/NumSlider';
import type { DocSession } from '../doc/session';
import type { Selection } from '../../core/document';
import { SELECT_MODES, type SelectMode } from '../../core/selection';
import { convertColor, rgbToHex } from '../../core/color';
import {
  MODIFY, REFINE_DEFAULTS, colorRangeSelection, combine, maskFromSelection, modifiedSelection, pixelAt, refineSource, refinedSelection, samplePixels,
  focusSelection, rangeSelection, type RefineParams, type RefineSource,
} from '../doc/selectionOps';
import { commitDefringe, defringe, fringeSource } from '../doc/retouchOps';
import { RANGES, TONE_EDGE, focusMap, type FocusMap, type RangeKind } from '../../core/rangeMask';
import { Icon } from './icons';
import { FreqSepDialog } from './FreqSepDialog';
import { FilterDialog } from './FilterDialog';
import { LayerStyleDialog } from './LayerStyleDialog';
import { ScaleStyleDialog } from './ScaleStyleDialog';
import { selectionToPath } from '../doc/paths';
import { isPenToolId } from './penTool';

/** Waar versleepte vensters stonden, zolang de app open is. */
const places = new Map<string, [number, number]>();

/** open zwevende vensters, het bovenste laatst */
const openFloats: object[] = [];

export function Floating({ title, en, children, onClose, extra, className = '', place }: { title: string; en: string; children: ReactNode; onClose: () => void; /** knoppen naast het kruisje */ extra?: ReactNode; className?: string; /** onthoudt onder deze naam waar het venster stond */ place?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<[number, number] | null>(() => (place && places.get(place)) || null);
  // het venster blijft altijd aan zijn titelbalk te grijpen, ook als het beeld kleiner wordt
  const keep = (x: number, y: number): [number, number] => [Math.max(80 - (ref.current?.offsetWidth ?? 300), Math.min(window.innerWidth - 80, x)), Math.max(0, Math.min(window.innerHeight - 44, y))];
  const drag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button || (e.target as HTMLElement).closest('button, input, select, label')) return;
    const r = ref.current!.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const p = keep(m.clientX - dx, m.clientY - dy);
      if (place) places.set(place, p);
      setPos(p);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  // onClose is bij elke wijziging een nieuwe functie: alleen bij het openen de focus zetten, anders springt de cursor weg tijdens het typen
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('input, textarea, button.primary')?.focus();
    const me = {};
    openFloats.push(me);
    const key = (e: KeyboardEvent) => {
      // alleen het bovenste venster sluit; in een naamvakje sluit Escape eerst dat vakje
      if (e.key === 'Escape' && openFloats[openFloats.length - 1] === me && !(e.target as HTMLElement | null)?.closest?.('[data-esc]')) {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      openFloats.splice(openFloats.indexOf(me), 1);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  return (
    <div className={`modal floating ${className}`} ref={ref} role="dialog" aria-label={title} style={pos ? { left: pos[0], top: pos[1], right: 'auto' } : undefined}>
      <header title={`${en}. Sleep hier om het venster te verplaatsen`} onPointerDown={drag}>
        <h2>{title}</h2>
        {extra}
        <button className="icon-btn" onClick={onClose} title="Sluiten (Close)">
          <Icon.close size={16} />
        </button>
      </header>
      {children}
    </div>
  );
}

export function Slider({ label, en, value, def, min, max, step = 1, unit, onChange }: { label: string; en: string; value: number; def: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="slider" style={fillVars(min, max, value)} title={`${label} (${en}). Dubbelklik om terug te zetten.`} onDoubleClick={resetOn(() => onChange(def))}>
      <span className="slider-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
        }}
      />
      <span className="unit">{unit}</span>
    </label>
  );
}

/**
 * Rekent een voorlopige selectie uit telkens de instellingen veranderen (met een korte pauze),
 * en toont die in het beeld. Oude berekeningen worden afgebroken.
 */
function usePreview(doc: DocSession | null, compute: ((signal: AbortSignal) => Promise<Selection | null>) | null, deps: unknown[]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ ctl: AbortController; done: Promise<boolean> } | null>(null);
  useEffect(() => {
    if (!doc || !compute) return;
    last.current?.ctl.abort();
    const ctl = new AbortController();
    let resolve!: (ok: boolean) => void;
    const done = new Promise<boolean>((r) => (resolve = r));
    last.current = { ctl, done };
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const sel = await compute(ctl.signal);
        if (ctl.signal.aborted) return resolve(false);
        doc.previewSelection(sel);
        setError(null);
        resolve(true);
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e?.message ?? String(e));
        resolve(false);
      } finally {
        if (last.current?.ctl === ctl) setBusy(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctl.abort();
      resolve(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  /** wacht tot de laatste voorvertoning klaar is; false als die mislukte */
  const settle = () => last.current?.done ?? Promise.resolve(true);
  return { busy, error, settle };
}

function closeDialog(doc: DocSession | null) {
  if (doc) {
    doc.previewSelection(undefined);
    doc.selectionView = false;
    doc.emit();
  }
  setUi({ dialog: null, pickHandler: null });
}

async function apply(doc: DocSession, settle: () => Promise<boolean>, label: string, after?: () => Promise<void>) {
  const ok = await runTask(label, async () => {
    if (!(await settle())) throw new Error('de berekening is niet gelukt');
    doc.commitPreview(label);
    if (after) await after();
    return true;
  }, false);
  doc.selectionView = false;
  setUi({ dialog: null, pickHandler: null });
  if (!ok) doc.previewSelection(undefined);
}

// ---------- doezelen, uitbreiden, inkrimpen, rand, vloeiend ----------

export function ModifyDialog() {
  const doc = activeDoc();
  const kind = useUi((s) => s.modifyKind);
  const m = MODIFY[kind];
  const [base] = useState(() => doc?.history.current.selection ?? null);
  const [radius, setRadius] = useState(m.def);
  const { busy, error, settle } = usePreview(doc, base ? (signal) => modifiedSelection(doc!, base, kind, radius, signal) : null, [radius, kind]);
  if (!doc || !base) return null;
  const close = () => closeDialog(doc);
  return (
    <Floating title={`Selectie: ${m.nl.toLowerCase()}`} en={m.en} onClose={close}>
      <div className="form">
        <Slider label={m.unit} en={kind === 'feather' ? 'Feather Radius' : kind === 'border' ? 'Width' : kind === 'smooth' ? 'Sample Radius' : `${m.en} By`} value={radius} def={m.def} min={kind === 'feather' ? 0.1 : 1} max={m.max} step={kind === 'feather' ? 0.1 : 1} unit="px" onChange={setRadius} />
        <p className="hint">{busy ? 'Voorvertoning wordt berekend…' : error ? `Niet gelukt: ${error}` : 'De mieren tonen het resultaat.'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={() => apply(doc, settle, `Selectie ${m.nl.toLowerCase()}`)}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

// ---------- rand verfijnen ----------

export function RefineDialog() {
  const doc = activeDoc();
  const [src, setSrc] = useState<RefineSource | null>(null);
  const [p, setP] = useState<RefineParams>(REFINE_DEFAULTS);
  const [view, setView] = useState<'ants' | 'mask'>('mask');
  const [output, setOutput] = useState<'selection' | 'mask'>('selection');
  const [clean, setClean] = useState(false);
  const set = (patch: Partial<RefineParams>) => setP({ ...p, ...patch });
  useEffect(() => {
    if (!doc) return;
    const base = doc.history.current.selection;
    if (!base) return closeDialog(doc);
    runTask('Rand verfijnen voorbereiden', (pr, signal) => refineSource(doc, base, pr, signal)).then((s) => {
      if (s) setSrc(s);
      else closeDialog(doc);
    });
  }, []);
  useEffect(() => {
    if (!doc) return;
    doc.selectionView = view === 'mask';
    doc.emit();
  }, [view]);
  const { busy, error, settle } = usePreview(doc, src ? (signal) => refinedSelection(doc!, src, p, signal) : null, [src, p]);
  if (!doc) return null;
  const close = () => closeDialog(doc);
  const layer = doc.activeLayer;
  const canMask = !!layer && !layer.mask;
  return (
    <Floating title="Rand verfijnen" en="Refine Edge" onClose={close}>
      <div className="form">
        <div className="seg-row" title="Weergave (View Mode)">
          <span>Weergave</span>
          <div className="seg">
            <button className={view === 'mask' ? 'active' : ''} onClick={() => setView('mask')} title="Zwart-wit: wit is geselecteerd (Black & White)">Zwart-wit</button>
            <button className={view === 'ants' ? 'active' : ''} onClick={() => setView('ants')} title="Foto met mieren (Marching Ants)">Foto</button>
          </div>
        </div>
        <Slider label="Straal" en="Radius" value={p.radius} def={REFINE_DEFAULTS.radius} min={1} max={250} unit="px" onChange={(v) => set({ radius: v })} />
        <Slider label="Vloeiend" en="Smooth" value={p.smooth} def={REFINE_DEFAULTS.smooth} min={0} max={100} unit="" onChange={(v) => set({ smooth: v })} />
        <Slider label="Doezelen" en="Feather" value={p.feather} def={REFINE_DEFAULTS.feather} min={0} max={250} step={0.5} unit="px" onChange={(v) => set({ feather: v })} />
        <Slider label="Contrast" en="Contrast" value={p.contrast} def={REFINE_DEFAULTS.contrast} min={0} max={100} unit="%" onChange={(v) => set({ contrast: v })} />
        <Slider label="Rand verschuiven" en="Shift Edge" value={p.shift} def={REFINE_DEFAULTS.shift} min={-100} max={100} unit="%" onChange={(v) => set({ shift: v })} />
        <label title="Uitvoer naar (Output To)">
          Uitvoer naar
          <select value={output} onChange={(e) => setOutput(e.target.value as 'selection' | 'mask')}>
            <option value="selection">Selectie</option>
            <option value="mask" disabled={!canMask}>Laagmasker{canMask ? '' : ' (laag heeft al een masker)'}</option>
          </select>
        </label>
        <label className="check" title="De gloed van de oude achtergrond langs de rand weghalen (Decontaminate Colors). Kan alleen bij uitvoer naar een laagmasker.">
          <input type="checkbox" checked={clean && output === 'mask' && canMask} disabled={!canMask || output !== 'mask'} onChange={(e) => setClean(e.target.checked)} /> Kleurranden wegwerken
        </label>
        <p className="hint">
          {!src ? 'Foto wordt voorbereid…' : busy ? 'Voorvertoning wordt berekend…' : error ? `Niet gelukt: ${error}` : 'De straal bepaalt hoe ver rond de rand naar fijne details (haar, takken) wordt gezocht.'}
        </p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={() => apply(doc, settle, 'Rand verfijnen', output === 'mask' && canMask ? async () => {
            await maskFromSelection(doc, false);
            if (!clean) return;
            doc.setUiState({ editMask: false });
            await runTask('Kleurranden wegwerken', async (_, signal) => {
              const s = await fringeSource(doc, signal);
              commitDefringe(doc, s.layerId, await defringe(doc, s, { width: Math.min(100, Math.max(2, Math.round(p.radius / 2))), amount: 1, matte: 'none' }, signal));
            });
          } : undefined)}>
            Toepassen
          </button>
        </footer>
      </div>
    </Floating>
  );
}

// ---------- kleurbereik ----------

export function ColorRangeDialog() {
  const doc = activeDoc();
  const [src, setSrc] = useState<Uint16Array | null>(null);
  const [colors, setColors] = useState<[number, number, number][]>([]);
  const [fuzz, setFuzz] = useState(40);
  const [mode, setMode] = useState<SelectMode>('replace');
  const [base] = useState(() => doc?.history.current.selection ?? null);
  useEffect(() => {
    if (!doc) return;
    runTask('Kleurbereik voorbereiden', (pr, signal) => samplePixels(doc, true, pr, signal)).then((s) => {
      if (s) setSrc(s);
      else closeDialog(doc);
    });
    return () => setUi({ pickHandler: null });
  }, []);
  useEffect(() => {
    if (!doc || !src) return;
    const st = doc.history.current;
    setUi({
      pickHandler: (x, y, e) => {
        if (x < 0 || y < 0 || x >= st.width || y >= st.height) return;
        const c = pixelAt(doc, src, x, y);
        setColors((cur) => {
          if (e.altKey) {
            if (!cur.length) return cur;
            let bi = 0, bd = Infinity;
            cur.forEach((k, i) => {
              const dd = Math.max(Math.abs(k[0] - c[0]), Math.abs(k[1] - c[1]), Math.abs(k[2] - c[2]));
              if (dd < bd) { bd = dd; bi = i; }
            });
            return cur.filter((_, i) => i !== bi);
          }
          return e.shiftKey ? [...cur, c] : [c];
        });
      },
    });
  }, [src]);
  // kleuren uit de foto, of een vaste groep (rood, hooglichten, huid…)
  const [kind, setKind] = useState<RangeKind | 'sampled'>('sampled');
  const [edge, setEdge] = useState(190);
  const { busy, error, settle } = usePreview(
    doc,
    src
      ? async (signal) => {
          const sel = kind !== 'sampled' ? await rangeSelection(doc!, src, kind, fuzz, edge, signal) : colors.length ? await colorRangeSelection(doc!, src, colors, fuzz, signal) : null;
          return mode === 'replace' ? sel : combine(doc!, base, sel, mode);
        }
      : null,
    [src, colors, fuzz, mode, kind, edge],
  );
  if (!doc) return null;
  const close = () => closeDialog(doc);
  const space = doc.state.space;
  return (
    <Floating title="Kleurbereik" en="Color Range" onClose={close}>
      <div className="form">
        <label title="Select">
          Kies
          <select
            value={kind}
            onChange={(e) => {
              const k = e.target.value as RangeKind | 'sampled';
              setKind(k);
              if (k !== 'sampled') setEdge(TONE_EDGE[k] ?? 0);
            }}
          >
            <option value="sampled" title="Sampled Colors">Kleuren uit de foto</option>
            {RANGES.map((r) => <option key={r.id} value={r.id} title={r.en}>{r.nl}</option>)}
          </select>
        </label>
        {kind === 'sampled' && <p className="hint">Klik in de foto op de kleur die je wilt selecteren. Shift+klik: kleur toevoegen, Alt+klik: kleur weghalen.</p>}
        {kind !== 'sampled' && TONE_EDGE[kind] !== undefined && <Slider label={kind === 'midtones' ? 'Vanaf' : 'Grens'} en="Range" value={edge} def={TONE_EDGE[kind]!} min={0} max={kind === 'midtones' ? 125 : 255} unit="" onChange={setEdge} />}
        {kind === 'sampled' && (
        <div className="swatches" aria-label="Gekozen kleuren">
          {colors.length === 0 && <span className="hint">Nog geen kleur gekozen.</span>}
          {colors.map((c, i) => (
            <button
              key={i}
              className="swatch"
              style={{ background: rgbToHex(convertColor(c, space, 'srgb')) }}
              title="Klik om deze kleur weg te halen"
              onClick={() => setColors(colors.filter((_, j) => j !== i))}
            />
          ))}
        </div>
        )}
        <Slider label={kind === 'sampled' ? 'Overeenkomst' : 'Zachtheid'} en="Fuzziness" value={fuzz} def={40} min={0} max={200} unit="" onChange={setFuzz} />
        <label title="Selectiemodus (Selection Mode)">
          Met huidige selectie
          <select value={mode} onChange={(e) => setMode(e.target.value as SelectMode)} disabled={!base}>
            {SELECT_MODES.map((m) => <option key={m.id} value={m.id}>{m.nl}</option>)}
          </select>
        </label>
        <p className="hint">{!src ? 'Foto wordt voorbereid…' : busy ? 'Voorvertoning wordt berekend…' : error ? `Niet gelukt: ${error}` : ''}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button
            className="primary"
            disabled={!src || (kind === 'sampled' && !colors.length)}
            onClick={() => {
              apply(doc, settle, 'Kleurbereik');
            }}
          >
            Toepassen
          </button>
        </footer>
      </div>
    </Floating>
  );
}

function FocusDialog() {
  const doc = activeDoc();
  const [src, setSrc] = useState<{ px: Uint16Array; map: FocusMap } | null>(null);
  const [limit, setLimit] = useState(50);
  const [fill, setFill] = useState(true);
  const [mode, setMode] = useState<SelectMode>('replace');
  const [base] = useState(() => doc?.history.current.selection ?? null);
  useEffect(() => {
    if (!doc) return;
    runTask('Scherpte meten', async (pr, signal) => {
      const px = await samplePixels(doc, true, pr, signal);
      return { px, map: focusMap(px, doc.state.width, doc.state.height) };
    }).then((s) => {
      if (!s) return closeDialog(doc);
      setLimit(Math.round(s.map.auto * 100));
      setSrc(s);
    });
  }, []);
  const { busy, error, settle } = usePreview(
    doc,
    src ? async (signal) => {
      const sel = await focusSelection(doc!, src.px, src.map, limit / 100, fill, signal);
      return mode === 'replace' ? sel : combine(doc!, base, sel, mode);
    } : null,
    [src, limit, fill, mode],
  );
  if (!doc) return null;
  const auto = src ? Math.round(src.map.auto * 100) : 50;
  return (
    <Floating title="Scherpe delen selecteren" en="Focus Area" onClose={() => closeDialog(doc)}>
      <div className="form">
        <p className="hint">Selecteert wat scherp in beeld is. Dat werkt het best bij een duidelijk onscherpe achtergrond.</p>
        <Slider label="Grens" en="In-Focus Range: lager neemt meer mee, hoger is strenger" value={limit} def={auto} min={2} max={98} unit="" onChange={setLimit} />
        <label className="check" title="Ook gladde stukken (lak, huid, glas) die helemaal door scherpe delen omringd zijn">
          <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> Gladde stukken binnenin meenemen
        </label>
        <label title="Selectiemodus (Selection Mode)">
          Met huidige selectie
          <select value={mode} onChange={(e) => setMode(e.target.value as SelectMode)} disabled={!base}>
            {SELECT_MODES.map((m) => <option key={m.id} value={m.id}>{m.nl}</option>)}
          </select>
        </label>
        <p className="hint">{!src ? 'Scherpte wordt gemeten…' : busy ? 'Voorvertoning wordt berekend…' : error ? `Niet gelukt: ${error}` : ''}</p>
        <footer>
          <button type="button" onClick={() => closeDialog(doc)}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={() => apply(doc, settle, 'Scherpe delen selecteren')}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

export function SelectionDialogs() {
  const d = useUi((s) => s.dialog);
  // bij wisselen van document: venster sluiten
  const active = useUi((s) => s.activeId);
  const opened = useRef(active);
  useEffect(() => {
    if (opened.current !== active && (d === 'selModify' || d === 'refineEdge' || d === 'colorRange' || d === 'focusArea' || d === 'freqSep' || d === 'makePath' || d === 'layerStyle' || d === 'scaleStyle')) setUi({ dialog: null, pickHandler: null });
    opened.current = active;
  }, [active]);
  if (d === 'selModify') return <ModifyDialog key={ui().modifyKind} />;
  if (d === 'refineEdge') return <RefineDialog />;
  if (d === 'colorRange') return <ColorRangeDialog />;
  if (d === 'focusArea') return <FocusDialog />;
  if (d === 'freqSep') return <FreqSepDialog />;
  if (d === 'filter') return <FilterDialog />;
  if (d === 'layerStyle') return <LayerStyleDialog />;
  if (d === 'scaleStyle') return <ScaleStyleDialog />;
  if (d === 'makePath') return <MakePathDialog />;
  return null;
}

// ---------- pad maken van selectie ----------

export function MakePathDialog() {
  const doc = activeDoc();
  const [tol, setTol] = useState(2);
  if (!doc) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    setUi({ dialog: null });
    const p = await runTask('Pad maken van selectie', (_pr, signal) => selectionToPath(doc, tol, signal));
    if (p) {
      doc.setPaths([...doc.paths, p], p.id, 'Pad maken van selectie');
      const tool = ui().tool;
      if (!isPenToolId(tool)) setUi({ tool: 'direct', toolInGroup: { ...ui().toolInGroup, pathsel: 'direct' } });
    }
  };
  return (
    <Floating title="Pad maken van selectie" en="Make Work Path" onClose={close}>
      <div className="form">
        <Slider label="Tolerantie" en="Tolerance" value={tol} def={2} min={0.5} max={10} step={0.5} unit="px" onChange={setTol} />
        <p className="hint">Kleiner = nauwkeuriger maar meer punten. De rand ligt waar de selectie voor de helft geselecteerd is.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
