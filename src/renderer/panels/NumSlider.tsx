// Schuifregelaar met getalvak, gedeeld door de panelen en vensters.
import { useState } from 'react';

interface SliderProps {
  label: string;
  en: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  def: number;
  unit?: string;
  track?: string;
  onChange: (v: number) => void;
}

export function NumSlider({ label, en, min, max, step = 1, value, def, unit, track, onChange }: SliderProps) {
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="slider raw-slider adj-slider" title={`${label} (${en}). Dubbelklik om terug te zetten.`} onDoubleClick={() => onChange(def)}>
      <span className="slider-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} style={track ? { background: track } : undefined} className={track ? 'colored' : undefined} onChange={(e) => onChange(Number(e.target.value))} />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number(value.toFixed(digits))}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
      />
      <span className="unit">{unit ?? ''}</span>
    </label>
  );
}

/** Zelfde regelaar, voor wat zwaar rekent: geeft de waarde pas door bij het loslaten. */
export function LazySlider(p: SliderProps) {
  const [v, setV] = useState<number | null>(null);
  const done = () => {
    if (v === null) return;
    setV(null);
    if (v !== p.value) p.onChange(v);
  };
  return (
    <div onPointerUp={done} onKeyUp={(e) => { if (e.key === 'Enter' || (e.target as HTMLInputElement).type === 'range') done(); }} onBlur={done}>
      <NumSlider {...p} value={v ?? p.value} onChange={setV} />
    </div>
  );
}
