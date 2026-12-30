// Stalen: klik = voorgrondkleur, Alt+klik = achtergrondkleur. Eigen kleuren gelden voor alle foto's.
import { useState } from 'react';
import { setUi, toast, useUi } from '../app/store';
import { saveSwatches } from '../app/library';
import { newId } from '../../core/document';
import { SWATCH_GROUPS, type Swatch } from '../../core/swatches';
import { Icon } from '../components/icons';

export function SwatchesPanel() {
  const own = useUi((s) => s.swatches);
  const fg = useUi((s) => s.fg);
  const bg = useUi((s) => s.bg);
  const [sel, setSel] = useState<string | null>(null);
  const cur = own.find((s) => s.id === sel) ?? null;
  const chip = (s: Swatch, mine: boolean) => (
    <button
      key={s.id}
      className={`swatch-chip ${mine && s.id === sel ? 'on' : ''}`}
      style={{ background: s.hex }}
      title={`${s.name} (${s.hex})\nKlik: voorgrondkleur, Alt+klik: achtergrondkleur`}
      aria-label={s.name}
      onClick={(e) => { setUi(e.altKey ? { bg: s.hex } : { fg: s.hex }); setSel(mine ? s.id : null); }}
    />
  );
  const add = (hex: string) => {
    if (own.some((s) => s.hex === hex)) return toast('Deze kleur staat al bij je eigen stalen.', 'info');
    const s = { id: newId('s'), name: hex, hex };
    void saveSwatches([...own, s]);
    setSel(s.id);
  };
  return (
    <div className="swatches-panel">
      <div className="swatch-now">
        <span className="swatch-chip big" style={{ background: fg }} title="Voorgrondkleur (Foreground)" />
        <button title="Bewaart de voorgrondkleur bij je eigen stalen (New Swatch)" onClick={() => add(fg)}><Icon.plus size={14} /> Voorgrondkleur bewaren</button>
        <span className="swatch-chip big" style={{ background: bg }} title="Achtergrondkleur (Background)" />
      </div>
      <h3 title="My Swatches">Eigen stalen</h3>
      {own.length ? <div className="swatch-row">{own.map((s) => chip(s, true))}</div> : <p className="hint">Nog geen eigen stalen. Kies een kleur en bewaar ze hierboven.</p>}
      {cur && (
        <div className="swatch-edit">
          <input aria-label="Naam van de staal" title="Naam (Swatch Name)" key={cur.id} defaultValue={cur.name} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== cur.name) void saveSwatches(own.map((s) => (s.id === cur.id ? { ...s, name } : s))); }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          <button className="icon-btn" title="Staal verwijderen (Delete Swatch)" onClick={() => { void saveSwatches(own.filter((s) => s.id !== cur.id)); setSel(null); }}><Icon.trash size={15} /></button>
        </div>
      )}
      {SWATCH_GROUPS.map((g) => (
        <div key={g.nl}>
          <h3 title={g.en}>{g.nl}</h3>
          <div className="swatch-row">{g.list.map((s) => chip(s, false))}</div>
        </div>
      ))}
    </div>
  );
}
