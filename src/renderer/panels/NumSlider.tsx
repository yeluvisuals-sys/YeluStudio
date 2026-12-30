// Schuifregelaar met getalvak, gedeeld door de panelen en vensters.
import { useState, type CSSProperties, type MouseEvent } from 'react';

/** Dubbelklik op een regelaar of zijn naam zet terug; in het getalvak blijft het gewoon tekst selecteren. */
export const resetOn = (reset: () => void) => (e: MouseEvent) => {
  if ((e.target as HTMLInputElement).type !== 'number') reset();
};

/**
 * Vulling van een schuif in het veld: van het begin tot de waarde, of vanaf nul als het bereik
 * onder nul begint. De opmaak (styles.css) tekent het stuk tussen --a en --b.
 */
export function fillVars(min: number, max: number, value: number): CSSProperties {
  const at = (v: number) => (max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) * 100 : 0);
  const zero = at(min < 0 && max > 0 ? 0 : min), v = at(value);
  return { '--a': `${Math.min(zero, v)}%`, '--b': `${Math.max(zero, v)}%` } as CSSProperties;
}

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
  /** wat dubbelklikken doet, als dat meer is dan onChange(def) */
  onReset?: () => void;
}

export function NumSlider({ label, en, min, max, step = 1, value, def, unit, track, onChange, onReset = () => onChange(def) }: SliderProps) {
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="slider raw-slider adj-slider" style={track ? undefined : fillVars(min, max, value)} title={`${label} (${en}). Dubbelklik om terug te zetten.`} onDoubleClick={resetOn(onReset)}>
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
  // na het loslaten, dus meteen doorgeven
  const reset = () => {
    setV(null);
    if (p.value !== p.def) p.onChange(p.def);
  };
  return (
    <div onPointerUp={done} onKeyUp={(e) => { if (e.key === 'Enter' || (e.target as HTMLInputElement).type === 'range') done(); }} onBlur={done}>
      <NumSlider {...p} value={v ?? p.value} onChange={setV} onReset={reset} />
    </div>
  );
}
