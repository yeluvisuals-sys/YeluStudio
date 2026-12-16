// Optiebalk boven het canvas: instellingen van het gekozen gereedschap.
import { useUi, setUi, activeDoc, BRUSH_KEY, isBrushTool } from '../app/store';
import { run } from '../app/actions';
import type { BrushSettings } from '../gpu/brush';
import { GRADIENT_TYPES, type GradientType } from '../gpu/maskops';
import { SELECT_MODES } from '../../core/selection';
import { SELECTION_TOOLS, TOOL_BY_ID } from '../app/tools';

const MODE_ICON: Record<string, string> = { replace: '▭', add: '+', subtract: '−', intersect: '∩' };

function SelectOptions() {
  const tool = useUi((s) => s.tool);
  const sel = useUi((s) => s.select);
  const wand = useUi((s) => s.wand);
  const setWand = (p: Partial<typeof wand>) => setUi({ wand: { ...wand, ...p } });
  const hint: Record<string, string> = {
    marquee: 'Sleep een rechthoek. Shift tijdens het slepen: vierkant. Alt: vanuit het midden.',
    ellipse: 'Sleep een ovaal. Shift tijdens het slepen: cirkel. Alt: vanuit het midden.',
    lasso: 'Teken vrij rond het onderwerp; loslaten sluit de selectie.',
    polylasso: 'Klik punt per punt. Dubbelklik of klik op het eerste punt om te sluiten. Backspace: laatste punt weg, Esc: stoppen.',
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
      {tool === 'wand' ? (
        <>
          <Num label="Tolerantie" en="Tolerance" value={wand.tolerance} min={0} max={255} unit="" onChange={(v) => setWand({ tolerance: v })} />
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
        </select>
      </label>
      <div className="seg" role="group" aria-label="Soort verloop">
        {GRADIENT_TYPES.map((t) => (
          <button key={t} className={g.type === t ? 'active' : ''} title={`${GRADIENT_LABELS[t][0]} (${GRADIENT_LABELS[t][1]})`} onClick={() => set({ type: t })}>
            {GRADIENT_LABELS[t][0]}
          </button>
        ))}
      </div>
      <Num label="Dekking" en="Opacity" value={Math.round(g.opacity * 100)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
      <label className="opt" title="Omkeren (Reverse)">
        <input type="checkbox" checked={g.reverse} onChange={(e) => set({ reverse: e.target.checked })} />
        <span>Omkeren</span>
      </label>
      <label className="opt" title="Ruis tegen strepen bij 8-bit export (Dither)">
        <input type="checkbox" checked={g.dither} onChange={(e) => set({ dither: e.target.checked })} />
        <span>Ruis tegen strepen</span>
      </label>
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
      <Num label="Tolerantie" en="Tolerance" value={b.tolerance} min={0} max={255} unit="" onChange={(v) => set({ tolerance: v })} />
      <Num label="Dekking" en="Opacity" value={Math.round(b.opacity * 100)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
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
      <span className="opt-note">Klik om gelijkaardige kleuren te vullen met de voorgrondkleur.</span>
    </div>
  );
}

function Num({ label, en, value, min, max, unit, onChange }: { label: string; en: string; value: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="opt" title={`${label} (${en})`}>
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

export function OptionsBar() {
  const tool = useUi((s) => s.tool);
  const all = {
    brush: useUi((s) => s.brush),
    eraser: useUi((s) => s.eraser),
    stamp: useUi((s) => s.stamp),
    toneBrush: useUi((s) => s.toneBrush),
    clone: useUi((s) => s.clone),
    tone: useUi((s) => s.tone),
    cloneSrc: useUi((s) => s.cloneSrc),
  };
  useUi((s) => s.rev);
  const doc = activeDoc();

  if (isBrushTool(tool)) {
    const key = BRUSH_KEY[tool];
    const b = all[key];
    const set = (p: Partial<BrushSettings>) => setUi({ [key]: { ...b, ...p } } as any);
    const target = doc?.activeLayer?.mask && doc.state.editMask ? 'masker' : 'laag';
    const isStamp = tool === 'clone' || tool === 'heal';
    const isTone = tool === 'dodge' || tool === 'burn';
    const c = all.clone;
    const tn = all.tone;
    return (
      <div className="options-bar">
        <span className="opt-title">{TOOL_BY_ID[tool].nl}</span>
        <Num label="Grootte" en="Size" value={b.size} min={1} max={2500} unit="px" onChange={(v) => set({ size: v })} />
        <Num label="Hardheid" en="Hardness" value={Math.round(b.hardness * 100)} min={0} max={100} unit="%" onChange={(v) => set({ hardness: v / 100 })} />
        {!isTone && <Num label="Dekking" en="Opacity" value={Math.round(b.opacity * 100)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />}
        {!isTone && tool !== 'heal' && tool !== 'spot' && <Num label="Stroom" en="Flow" value={Math.round(b.flow * 100)} min={1} max={100} unit="%" onChange={(v) => set({ flow: v / 100 })} />}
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
            <Num label="Belichting" en="Exposure" value={Math.round(tn.exposure * 100)} min={1} max={100} unit="%" onChange={(v) => setUi({ tone: { ...tn, exposure: v / 100 } })} />
          </>
        )}
        <Num label="Vloeiing" en="Smoothing" value={Math.round((b.smoothing ?? 0) * 100)} min={0} max={100} unit="%" onChange={(v) => set({ smoothing: v / 100 })} />
        {isStamp && (
          <>
            <label className="opt" title="Uitgelijnd (Aligned)">
              <input type="checkbox" checked={c.aligned} onChange={(e) => setUi({ clone: { ...c, aligned: e.target.checked } })} />
              <span>Uitgelijnd</span>
            </label>
            <label className="opt" title="Alle lagen bemonsteren (Sample All Layers)">
              <input type="checkbox" checked={c.allLayers} onChange={(e) => setUi({ clone: { ...c, allLayers: e.target.checked } })} />
              <span>Alle lagen</span>
            </label>
            <span className="opt-note" title={tool === 'heal' ? 'Kleur en licht passen zich aan de omgeving aan zodra je de muis loslaat.' : undefined}>{all.cloneSrc && all.cloneSrc.docId === doc?.id ? 'Bron gekozen (Alt+klik: andere bron).' : 'Alt+klik om de bron te kiezen.'}</span>
          </>
        )}
        {tool === 'spot' && <span className="opt-note">Schilder over een vlekje; na het loslaten wordt het weggewerkt met de omgeving.</span>}
        {!isStamp && !isTone && tool !== 'spot' && doc?.activeLayer?.mask && (
          <span className="opt-note" title="Schilderen op laag of masker (Ctrl+\)">
            Je schildert op het <b>{target}</b>.
          </span>
        )}
      </div>
    );
  }
  if (SELECTION_TOOLS.includes(tool)) return <SelectOptions />;
  if (tool === 'gradient') return <GradientOptions />;
  if (tool === 'bucket') return <BucketOptions />;
  if (tool === 'pen' || tool === 'direct') {
    return (
      <div className="options-bar">
        <span className="opt-title">{TOOL_BY_ID[tool].nl}</span>
        <button onClick={() => run('path.toSelection')} title="Pad naar selectie (Make Selection) — Ctrl+Enter">Selectie</button>
        <button onClick={() => run('path.fill')} title="Pad vullen met voorgrondkleur (Fill Path)">Vullen</button>
        <button onClick={() => run('path.stroke')} title="Pad omlijnen met het penseel (Stroke Path)">Omlijnen</button>
        <span className="opt-note">
          {tool === 'pen'
            ? 'Klik: hoekpunt, slepen: vloeiend punt, klik op het eerste punt: sluiten. Op een lijn klikken voegt een punt toe, op een punt klikken haalt het weg. Alt: punt omzetten, Ctrl: punten verslepen, Enter: stoppen.'
            : 'Sleep punten, lijnen of handgrepen. Shift+klik: meer punten kiezen, Alt+sleep een handgreep: los van de andere. Delete: punt weg.'}
        </span>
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
  return (
    <div className="options-bar">
      <span className="opt-title">Pipet</span>
      <span className="opt-note">Klik om de voorgrondkleur uit de foto te nemen (alle zichtbare lagen samen).</span>
    </div>
  );
}
