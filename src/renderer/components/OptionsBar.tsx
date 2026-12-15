// Optiebalk boven het canvas: instellingen van het gekozen gereedschap.
import { useUi, setUi, activeDoc } from '../app/store';
import { run } from '../app/actions';
import type { BrushSettings } from '../gpu/brush';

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
  const brush = useUi((s) => s.brush);
  const eraser = useUi((s) => s.eraser);
  useUi((s) => s.rev);
  const doc = activeDoc();

  if (tool === 'brush' || tool === 'eraser') {
    const key = tool;
    const b = tool === 'brush' ? brush : eraser;
    const set = (p: Partial<BrushSettings>) => setUi({ [key]: { ...b, ...p } } as any);
    const target = doc?.activeLayer?.mask && doc.state.editMask ? 'masker' : 'laag';
    return (
      <div className="options-bar">
        <span className="opt-title">{tool === 'brush' ? 'Penseel' : 'Gum'}</span>
        <Num label="Grootte" en="Size" value={b.size} min={1} max={2500} unit="px" onChange={(v) => set({ size: v })} />
        <Num label="Hardheid" en="Hardness" value={Math.round(b.hardness * 100)} min={0} max={100} unit="%" onChange={(v) => set({ hardness: v / 100 })} />
        <Num label="Dekking" en="Opacity" value={Math.round(b.opacity * 100)} min={1} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
        <Num label="Stroom" en="Flow" value={Math.round(b.flow * 100)} min={1} max={100} unit="%" onChange={(v) => set({ flow: v / 100 })} />
        {doc?.activeLayer?.mask && (
          <span className="opt-note" title="Schilderen op laag of masker (Ctrl+\)">
            Je schildert op het <b>{target}</b>.
          </span>
        )}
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
