import { BLEND_GROUPS, type BlendMode } from '../../core/blend';

/** Keuzelijst met alle overvloeimodi. */
export function BlendSelect({ value, onChange, label = 'Modus', form = false }: { value: BlendMode; onChange: (m: BlendMode) => void; label?: string; form?: boolean }) {
  return (
    <label className={form ? undefined : 'opt'} title="Overvloeimodus (Mode)">
      <span>{label}</span>
      <select value={value} onDoubleClick={() => onChange('normal')} onChange={(e) => onChange(e.target.value as BlendMode)}>
        {BLEND_GROUPS.map((g, i) => (
          <optgroup key={i} label="──────────">
            {g.map((b) => <option key={b.id} value={b.id} title={b.en}>{b.nl}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
