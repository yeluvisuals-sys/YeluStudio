import { cm, measure } from '../../core/measure';
import { evalSum } from '../../core/sum';
import { pxPer, UNIT_NAMES, type Unit } from '../../core/units';
import { choose } from '../app/store';
import { largest } from '../../core/crop';
import { cropDocument } from '../doc/cropOps';
import { NOTE_COLORS } from '../doc/marks';
import { sourceEntry } from '../doc/historyBrush';
import { createPortal } from 'react-dom';
import { isSplit, plainStops, type GradientDef } from '../../core/gradient';
import { DEFAULT_STOPS, GRADIENT_GROUPS } from '../doc/gradientPresets';
import { GradientEditor, gradientBg } from './GradientEditor';
import { Icon } from './icons';
import { ACTION_BY_ID } from '../../core/keymap';
import { useRef, useState } from 'react';
// Optiebalk boven het canvas: instellingen van het gekozen gereedschap.
import { useUi, setUi, ui, activeDoc, panels, BRUSH_KEY, isBrushTool, type GradientStop } from '../app/store';
import { resetOn, fillVars } from '../panels/NumSlider';
import { run } from '../app/actions';
import { definePattern } from '../app/library';
import { PatternGrid } from '../panels/AdjustEditors';
import { SampleSelect } from '../panels/ClonePanel';
import { BLEND_TOOLS, tipTool } from '../app/brushes';
import { BlendSelect } from './BlendSelect';
import { ToolPresets } from './ToolPresets';
import type { PatternRef } from '../../core/adjust';
import { BrushThumb } from '../panels/BrushesPanel';
import type { BrushSettings } from '../gpu/brush';
import { GRADIENT_TYPES, type GradientType } from '../gpu/maskops';
import { SELECT_MODES } from '../../core/selection';
import { SELECTION_TOOLS, TOOL_BY_ID } from '../app/tools';
import { isPenToolId } from './penTool';
import { WARP_STYLES, type WarpStyle } from '../../core/warps';
import { PlaneController } from './perspectiveTool';
import { activeTransform, cancelTransform, commitTransform } from './transformTool';
import { cancelTextEdit, commitTextEdit } from './textTool';
import { useText } from './useText';
import { FontPicker } from './FontPicker';
import { CUSTOM_SHAPES, updateShapeLayer } from '../doc/shapeOps';
import { SHAPE_TOOLS } from '../app/tools';
import type { ShapeStyle } from '../../core/document';
import { runTask } from '../app/store';

const MODE_ICON: Record<string, string> = { replace: '▭', add: '+', subtract: '−', intersect: '∩' };

/** beginwaarden van alle gereedschappen, om naar terug te zetten */
const START = useUi.getInitialState();
const pct = (v: number) => Math.round(v * 100);

function SelectOptions() {
  const tool = useUi((s) => s.tool);
  const sel = useUi((s) => s.select);
  const wand = useUi((s) => s.wand);
  const setWand = (p: Partial<typeof wand>) => setUi({ wand: { ...wand, ...p } });
  const mag = useUi((s) => s.magnetic);
  const setMag = (p: Partial<typeof mag>) => setUi({ magnetic: { ...mag, ...p } });
  const qs = useUi((s) => s.quickSel);
  const mq = useUi((s) => s.marquee);
  const hint: Record<string, string> = {
    marquee: 'Sleep een rechthoek. Shift tijdens het slepen: vierkant. Alt: vanuit het midden.',
    ellipse: 'Sleep een ovaal. Shift tijdens het slepen: cirkel. Alt: vanuit het midden.',
    circle: 'Sleep een cirkel. Alt: vanuit het midden.',
    lasso: 'Teken vrij rond het onderwerp; loslaten sluit de selectie.',
    polylasso: 'Klik punt per punt. Dubbelklik of klik op het eerste punt om te sluiten. Backspace: laatste punt weg, Esc: stoppen.',
    maglasso: 'Klik om te beginnen en volg de rand: de lijn kleeft vanzelf aan randen. Klik om een punt vast te zetten. Dubbelklik, Enter of klik op het eerste punt om te sluiten. Backspace: laatste punt weg, Esc: stoppen.',
    quicksel: 'Schilder over wat je wilt selecteren: de selectie groeit tot aan de randen. Nog eens schilderen voegt toe, Alt trekt af. [ en ]: penseelgrootte.',
    objsel: 'Klik op een auto, raam, persoon of meubel: de AI selecteert het (lokaal). Nog een klik verfijnt: klik op een stuk dat erbij moet, Alt+klik op een stuk dat er niet bij hoort. Shift+klik: nog een object erbij. De eerste klik op een foto duurt een paar seconden.',
    wand: 'Klik op een kleur. Shift+klik: toevoegen, Alt+klik: aftrekken.',
  };
  return (
    <div className="options-bar">
      <span className="opt-title">{TOOL_BY_ID[tool].nl}</span>
      <div className="seg" role="group" aria-label="Selectiemodus">
        {SELECT_MODES.map((m) => (
          <button key={m.id} className={sel.mode === m.id ? 'active' : ''} title={`${m.nl} (${m.en})`} onClick={() => setUi({ select: { ...sel, mode: m.id } })}>
            {MODE_ICON[m.id]}
          </button>
        ))}
      </div>
      {(tool === 'marquee' || tool === 'ellipse') && (
        <>
          <label className="opt" title="Vorm van het kader (Style)">
            <span>Kader</span>
            <select value={mq.mode} onChange={(e) => {
              const mode = e.target.value as typeof mq.mode;
              setUi({ marquee: mode === 'size' ? { mode, w: 1920, h: 1080 } : mode === 'ratio' ? { mode, w: 3, h: 2 } : { ...mq, mode } });
            }}>
              <option value="free">vrij</option>
              <option value="ratio">vaste verhouding</option>
              <option value="size">vaste grootte</option>
            </select>
          </label>
          {mq.mode !== 'free' && (
            <>
              <Field label="B" en="Width" value={mq.w} unit={mq.mode === 'size' ? 'px' : ''} digits={2} onCommit={(w) => w > 0 && setUi({ marquee: { ...mq, w } })} />
              <button title="Breedte en hoogte wisselen (Swap)" onClick={() => setUi({ marquee: { ...mq, w: mq.h, h: mq.w } })}>⇄</button>
              <Field label="H" en="Height" value={mq.h} unit={mq.mode === 'size' ? 'px' : ''} digits={2} onCommit={(h) => h > 0 && setUi({ marquee: { ...mq, h } })} />
            </>
          )}
        </>
      )}
      {tool === 'maglasso' ? (
        <>
          <Num label="Breedte" en="Width" value={mag.width} def={START.magnetic.width} min={1} max={256} unit="px" onChange={(v) => setMag({ width: v })} />
          <Num label="Contrast" en="Contrast" value={mag.contrast} def={START.magnetic.contrast} min={1} max={100} unit="%" onChange={(v) => setMag({ contrast: v })} />
          <Num label="Frequentie" en="Frequency" value={mag.frequency} def={START.magnetic.frequency} min={0} max={100} unit="" onChange={(v) => setMag({ frequency: v })} />
          <label className="opt" title="Vloeiende randen (Anti-alias)">
            <input type="checkbox" checked={sel.antiAlias} onChange={(e) => setUi({ select: { ...sel, antiAlias: e.target.checked } })} />
            <span>Vloeiende randen</span>
          </label>
        </>
      ) : tool === 'quicksel' ? (
        <Num label="Grootte" en="Size" value={qs.size} def={START.quickSel.size} min={1} max={1000} unit="px" onChange={(v) => setUi({ quickSel: { size: v } })} />
      ) : tool === 'wand' ? (
        <>
          <Num label="Tolerantie" en="Tolerance" value={wand.tolerance} def={START.wand.tolerance} min={0} max={255} unit="" onChange={(v) => setWand({ tolerance: v })} />
          <label className="opt" title="Vloeiende randen (Anti-alias)">
            <input type="checkbox" checked={wand.antiAlias} onChange={(e) => setWand({ antiAlias: e.target.checked })} />
            <span>Vloeiende randen</span>
          </label>
          <label className="opt" title="Aaneengesloten (Contiguous)">
            <input type="checkbox" checked={wand.contiguous} onChange={(e) => setWand({ contiguous: e.target.checked })} />
            <span>Aaneengesloten</span>
          </label>
          <label className="opt" title="Alle lagen bemonsteren (Sample All Layers)">
            <input type="checkbox" checked={wand.allLayers} onChange={(e) => setWand({ allLayers: e.target.checked })} />
            <span>Alle lagen</span>
          </label>
        </>
      ) : (
        <label className="opt" title="Vloeiende randen (Anti-alias)">
          <input type="checkbox" checked={sel.antiAlias} onChange={(e) => setUi({ select: { ...sel, antiAlias: e.target.checked } })} />
          <span>Vloeiende randen</span>
        </label>
      )}
      <span className="opt-note">{hint[tool]}</span>
    </div>
  );
}

const GRADIENT_LABELS: Record<GradientType, [string, string]> = {
  linear: ['Lineair', 'Linear Gradient'],
  radial: ['Radiaal', 'Radial Gradient'],
  angle: ['Hoek', 'Angle Gradient'],
  reflected: ['Gespiegeld', 'Reflected Gradient'],
  diamond: ['Ruit', 'Diamond Gradient'],
};

/** Balk met kleurpunten: klik op de balk = punt toevoegen, slepen = verschuiven, dubbelklik = verwijderen. */
export function StopsEditor({ stops, onChange }: { stops: GradientStop[]; onChange: (s: GradientStop[]) => void }) {
  const own = useUi((s) => s.gradients);
  const [sel, setSel] = useState(0);
  const [edit, setEdit] = useState<GradientStop[] | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const at = (x: number) => { const r = bar.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)); };
  // staan kleur en dekking los van elkaar, dan toont de balk alleen de kleurpunten; de rest zit in Bewerken
  const split = isSplit(stops), shown = stops.map((s, i) => ({ s, i })).filter((x) => x.s.k !== 'o');
  const at0 = shown.find((x) => x.i === sel) ?? shown[0], cur = at0?.s;
  const upd = (i: number, p: Partial<GradientStop>) => onChange(stops.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const all = [...GRADIENT_GROUPS.map((g) => ({ nl: g.nl, list: g.list })), ...(own.length ? [{ nl: 'Eigen verlopen', list: own as GradientDef[] }] : [])];
  return (
    <>
      <label className="opt" title="Voorinstelling (Gradient Preset)">
        <select value="" aria-label="Voorinstelling" onChange={(e) => { const [g, i] = e.target.value.split('.').map(Number), p = all[g]?.list[i]; if (p) { onChange(p.smooth ? plainStops(p.stops, 8, p.smooth) : p.stops); setSel(0); } }}>
          <option value="">Voorinstelling…</option>
          {all.map((g, k) => <optgroup key={k} label={g.nl}>{g.list.map((p, i) => <option key={i} value={`${k}.${i}`}>{p.name}</option>)}</optgroup>)}
        </select>
      </label>
      <div
        ref={bar}
        className="grad-bar"
        title="Kleurpunten (Color Stops): klik om toe te voegen, sleep om te verschuiven, dubbelklik om te verwijderen"
        style={{ background: gradientBg(stops) }}
        onPointerDown={(e) => {
          if (e.target !== bar.current) return;
          const pos = at(e.clientX);
          onChange([...stops, { pos, hex: cur?.hex ?? '#ffffff', alpha: 1, ...(split ? { k: 'c' as const } : {}) }]);
          setSel(stops.length);
        }}
      >
        {shown.map(({ s, i }) => (
          <span
            key={i}
            className={'grad-stop' + (i === at0?.i ? ' active' : '')}
            style={{ left: `${s.pos * 100}%`, background: s.hex }}
            onPointerDown={(e) => {
              e.stopPropagation();
              setSel(i);
              const el = e.currentTarget;
              el.setPointerCapture(e.pointerId);
              const mv = (ev: PointerEvent) => upd(i, { pos: at(ev.clientX) });
              el.addEventListener('pointermove', mv);
              el.addEventListener('pointerup', () => el.removeEventListener('pointermove', mv), { once: true });
            }}
            onDoubleClick={() => { if (shown.length > 2) { onChange(stops.filter((_, k) => k !== i)); setSel(0); } }}
          />
        ))}
      </div>
      {cur && (
        <>
          <input type="color" title="Kleur van het punt (Stop Color)" value={cur.hex} onChange={(e) => upd(at0.i, { hex: e.target.value })} />
          {!split && <Num label="Dekking punt" en="Stop Opacity" value={Math.round(cur.alpha * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => upd(at0.i, { alpha: v / 100 })} />}
        </>
      )}
      <button type="button" title="Verloopeditor (Gradient Editor)" onClick={() => setEdit(stops)}>Bewerken…</button>
      {edit && createPortal(<GradientEditor value={{ name: 'Eigen verloop', stops: edit }} onChange={(g) => onChange(g.smooth ? plainStops(g.stops, 8, g.smooth) : g.stops)} onClose={(ok) => { if (!ok) onChange(edit); setEdit(null); }} />, document.body)}
    </>
  );
}

function GradientOptions() {
  const g = useUi((s) => s.gradient);
  const set = (p: Partial<typeof g>) => setUi({ gradient: { ...g, ...p } });
  return (
    <div className="options-bar">
      <span className="opt-title">Verloop</span>
      <label className="opt" title="Kleuren (Gradient Colors)">
        <span>Kleuren</span>
        <select value={g.colors} onChange={(e) => set({ colors: e.target.value as typeof g.colors })}>
          <option value="fgbg">Voorgrond naar achtergrond</option>
          <option value="fgtrans">Voorgrond naar transparant</option>
          <option value="bw">Zwart naar wit</option>
          <option value="custom">Eigen kleuren…</option>
        </select>
      </label>
      {g.colors === 'custom' && <StopsEditor stops={g.stops ?? DEFAULT_STOPS} onChange={(stops) => set({ stops })} />}
      <div className="seg" role="group" aria-label="Soort verloop">
        {GRADIENT_TYPES.map((t) => (
          <button key={t} className={g.type === t ? 'active' : ''} title={`${GRADIENT_LABELS[t][0]} (${GRADIENT_LABELS[t][1]})`} onClick={() => set({ type: t })}>
            {GRADIENT_LABELS[t][0]}
          </button>
        ))}
      </div>
      <BlendSelect value={g.blend} onChange={(blend) => set({ blend })} />
      <Num label="Dekking" en="Opacity" value={Math.round(g.opacity * 100)} def={pct(START.gradient.opacity)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
      <label className="opt" title="Omkeren (Reverse)">
        <input type="checkbox" checked={g.reverse} onChange={(e) => set({ reverse: e.target.checked })} />
        <span>Omkeren</span>
      </label>
      <label className="opt" title="Ruis tegen strepen bij 8-bit export (Dither)">
        <input type="checkbox" checked={g.dither} onChange={(e) => set({ dither: e.target.checked })} />
        <span>Ruis tegen strepen</span>
      </label>
      <button type="button" title="Zijde, golven, vloeibaar, gloed en meer, met of zonder ruis (Gradients)" onClick={() => panels.show('gradients')}>Kant-en-klare verlopen…</button>
      <span className="opt-note">Sleep van begin naar eind. Shift: in stappen van 45°.</span>
    </div>
  );
}

function BucketOptions() {
  const b = useUi((s) => s.bucket);
  const set = (p: Partial<typeof b>) => setUi({ bucket: { ...b, ...p } });
  return (
    <div className="options-bar">
      <span className="opt-title">Emmer</span>
      <label className="opt" title="Waarmee gevuld wordt (Set Source for Fill Area)">
        <span>Vullen met</span>
        <select value={b.fill} onChange={(e) => set({ fill: e.target.value as typeof b.fill })}>
          <option value="fg">Voorgrondkleur</option>
          <option value="pattern">Patroon</option>
        </select>
      </label>
      {b.fill === 'pattern' && <PatternButton cur={b.pattern} onPick={(pattern) => set({ pattern })} />}
      <BlendSelect value={b.blend} onChange={(blend) => set({ blend })} />
      <Num label="Tolerantie" en="Tolerance" value={b.tolerance} def={START.bucket.tolerance} min={0} max={255} unit="" onChange={(v) => set({ tolerance: v })} />
      <Num label="Dekking" en="Opacity" value={Math.round(b.opacity * 100)} def={pct(START.bucket.opacity)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
      <label className="opt" title="Vloeiende randen (Anti-alias)">
        <input type="checkbox" checked={b.antiAlias} onChange={(e) => set({ antiAlias: e.target.checked })} />
        <span>Vloeiende randen</span>
      </label>
      <label className="opt" title="Aaneengesloten (Contiguous)">
        <input type="checkbox" checked={b.contiguous} onChange={(e) => set({ contiguous: e.target.checked })} />
        <span>Aaneengesloten</span>
      </label>
      <label className="opt" title="Alle lagen bemonsteren (Sample All Layers)">
        <input type="checkbox" checked={b.allLayers} onChange={(e) => set({ allLayers: e.target.checked })} />
        <span>Alle lagen</span>
      </label>
      <span className="opt-note">Klik om gelijkaardige kleuren te vullen.</span>
    </div>
  );
}

const PEN_HINT: Record<string, string> = {
  pen: 'Klik: hoekpunt, slepen: vloeiend punt, klik op het eerste punt: sluiten. Op een lijn klikken voegt een punt toe, op een punt klikken haalt het weg. Alt: punt omzetten, Ctrl: punten verslepen, Enter: stoppen.',
  freepen: 'Teken vrij: de lijn wordt een pad met zo weinig mogelijk punten. Eindig bij het begin om te sluiten.',
  curvpen: 'Klik punt per punt: de lijn loopt vloeiend door elk punt. Alt+klik: hoekpunt. Klik op een punt: hoek ↔ vloeiend, slepen: verplaatsen. Klik op het eerste punt om te sluiten, Enter: stoppen.',
  addanchor: 'Klik op een lijn van het pad om er een ankerpunt bij te zetten.',
  delanchor: 'Klik op een ankerpunt om het weg te halen.',
  convert: 'Klik op een punt: hoekpunt ↔ vloeiend. Sleep vanaf een punt: nieuwe handgrepen. Sleep een handgreep: los van de andere.',
  pathsel: 'Klik op een pad om het hele (sub)pad te kiezen en te verslepen. Shift+klik: meer kiezen. Delete: weg.',
  direct: 'Sleep punten, lijnen of handgrepen. Shift+klik: meer punten kiezen, Alt+sleep een handgreep: los van de andere. Delete: punt weg.',
};

function RetouchMoveOptions() {
  const tool = useUi((s) => s.tool);
  const p = useUi((s) => s.patch);
  const m = useUi((s) => s.caMove);
  const r = useUi((s) => s.redEye);
  if (tool === 'redeye') {
    return (
      <div className="options-bar">
        <span className="opt-title">Rode ogen</span>
        <Num label="Pupilgrootte" en="Pupil Size" value={r.pupil} def={START.redEye.pupil} min={1} max={100} unit="%" onChange={(v) => setUi({ redEye: { ...r, pupil: v } })} />
        <Num label="Verduisteren" en="Darken Amount" value={r.darken} def={START.redEye.darken} min={1} max={100} unit="%" onChange={(v) => setUi({ redEye: { ...r, darken: v } })} />
        <span className="opt-note">Klik op een rode pupil. Werkt op de actieve laag.</span>
      </div>
    );
  }
  if (tool === 'patch') {
    return (
      <div className="options-bar">
        <span className="opt-title">Patch</span>
        <div className="seg" role="group" aria-label="Patchmodus">
          <button className={p.mode === 'source' ? 'active' : ''} title="Bron (Source): de selectie wordt vervangen door de plek waar je ze heen sleept" onClick={() => setUi({ patch: { mode: 'source' } })}>Bron</button>
          <button className={p.mode === 'destination' ? 'active' : ''} title="Doel (Destination): de selectie wordt gekopieerd naar de plek waar je ze heen sleept" onClick={() => setUi({ patch: { mode: 'destination' } })}>Doel</button>
        </div>
        <span className="opt-note">Omcirkel wat je wilt herstellen, sleep de selectie dan naar een gave plek. Kleur en licht passen zich aan.</span>
      </div>
    );
  }
  return (
    <div className="options-bar">
      <span className="opt-title">Inhoudbewust verplaatsen</span>
      <div className="seg" role="group" aria-label="Modus">
        <button className={m.mode === 'move' ? 'active' : ''} title="Verplaatsen (Move): de oude plek wordt opgevuld" onClick={() => setUi({ caMove: { ...m, mode: 'move' } })}>Verplaatsen</button>
        <button className={m.mode === 'extend' ? 'active' : ''} title="Uitbreiden (Extend): de oude plek blijft staan, er komt een kopie bij" onClick={() => setUi({ caMove: { ...m, mode: 'extend' } })}>Uitbreiden</button>
      </div>
      <label className="opt" title="Randen aanpassen aan de nieuwe omgeving (Color Adaptation)">
        <input type="checkbox" checked={m.adapt} onChange={(e) => setUi({ caMove: { ...m, adapt: e.target.checked } })} />
        <span>Kleur aanpassen</span>
      </label>
      <span className="opt-note">Omcirkel een voorwerp en sleep het naar een nieuwe plek.</span>
    </div>
  );
}

function MagicEraserOptions() {
  const m = useUi((s) => s.magicEraser);
  const set = (p: Partial<typeof m>) => setUi({ magicEraser: { ...m, ...p } });
  return (
    <div className="options-bar">
      <span className="opt-title">Tovergum</span>
      <Num label="Tolerantie" en="Tolerance" value={m.tolerance} def={START.magicEraser.tolerance} min={0} max={255} unit="" onChange={(v) => set({ tolerance: v })} />
      <label className="opt" title="Vloeiende randen (Anti-alias)">
        <input type="checkbox" checked={m.antiAlias} onChange={(e) => set({ antiAlias: e.target.checked })} />
        <span>Vloeiende randen</span>
      </label>
      <label className="opt" title="Aaneengesloten (Contiguous)">
        <input type="checkbox" checked={m.contiguous} onChange={(e) => set({ contiguous: e.target.checked })} />
        <span>Aaneengesloten</span>
      </label>
      <label className="opt" title="Alle lagen bemonsteren (Sample All Layers)">
        <input type="checkbox" checked={m.allLayers} onChange={(e) => set({ allLayers: e.target.checked })} />
        <span>Alle lagen</span>
      </label>
      <span className="opt-note">Klik op een kleur om die (en gelijkaardige kleuren) doorzichtig te maken.</span>
    </div>
  );
}

function Num({ label, en, value, def, min, max, unit, onChange }: { label: string; en: string; value: number; def: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="opt" style={fillVars(min, max, value)} title={`${label} (${en}). Dubbelklik om terug te zetten.`} onDoubleClick={resetOn(() => onChange(def))}>
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input
        type="number"
        min={min}
        max={max}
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

/** Getal dat pas bij Enter of bij het verlaten van het veld wordt toegepast. */
function Field({ label, en, value, unit, digits = 1, onCommit }: { label: string; en: string; value: number; unit: string; digits?: number; onCommit: (v: number) => void }) {
  const shown = Number(value.toFixed(digits));
  const apply = (el: HTMLInputElement) => {
    const v = evalSum(el.value);
    if (v !== null && v !== shown) onCommit(v);
    else el.value = String(shown);
  };
  return (
    <label className="opt" title={`${label} (${en})`}>
      <span>{label}</span>
      <input
        key={shown}
        type="text"
        inputMode="decimal"
        className="opt-num"
        defaultValue={String(shown)}
        onBlur={(e) => apply(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            apply(e.currentTarget);
            e.stopPropagation();
          }
        }}
      />
      <span className="unit">{unit}</span>
    </label>
  );
}

function ShapeOptions() {
  const tool = useUi((s) => s.tool);
  const style = useUi((s) => s.shapeStyle);
  const fg = useUi((s) => s.fg);
  useUi((s) => s.rev);
  const doc = activeDoc();
  const al = doc?.activeLayer;
  // de gekozen laag aanpassen als ze dezelfde soort vorm is als het gereedschap
  const layer = al && al.kind === 'pixel' && al.shape && (al.shape.kind === SHAPE_TOOLS[tool] || al.shape.kind === 'path') ? al : null;
  const kind = layer?.shape!.kind ?? SHAPE_TOOLS[tool]!;
  const cur: ShapeStyle = layer ? layer.shape! : { ...style, fill: style.fill === null ? null : style.fillFromFg ? fg : style.fill };
  const set = (patch: Partial<ShapeStyle>) => {
    const extra = 'fill' in patch && patch.fill ? { fillFromFg: false } : {};
    setUi({ shapeStyle: { ...ui().shapeStyle, ...patch, ...extra } });
    if (layer && doc) {
      const id = layer.id, info = { ...layer.shape!, ...patch };
      void runTask('Vorm aanpassen', () => updateShapeLayer(doc, id, info), false);
    }
  };
  const isLine = kind === 'line';
  return (
    <div className="options-bar">
      <span className="opt-title">{layer ? `${layer.name}` : TOOL_BY_ID[tool]?.nl}</span>
      <label className="opt" title={isLine ? 'Kleur van de lijn (Line Color)' : 'Vulling (Fill)'}>
        {!isLine && <input type="checkbox" checked={cur.fill !== null} onChange={(e) => set({ fill: e.currentTarget.checked ? (cur.fill ?? fg) : null })} />}
        <span>{isLine ? 'Kleur' : 'Vulling'}</span>
        <input type="color" value={cur.fill ?? fg} disabled={!isLine && cur.fill === null} onChange={(e) => set({ fill: e.currentTarget.value })} />
      </label>
      {!isLine && (
        <label className="opt" title="Omlijning (Stroke)">
          <input type="checkbox" checked={cur.stroke !== null} onChange={(e) => set({ stroke: e.currentTarget.checked ? (cur.stroke ?? '#000000') : null })} />
          <span>Omlijning</span>
          <input type="color" value={cur.stroke ?? '#000000'} disabled={cur.stroke === null} onChange={(e) => set({ stroke: e.currentTarget.value })} />
        </label>
      )}
      <Field label={isLine ? 'Dikte' : 'Lijndikte'} en={isLine ? 'Weight' : 'Stroke Width'} value={cur.strokeWidth} unit="px" digits={1} onCommit={(v) => v >= 0 && v <= 2000 && set({ strokeWidth: v })} />
      {kind === 'rect' && <Field label="Hoeken" en="Corner Radius" value={cur.radius} unit="px" digits={0} onCommit={(v) => v >= 0 && set({ radius: v })} />}
      {kind === 'polygon' && (
        <>
          <Field label="Hoeken" en="Number of Sides" value={cur.sides} unit="" digits={0} onCommit={(v) => v >= 3 && v <= 100 && set({ sides: Math.round(v) })} />
          <label className="opt" title="Ster (Star)">
            <input type="checkbox" checked={cur.star} onChange={(e) => set({ star: e.currentTarget.checked })} />
            <span>Ster</span>
          </label>
          {cur.star && <Field label="Inspringen" en="Indent Sides By" value={cur.starDepth * 100} unit="%" digits={0} onCommit={(v) => v >= 5 && v <= 95 && set({ starDepth: v / 100 })} />}
        </>
      )}
      {kind === 'custom' && (
        <label className="opt" title="Vorm (Shape)">
          <span>Vorm</span>
          <select value={cur.custom} onChange={(e) => set({ custom: e.currentTarget.value })}>
            {CUSTOM_SHAPES.map((c) => (
              <option key={c.id} value={c.id} title={c.en}>
                {c.nl}
              </option>
            ))}
          </select>
        </label>
      )}
      {isLine && (
        <label className="opt" title="Pijlpunt aan het eind (Arrowhead)">
          <input type="checkbox" checked={cur.arrow} onChange={(e) => set({ arrow: e.currentTarget.checked })} />
          <span>Pijlpunt</span>
        </label>
      )}
      <span className="opt-note">{layer ? 'Wijzigingen gelden voor de gekozen vormlaag. Verplaatsen, schalen en draaien: Ctrl+T.' : 'Sleep om te tekenen. Shift: gelijke zijden (lijn per 45°), Alt: vanuit het midden.'}</span>
    </div>
  );
}

function TextOptions() {
  const tool = useUi((s) => s.tool);
  const { te, layer, part, cur, set } = useText();
  const unit = useUi((s) => s.textUnit), per = pxPer(unit, activeDoc()?.state.ppi ?? 300);
  return (
    <div className="options-bar">
      <span className="opt-title">{TOOL_BY_ID[tool]?.nl ?? 'Tekst'}</span>
      {te && (
        <>
          <span className="opt-done">
            <button className="primary" title="Toepassen (Commit) — Ctrl+Enter" onClick={() => void commitTextEdit()}>
              ✓ Toepassen
            </button>
            <button title="Annuleren (Cancel) — Esc" onClick={() => cancelTextEdit()}>
              ✕ Annuleren
            </button>
          </span>
        </>
      )}
      <label className="opt" title="Lettertype (Font Family)">
        <span>Lettertype</span>
        <FontPicker
          value={cur.font}
          onPick={(font) => {
            set({ font });
            // meteen verder kunnen typen
            if (te) setTimeout(() => document.querySelector<HTMLElement>('.text-box')?.focus(), 0);
          }}
        />
      </label>
      <button className={cur.bold ? 'active' : ''} title="Vet (Bold)" style={{ fontWeight: 700 }} onClick={() => set({ bold: !cur.bold })}>
        B
      </button>
      <button className={cur.italic ? 'active' : ''} title="Cursief (Italic)" style={{ fontStyle: 'italic' }} onClick={() => set({ italic: !cur.italic })}>
        I
      </button>
      <Field label="Grootte" en="Font Size" value={cur.size / per} unit="" digits={unit === 'px' ? 0 : 1} onCommit={(v) => v * per >= 1 && v * per <= 5000 && set({ size: v * per })} />
      <select className="unit-pick" aria-label="Eenheid van de tekstgrootte" title="Eenheid van de tekstgrootte (Type Units)" value={unit} onChange={(e) => choose({ textUnit: e.target.value as Unit })}>
        {(['px', 'pt', 'mm'] as const).map((u) => <option key={u} value={u} title={UNIT_NAMES[u][1]}>{u}</option>)}
      </select>
      {!cur.vertical && (
        <div className="seg" role="group" aria-label="Uitlijning">
          {(cur.box ? (['left', 'center', 'right', 'justify'] as const) : (['left', 'center', 'right'] as const)).map((a) => (
            <button key={a} className={cur.align === a ? 'active' : ''} title={a === 'left' ? 'Links uitlijnen (Left Align Text)' : a === 'center' ? 'Centreren (Center Text)' : a === 'right' ? 'Rechts uitlijnen (Right Align Text)' : 'Uitvullen (Justify)'} onClick={() => set({ align: a })}>
              {a === 'left' ? '⯇≡' : a === 'center' ? '≡' : a === 'right' ? '≡⯈' : '☰'}
            </button>
          ))}
        </div>
      )}
      <Field label="Regelafstand" en="Leading" value={cur.leading * 100} unit="%" digits={0} onCommit={(v) => v >= 50 && v <= 400 && set({ leading: v / 100 })} />
      <Field label="Spatiëring" en="Tracking" value={cur.tracking} unit="px" digits={0} onCommit={(v) => set({ tracking: v })} />
      <label className="opt" title="Tekstkleur (Text Color)">
        <span>Kleur</span>
        <input type="color" value={cur.color} onChange={(e) => set({ color: e.currentTarget.value })} />
      </label>
      {cur.box !== undefined && (
        <Field label="Vakbreedte" en="Text Box Width" value={cur.box} unit="px" digits={0} onCommit={(v) => v >= 8 && set({ box: v })} />
      )}
      {cur.path && (
        <>
          <Field label="Begin op pad" en="Path start" value={cur.path.start} unit="px" digits={0} onCommit={(v) => set({ path: { ...cur.path!, start: v } })} />
          <button className={cur.path.flip ? 'active' : ''} title="Tekst aan de andere kant van het pad (Flip text on path)" onClick={() => set({ path: { ...cur.path!, flip: !cur.path!.flip } })}>⇅ Andere kant</button>
        </>
      )}
      {layer && !cur.box && !cur.path && (
        <button title="Horizontaal/verticaal omzetten (Toggle Text Orientation)" onClick={() => set({ vertical: !layer.text!.vertical })}>
          ⇄ Richting
        </button>
      )}
      {te ? (
        !cur.path && <span className="opt-note">{part ? 'Opmaak geldt voor de geselecteerde tekst.' : 'Selecteer een woord om alleen dat op te maken.'}</span>
      ) : (
        <span className="opt-note">{layer ? 'Klik op de tekst om ze te bewerken. Meer opmaak: paneel Eigenschappen.' : 'Klik in de foto en typ, sleep een kader voor een tekstvak of klik op een pad. Klik op bestaande tekst om ze te bewerken. Verplaatsen en schalen: Ctrl+T.'}</span>
      )}
    </div>
  );
}

const ALIGN_BTN: [string, keyof typeof Icon][] = [
  ['align.left', 'alignLeft'], ['align.centerH', 'alignCenterH'], ['align.right', 'alignRight'],
  ['align.top', 'alignTop'], ['align.centerV', 'alignCenterV'], ['align.bottom', 'alignBottom'],
  ['distribute.gapsH', 'distH'], ['distribute.gapsV', 'distV'],
];

function PerspectiveOptions({ c, info }: { c: PlaneController; info: { phase: 'layout' | 'warp'; n: number } }) {
  const warp = info.phase === 'warp';
  return (
    <div className="options-bar">
      <span className="opt-title">Vervormen in perspectief</span>
      <div className="seg">
        <button className={warp ? '' : 'active'} title="Vlakken tekenen op muren en gevels (Layout)" onClick={() => c.setPhase('layout')}>1. Vlakken</button>
        <button className={warp ? 'active' : ''} disabled={!info.n} title="De hoeken verslepen (Warp)" onClick={() => c.setPhase('warp')}>2. Vervormen</button>
      </div>
      {warp ? (
        <>
          <button title="Bijna verticale randen helemaal recht zetten (Automatically straighten near vertical lines)" onClick={() => c.straighten('v')}>Verticaal recht</button>
          <button title="Bijna horizontale randen helemaal recht zetten (Automatically level near horizontal lines)" onClick={() => c.straighten('h')}>Horizontaal recht</button>
          <button title="Beide tegelijk (Automatically warp to horizontal and vertical)" onClick={() => { c.straighten('v'); c.straighten('h'); }}>Allebei</button>
          <button title="Alle hoeken terug naar waar ze lagen (Reset)" onClick={() => c.reset()}>Terugzetten</button>
        </>
      ) : (
        <button disabled={!info.n} title="Het laatst aangeraakte vlak wissen (Delete)" onClick={() => c.erase()}>Vlak wissen</button>
      )}
      <span className="opt-note">{warp ? 'Sleep de hoeken. Shift+klik op een rand zet die rand recht.' : info.n ? 'Zet de hoeken op de gevel. Sleep vanaf een rand om er een vlak aan vast te maken.' : 'Sleep een vlak over een muur of gevel.'}</span>
      <span className="opt-done">
        <button className="primary" title={warp ? 'Toepassen (Commit), Enter' : 'Naar het vervormen, Enter'} disabled={!info.n} onClick={() => c.confirm() || void commitTransform()}>{warp ? '✓ Toepassen' : 'Verder'}</button>
        <button title="Annuleren (Cancel), Esc" onClick={() => cancelTransform()}>✕ Annuleren</button>
      </span>
    </div>
  );
}

function TransformOptions() {
  const x = useUi((s) => s.xform)!;
  const c = activeTransform();
  if (!c) return null;
  const set = (n: Parameters<typeof c.setNumbers>[0]) => c.setNumbers(n);
  if (x.planes && c instanceof PlaneController) return <PerspectiveOptions c={c} info={x.planes} />;
  const wp = x.preset;
  return (
    <div className="options-bar">
      <span className="opt-title">{c.src.selectionOnly ? 'Selectie transformeren' : x.warp ? 'Verdraaien' : c.src.many ? 'Samen transformeren' : 'Vrije transformatie'}</span>
      {!x.warp && (
        <>
          <Field label="X" en="Reference point X" value={x.x} unit="px" digits={0} onCommit={(v) => set({ x: v })} />
          <Field label="Y" en="Reference point Y" value={x.y} unit="px" digits={0} onCommit={(v) => set({ y: v })} />
          <Field label="B" en="Width" value={x.w} unit="%" onCommit={(v) => set({ w: v })} />
          <Field label="H" en="Height" value={x.h} unit="%" onCommit={(v) => set({ h: v })} />
          <Field label="Hoek" en="Rotate" value={x.angle} unit="°" onCommit={(v) => set({ angle: v })} />
        </>
      )}
      {!x.warp && (
        <>
          <button title="Horizontaal spiegelen (Flip Horizontal)" onClick={() => c.flip('h')}>⇋</button>
          <button title="Verticaal spiegelen (Flip Vertical)" onClick={() => c.flip('v')}>⇵</button>
          <button title="90° rechtsom draaien (Rotate 90° Clockwise)" onClick={() => c.rotate(90)}>↻ 90°</button>
          <button className={x.pivot ? 'active' : ''} aria-pressed={!!x.pivot} title="Eigen draaipunt (Reference Point): sleep het blauwe punt in de foto, of kies hiernaast een hoek. Draaien, spiegelen en schalen met Alt gebeurt rond dat punt." onClick={() => c.setPivot(x.pivot ? null : [0.5, 0.5])}>Draaipunt</button>
          {x.pivot && (
            <span className="pivot-grid" role="group" aria-label="Draaipunt kiezen">
              {[0, 0.5, 1].map((t) => [0, 0.5, 1].map((s) => <button key={`${s},${t}`} className={x.pivot![0] === s && x.pivot![1] === t ? 'on' : ''} aria-label={`${['links', 'midden', 'rechts'][s * 2]} ${['boven', 'midden', 'onder'][t * 2]}`} title={`${['Links', 'Midden', 'Rechts'][s * 2]} ${['boven', 'midden', 'onder'][t * 2]}`} onClick={() => c.setPivot([s, t])} />))}
            </span>
          )}
        </>
      )}
      <button className={x.warp ? 'active' : ''} disabled={!!c.src.many} title="Wisselen tussen vrije transformatie en verdraaien (Switch between free transform and warp modes)" onClick={() => c.toggleWarp()}>
        Verdraaien
      </button>
      {x.warp && (
        <>
          <label className="opt" title="Vaste vervorming (Warp preset). Daarna kun je nog zelf aan de punten slepen.">
            <span>Vorm</span>
            <select value={wp?.style ?? ''} onChange={(e) => c.setPreset(e.target.value ? { bend: 0.5, h: 0, v: 0, vertical: false, ...wp, style: e.target.value as WarpStyle } : null)}>
              <option value="" title="Custom">Zelf slepen</option>
              {WARP_STYLES.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}
            </select>
          </label>
          {wp && (
            <>
              <Num label="Buiging" en="Bend" value={Math.round(wp.bend * 100)} def={50} min={-100} max={100} unit="%" onChange={(v) => c.setPreset({ ...wp, bend: v / 100 })} />
              <Num label="Breedte" en="Horizontal Distortion: links of rechts groter" value={Math.round(wp.h * 100)} def={0} min={-100} max={100} unit="%" onChange={(v) => c.setPreset({ ...wp, h: v / 100 })} />
              <Num label="Hoogte" en="Vertical Distortion: boven of onder groter" value={Math.round(wp.v * 100)} def={0} min={-100} max={100} unit="%" onChange={(v) => c.setPreset({ ...wp, v: v / 100 })} />
              <button className={wp.vertical ? 'active' : ''} title="De buiging van boven naar onder laten lopen (Change the warp orientation)" onClick={() => c.setPreset({ ...wp, vertical: !wp.vertical })}>Rechtop</button>
            </>
          )}
        </>
      )}
      <label className="opt" title="Interpolatie (Interpolation)">
        <span>Interpolatie</span>
        <select
          style={{ width: 130 }}
          value={x.interp}
          onChange={(e) => {
            c.interp = e.target.value;
            setUi({ xform: c.info() });
          }}
        >
          <option value="nearest" title="Nearest Neighbor">Naaste buur (harde randen)</option>
          <option value="bilinear" title="Bilinear">Bilineair</option>
          <option value="bicubic" title="Bicubic">Bicubisch (vloeiend)</option>
        </select>
      </label>
      <span className="opt-note">{x.warp ? 'Sleep aan de punten, of pak het beeld ergens vast.' : 'Shift = vrij schalen · Alt = vanuit het midden · Ctrl = vervormen · Ctrl+Alt+Shift = perspectief'}</span>
      <span className="opt-done">
        <button className="primary" title="Transformatie toepassen (Commit Transform), Enter" onClick={() => void commitTransform()}>✓ Toepassen</button>
        <button title="Transformatie annuleren (Cancel Transform), Esc" onClick={() => cancelTransform()}>✕ Annuleren</button>
      </span>
    </div>
  );
}

/** Patroon kiezen in een uitklapper onder de optiebalk. */
function PatternButton({ cur, onPick }: { cur: PatternRef; onPick: (p: PatternRef) => void }) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  return (
    <>
      <button className={open ? 'active' : ''} title="Patroon (Pattern)" onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect())}>{cur.name} ▾</button>
      {open && (
        <div className="opt-pop" style={{ left: open.left, top: open.bottom + 4 }} role="dialog" aria-label="Patroon kiezen">
          <PatternGrid cur={cur} onPick={(pattern) => { onPick(pattern); setOpen(null); }} />
          <button onClick={() => { const d = activeDoc(); if (d) void runTask('Patroon maken', async () => { onPick(await definePattern(d)); setOpen(null); }); }}>Nieuw uit selectie of foto</button>
        </div>
      )}
    </>
  );
}

function PatternStampOptions() {
  const p = useUi((s) => s.patternStamp);
  const set = (v: Partial<typeof p>) => setUi({ patternStamp: { ...p, ...v } });
  return (
    <>
      <PatternButton cur={p.pattern} onPick={(pattern) => set({ pattern })} />
      <Num label="Schaal" en="Scale" value={Math.round(p.scale * 100)} def={pct(START.patternStamp.scale)} min={5} max={400} unit="%" onChange={(v) => set({ scale: v / 100 })} />
      <label className="opt" title="Uitgelijnd (Aligned): het patroon ligt vast op de foto; uit = het begint bij elke streek opnieuw">
        <input type="checkbox" checked={p.aligned} onChange={(e) => set({ aligned: e.target.checked })} />
        <span>Uitgelijnd</span>
      </label>
    </>
  );
}

export function OptionsBar() {
  const xform = useUi((s) => s.xform);
  return (
    <div
      className="options-row"
      onWheel={(e) => {
        const bar = (e.target as Element).closest('.options-bar');
        if (bar && !e.shiftKey) bar.scrollLeft += e.deltaY;
      }}
    >
      {!xform && <ToolPresets />}
      <ToolOptions />
    </div>
  );
}

const SAMPLE_SIZES = [[1, 'Eén pixel', 'Point Sample'], [3, '3 × 3 gemiddeld', '3 by 3 Average'], [5, '5 × 5 gemiddeld', '5 by 5 Average'], [11, '11 × 11 gemiddeld', '11 by 11 Average'], [31, '31 × 31 gemiddeld', '31 by 31 Average'], [101, '101 × 101 gemiddeld', '101 by 101 Average']] as const;

function ToolOptions() {
  const tool = useUi((s) => s.tool);
  const autoSelect = useUi((s) => s.autoSelect);
  const all = {
    brush: useUi((s) => s.brush),
    eraser: useUi((s) => s.eraser),
    stamp: useUi((s) => s.stamp),
    toneBrush: useUi((s) => s.toneBrush),
    pencil: useUi((s) => s.pencil),
    replaceBrush: useUi((s) => s.replaceBrush),
    bgEraser: useUi((s) => s.bgEraser),
    sponge: useUi((s) => s.sponge),
    replace: useUi((s) => s.replace),
    bgErase: useUi((s) => s.bgErase),
    fxBrush: useUi((s) => s.fxBrush),
    histBrush: useUi((s) => s.histBrush),
    fxStrength: useUi((s) => s.fxStrength),
    clone: useUi((s) => s.clone),
    tone: useUi((s) => s.tone),
    slot: useUi((s) => s.cloneSlots[s.cloneSlot]),
    mixBrush: useUi((s) => s.mixBrush),
    removeBrush: useUi((s) => s.removeBrush),
    mixer: useUi((s) => s.mixer),
    smudgeOpts: useUi((s) => s.smudgeOpts),
    healSample: useUi((s) => s.healSample),
    patternStamp: useUi((s) => s.patternStamp),
  };
  useUi((s) => s.rev);
  const xform = useUi((s) => s.xform);
  const snap = useUi((s) => s.snap);
  const sampleSize = useUi((s) => s.sampleSize);
  const alignToDoc = useUi((s) => s.alignToDoc);
  const docs = useUi((s) => s.docs);
  const doc = activeDoc();
  if (xform && activeTransform()) return <TransformOptions />;

  if (isBrushTool(tool)) {
    const key = BRUSH_KEY[tool];
    const b = all[key];
    const set = (p: Partial<BrushSettings>) => setUi({ [key]: { ...b, ...p } } as any);
    const target = doc?.activeLayer?.mask && doc.state.editMask ? 'masker' : 'laag';
    const isStamp = tool === 'clone' || tool === 'heal';
    const isTone = tool === 'dodge' || tool === 'burn';
    const isSponge = tool === 'sponge';
    const isPencil = tool === 'pencil';
    const isMixer = tool === 'mixer';
    const isFx = tool === 'blur' || tool === 'sharpen' || tool === 'smudge';
    const sp = all.sponge;
    const rp = all.replace;
    const be = all.bgErase;
    const c = all.clone;
    const tn = all.tone;
    return (
      <div className="options-bar">
        <span className="opt-title">{TOOL_BY_ID[tool].nl}</span>
        {tipTool(tool) && (
          <button className="brush-btn" title={`Penselen: ${b.tip?.name ?? 'Rond'} (Brushes), F5`} onClick={() => run('view.brushes')}>
            <BrushThumb tip={b.tip} hardness={b.hardness} dyn={b.dyn} size={24} />
          </button>
        )}
        {BLEND_TOOLS.includes(tool) && <BlendSelect value={b.blend ?? 'normal'} onChange={(blend) => set({ blend })} />}
        <Num label="Grootte" en="Size" value={b.size} def={START[key].size} min={1} max={2500} unit="px" onChange={(v) => set({ size: v })} />
        {!isPencil && !b.tip && <Num label="Hardheid" en="Hardness" value={Math.round(b.hardness * 100)} def={pct(START[key].hardness)} min={0} max={100} unit="%" onChange={(v) => set({ hardness: v / 100 })} />}
        {isSponge && (
          <>
            <label className="opt" title="Modus (Mode)">
              <span>Modus</span>
              <select value={sp.mode} onChange={(e) => setUi({ sponge: { ...sp, mode: e.target.value as typeof sp.mode } })}>
                <option value="desaturate">Minder verzadigd</option>
                <option value="saturate">Meer verzadigd</option>
              </select>
            </label>
            <Num label="Sterkte" en="Flow" value={Math.round(sp.strength * 100)} def={pct(START.sponge.strength)} min={1} max={100} unit="%" onChange={(v) => setUi({ sponge: { ...sp, strength: v / 100 } })} />
          </>
        )}
        {tool === 'colorreplace' && (
          <>
            <label className="opt" title="Wat er van de voorgrondkleur overgenomen wordt (Mode)">
              <span>Modus</span>
              <select value={rp.mode} onChange={(e) => setUi({ replace: { ...rp, mode: Number(e.target.value) as 0 | 1 | 2 | 3 } })}>
                <option value={0}>Kleur</option>
                <option value={1}>Kleurtoon</option>
                <option value={2}>Verzadiging</option>
                <option value={3}>Lichtsterkte</option>
              </select>
            </label>
            <Num label="Tolerantie" en="Tolerance" value={rp.tolerance} def={START.replace.tolerance} min={1} max={255} unit="" onChange={(v) => setUi({ replace: { ...rp, tolerance: v } })} />
          </>
        )}
        {tool === 'bgeraser' && (
          <>
            <Num label="Tolerantie" en="Tolerance" value={be.tolerance} def={START.bgErase.tolerance} min={1} max={255} unit="" onChange={(v) => setUi({ bgErase: { ...be, tolerance: v } })} />
            <label className="opt" title="Voorgrondkleur beschermen (Protect Foreground Color)">
              <input type="checkbox" checked={be.protectFg} onChange={(e) => setUi({ bgErase: { ...be, protectFg: e.target.checked } })} />
              <span>Voorgrondkleur sparen</span>
            </label>
          </>
        )}
        {isFx && <Num label="Sterkte" en="Strength" value={Math.round(all.fxStrength * 100)} def={pct(START.fxStrength)} min={1} max={100} unit="%" onChange={(v) => setUi({ fxStrength: v / 100 })} />}
        {!isTone && !isSponge && !isFx && !isMixer && tool !== 'remove' && <Num label="Dekking" en="Opacity" value={Math.round(b.opacity * 100)} def={pct(START[key].opacity)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />}
        {!isTone && !isSponge && !isFx && tool !== 'heal' && tool !== 'spot' && tool !== 'remove' && <Num label="Stroom" en="Flow" value={Math.round(b.flow * 100)} def={pct(START[key].flow)} min={1} max={100} unit="%" onChange={(v) => set({ flow: v / 100 })} />}
        {isTone && (
          <>
            <label className="opt" title="Bereik (Range)">
              <span>Bereik</span>
              <select value={tn.range} onChange={(e) => setUi({ tone: { ...tn, range: Number(e.target.value) as 0 | 1 | 2 } })}>
                <option value={0}>Schaduwen</option>
                <option value={1}>Middentonen</option>
                <option value={2}>Hooglichten</option>
              </select>
            </label>
            <Num label="Belichting" en="Exposure" value={Math.round(tn.exposure * 100)} def={pct(START.tone.exposure)} min={1} max={100} unit="%" onChange={(v) => setUi({ tone: { ...tn, exposure: v / 100 } })} />
          </>
        )}
        {!isMixer && tool !== 'patternstamp' && <Num label="Vloeiing" en="Smoothing" value={Math.round((b.smoothing ?? 0) * 100)} def={pct(START[key].smoothing ?? 0)} min={0} max={100} unit="%" onChange={(v) => set({ smoothing: v / 100 })} />}
        {isStamp && (
          <>
            <label className="opt" title="Uitgelijnd (Aligned)">
              <input type="checkbox" checked={c.aligned} onChange={(e) => setUi({ clone: { ...c, aligned: e.target.checked } })} />
              <span>Uitgelijnd</span>
            </label>
            <SampleSelect value={c.sample} onChange={(sample) => setUi({ clone: { ...c, sample } })} />
            <button className="icon-btn" aria-label="Kloonbron" title="Kloonbron: vijf bronnen, schaal, hoek, spiegelen en perspectief (Clone Source)" onClick={() => run('view.cloneSource')}><Icon.stamp size={16} /></button>
            <span className="opt-note" title={tool === 'heal' ? 'Kleur en licht passen zich aan de omgeving aan zodra je de muis loslaat.' : undefined}>{all.slot.docId && docs.some((d) => d.id === all.slot.docId) ? 'Bron gekozen (Alt+klik: andere bron).' : 'Alt+klik om de bron te kiezen.'}</span>
          </>
        )}
        {(tool === 'spot' || tool === 'remove') && <SampleSelect value={all.healSample} onChange={(v) => setUi({ healSample: v })} />}
        {isMixer && (
          <>
            {([['wet', 'Nat', 'Wet: hoeveel verf het penseel van het doek opneemt'], ['load', 'Lading', 'Load: weinig verf droogt snel op'], ['mix', 'Mengen', 'Mix: verf van het doek tegenover je eigen kleur']] as const).map(([k, nl, en]) => (
              <Num key={k} label={nl} en={en} value={Math.round(all.mixer[k] * 100)} def={pct(START.mixer[k])} min={k === 'load' ? 1 : 0} max={100} unit="%" onChange={(v) => setUi({ mixer: { ...all.mixer, [k]: v / 100 } })} />
            ))}
            <SampleSelect value={all.mixer.sample ?? 'layer'} onChange={(v) => setUi({ mixer: { ...all.mixer, sample: v } })} />
          </>
        )}
        {tool === 'smudge' && (
          <>
            <SampleSelect value={all.smudgeOpts.sample} onChange={(v) => setUi({ smudgeOpts: { ...all.smudgeOpts, sample: v } })} />
            <label className="opt" title="De streek begint met de voorgrondkleur (Finger Painting)">
              <input type="checkbox" checked={all.smudgeOpts.finger} onChange={(e) => setUi({ smudgeOpts: { ...all.smudgeOpts, finger: e.target.checked } })} />
              <span>Vingerverven</span>
            </label>
          </>
        )}
        {tool === 'patternstamp' && <PatternStampOptions />}
        {tool === 'remove' && <span className="opt-note">Schilder over wat weg moet, of trek er een lus rond. De AI vult het lokaal op.</span>}
        {tool === 'histbrush' && doc && <span className="opt-note">Schildert "{sourceEntry(doc).label}" terug. Een andere bron kies je in Geschiedenis, met het penseeltje voor een stap.</span>}
        {tool === 'spot' && <span className="opt-note">Schilder over een vlekje; na het loslaten wordt het weggewerkt met de omgeving.</span>}
        {tool === 'colorreplace' && <span className="opt-note">De kleur waar je begint, krijgt de voorgrondkleur; licht en schaduw blijven.</span>}
        {tool === 'bgeraser' && <span className="opt-note">Veegt de kleur weg waar je begint; andere kleuren (bv. de rand van een auto) blijven staan.</span>}
        {tool === 'blur' && <span className="opt-note">Maakt harde randen en details zachter waar je schildert.</span>}
        {tool === 'sharpen' && <span className="opt-note">Maakt details scherper waar je schildert; niet te vaak over dezelfde plek.</span>}
        {tool === 'smudge' && <span className="opt-note">Sleept kleur mee in de richting van je streek, zoals met een natte vinger in verf.</span>}
        {isPencil && <span className="opt-note">Harde pixels zonder vloeiende rand. Shift+klik: rechte lijn.</span>}
        {!isStamp && !isMixer && tool !== 'patternstamp' && tool !== 'remove' && !isTone && !isSponge && !isFx && tool !== 'spot' && tool !== 'histbrush' && tool !== 'colorreplace' && tool !== 'bgeraser' && doc?.activeLayer?.mask && (
          <span className="opt-note" title="Schilderen op laag of masker (Ctrl+\)">
            Je schildert op het <b>{target}</b>.
          </span>
        )}
      </div>
    );
  }
  if (SELECTION_TOOLS.includes(tool)) return <SelectOptions />;
  if (tool === 'text' || tool === 'vtext') return <TextOptions />;
  if (SHAPE_TOOLS[tool]) return <ShapeOptions />;
  if (tool === 'gradient') return <GradientOptions />;
  if (tool === 'bucket') return <BucketOptions />;
  if (tool === 'magiceraser') return <MagicEraserOptions />;
  if (tool === 'patch' || tool === 'camove' || tool === 'redeye') return <RetouchMoveOptions />;
  if (tool === 'move') {
    return (
      <div className="options-bar">
        <span className="opt-title">Verplaatsen</span>
        <label className="opt" title="Klikken op de foto kiest de laag onder de muis (Auto-Select). Zonder dit vinkje doe je dat met Ctrl+klik.">
          <input type="checkbox" checked={autoSelect} onChange={(e) => setUi({ autoSelect: e.target.checked })} />
          <span>Laag kiezen</span>
        </label>
        <button title="Vrije transformatie (Free Transform), Ctrl+T" onClick={() => run('edit.freeTransform')}>Transformeren…</button>
        <button title="Horizontaal spiegelen (Flip Horizontal)" onClick={() => run('edit.flipH')}>⇋</button>
        <button title="Verticaal spiegelen (Flip Vertical)" onClick={() => run('edit.flipV')}>⇵</button>
        <span className="opt-group">
          {ALIGN_BTN.map(([id, icon]) => {
            const I = Icon[icon], a = ACTION_BY_ID[id];
            return (
              <button key={id} className="icon-btn" title={`${a.nl} (${a.en})`} onClick={() => run(id)}>
                <I size={16} />
              </button>
            );
          })}
        </span>
        <label className="opt" title="Waarop uitgelijnd wordt (Align To). Met een selectie altijd op de selectie.">
          <span>op</span>
          <select value={alignToDoc ? 'doc' : 'layers'} onChange={(e) => setUi({ alignToDoc: e.target.value === 'doc' })}>
            <option value="layers">elkaar</option>
            <option value="doc">het document</option>
          </select>
        </label>
        <button className={`icon-btn ${snap ? 'active' : ''}`} aria-pressed={snap} title="Magnetisch uitlijnen (Snap): Ctrl ingedrukt = even niet" onClick={() => run('view.snap')}>
          <Icon.magnet size={16} />
        </button>
        <span className="opt-note">Sleep om de gekozen lagen te verplaatsen, of alleen de selectie als er een is. Alt = een kopie, Shift = recht, pijltjes = per pixel.</span>
      </div>
    );
  }
  if (isPenToolId(tool)) {
    return (
      <div className="options-bar">
        <span className="opt-title">{TOOL_BY_ID[tool].nl}</span>
        <button onClick={() => run('path.toSelection')} title="Pad naar selectie (Make Selection) — Ctrl+Enter">Selectie</button>
        <button onClick={() => run('path.fill')} title="Pad vullen met voorgrondkleur (Fill Path)">Vullen</button>
        <button onClick={() => run('path.stroke')} title="Pad omlijnen met het penseel (Stroke Path)">Omlijnen</button>
        <span className="opt-note">{PEN_HINT[tool]}</span>
      </div>
    );
  }
  if (tool === 'zoom' || tool === 'hand' || tool === 'rotate') {
    return (
      <div className="options-bar">
        <span className="opt-title">{tool === 'zoom' ? 'Zoomen' : tool === 'hand' ? 'Hand' : 'Weergave roteren'}</span>
        <button onClick={() => run('view.fit')} title="Passend in venster (Fit on Screen) — Ctrl+0">Passend</button>
        <button onClick={() => run('view.actual')} title="Ware grootte (Actual Pixels) — Ctrl+1">100 %</button>
        {tool === 'zoom' && <span className="opt-note">Klik om in te zoomen, Alt+klik om uit te zoomen, sleep om traploos te zoomen.</span>}
        {tool === 'rotate' && (
          <>
            <button onClick={() => run('view.resetRotation')} title="Rotatie herstellen (Reset Rotation) — Esc">Rotatie herstellen</button>
            <span className="opt-note">Sleep om te draaien, Shift draait in stappen van 15°.</span>
          </>
        )}
      </div>
    );
  }
  if (tool === 'measure') return <MeasureOptions />;
  if (tool === 'note') return <NoteOptions />;
  return (
    <div className="options-bar">
      <span className="opt-title">Pipet</span>
      <label className="opt" title="Hoeveel pixels samen de kleur bepalen (Sample Size). Een gemiddelde heeft geen last van ruis.">
        <span>Meten over</span>
        <select value={sampleSize} onChange={(e) => setUi({ sampleSize: Number(e.target.value) })}>
          {SAMPLE_SIZES.map(([n, nl, en]) => <option key={n} value={n} title={en}>{nl}</option>)}
        </select>
      </label>
      <span className="opt-note">Klik om de voorgrondkleur uit de foto te nemen (alle zichtbare lagen samen). Shift+klik zet een vast meetpunt.</span>
      <button title="Color Samplers and Info" onClick={() => panels.show('info')}>Info openen</button>
      {!!doc?.state.samplers?.length && <button title="Clear Color Samplers" onClick={() => doc.commit({ ...doc.history.current, samplers: [] }, 'Meetpunten wissen')}>Meetpunten wissen</button>}
    </div>
  );
}

function MeasureOptions() {
  const doc = activeDoc();
  const m = useUi((s) => s.measure);
  const n = (v: number) => v.toFixed(1).replace('.', ',');
  const r = m && doc && m.docId === doc.id ? measure(m.a, m.b) : null;
  const level = async () => {
    const d = activeDoc()!, { width: W, height: H } = d.state, angle = r!.level;
    await runTask('Rechtzetten', (p, signal) => cropDocument(d, { angle, ...largest(W, H, angle) }, 'Rechtzetten met de meetlat', p, signal));
    setUi({ measure: null });
  };
  return (
    <div className="options-bar">
      <span className="opt-title">Meetlat</span>
      {!r && <span className="opt-note">Sleep een lijn om te meten. Met Shift gaat ze per 45°, de uiteinden kun je verslepen.</span>}
      {r && (
        <>
          <span className="opt-note" title="Length">Lengte <b>{n(r.length)} px</b> ({n(cm(r.length, doc!.state.ppi ?? 300))} cm)</span>
          <span className="opt-note" title="Angle">Hoek <b>{n(r.angle)}°</b></span>
          <span className="opt-note" title="Width and Height">B <b>{n(Math.abs(r.w))}</b> H <b>{n(Math.abs(r.h))}</b></span>
          <button disabled={Math.abs(r.level) < 0.01} title="Draait de foto tot deze lijn waterpas of loodrecht staat en snijdt de lege hoeken weg (Straighten)" onClick={() => void level()}>Rechtzetten langs deze lijn</button>
          <button title="Clear" onClick={() => setUi({ measure: null })}>Wissen</button>
        </>
      )}
    </div>
  );
}

function NoteOptions() {
  const color = useUi((s) => s.noteColor);
  return (
    <div className="options-bar">
      <span className="opt-title">Notitie</span>
      {NOTE_COLORS.map((c) => <button key={c} className={`note-color ${c === color ? 'on' : ''}`} style={{ background: c }} title="Kleur van nieuwe notities (Color)" onClick={() => setUi({ noteColor: c })} />)}
      <span className="opt-note">Klik op de foto om iets te noteren. Notities worden mee bewaard in je project, maar komen nooit in een export.</span>
    </div>
  );
}
