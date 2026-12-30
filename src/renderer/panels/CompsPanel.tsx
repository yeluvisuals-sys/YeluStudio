// Laagcomposities: versies van hetzelfde document bewaren en met één klik wisselen.
import { useState } from 'react';
import { runTask, setUi, useActiveDoc } from '../app/store';
import { compMatches, type CompParts, type LayerComp } from '../../core/comps';
import { addComp, applyComp, deleteComp, patchComp, updateComp } from '../doc/compOps';
import type { DocSession } from '../doc/session';
import { Icon } from '../components/icons';

const PARTS: [keyof CompParts, string, string][] = [['visible', 'Zichtbaarheid', 'Visibility'], ['position', 'Plaats', 'Position'], ['look', 'Uiterlijk', 'Appearance (Layer Style)']];

function CompRow({ doc, comp, selected, onSelect }: { doc: DocSession; comp: LayerComp; selected: boolean; onSelect: () => void }) {
  const [editing, setEditing] = useState(false);
  const on = compMatches(doc.state.layers, comp);
  const rename = (v: string) => {
    setEditing(false);
    const name = v.trim();
    if (name && name !== comp.name) patchComp(doc, comp.id, { name }, 'Laagcompositie hernoemen');
  };
  return (
    <div className={`layer-row comp-row ${selected ? 'active' : ''}`} onClick={onSelect}>
      <button className={`icon-btn ${on ? 'active' : ''}`} aria-pressed={on} title={on ? 'Het document ziet er nu zo uit' : 'Deze compositie tonen (Apply Layer Comp)'} onClick={(e) => { e.stopPropagation(); onSelect(); void runTask('Compositie tonen', (p, s) => applyComp(doc, comp.id, p, s)); }}>
        {on ? <Icon.eye size={16} /> : <Icon.eyeOff size={16} />}
      </button>
      {editing ? (
        <input className="layer-name-input" autoFocus defaultValue={comp.name} onClick={(e) => e.stopPropagation()} onBlur={(e) => rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') rename((e.target as HTMLInputElement).value); else if (e.key === 'Escape') setEditing(false); e.stopPropagation(); }} />
      ) : (
        <span className="layer-name" title="Dubbelklik om de naam te wijzigen" onDoubleClick={() => setEditing(true)}>{comp.name}</span>
      )}
    </div>
  );
}

export function CompsPanel() {
  const doc = useActiveDoc();
  const [sel, setSel] = useState<string | null>(null);
  const [parts, setParts] = useState<CompParts>({ visible: true, position: true, look: true });
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const comps = doc.state.comps ?? [];
  const cur = comps.find((c) => c.id === sel) ?? null;
  const shown = cur?.parts ?? parts;
  const step = (by: number) => {
    if (!comps.length) return;
    const at = comps.findIndex((c) => compMatches(doc.state.layers, c));
    const next = comps[(Math.max(at, by > 0 ? -1 : 0) + by + comps.length) % comps.length];
    setSel(next.id);
    void runTask('Compositie tonen', (p, s) => applyComp(doc, next.id, p, s));
  };
  return (
    <div className="layers-panel comps-panel">
      <div className="layer-list">
        {comps.map((c) => <CompRow key={c.id} doc={doc} comp={c} selected={c.id === sel} onSelect={() => setSel(c.id)} />)}
        {!comps.length && <div className="panel-empty">Nog geen composities. Zet de lagen zoals je ze wilt en bewaar die versie met +. Zo hou je bijvoorbeeld een versie met en zonder tekst in één document.</div>}
      </div>
      <div className="comp-parts" title="Wat de compositie onthoudt">
        <span>{cur ? `"${cur.name}" onthoudt` : 'Nieuwe onthoudt'}</span>
        {PARTS.map(([k, nl, en]) => (
          <label key={k} className="check" title={en}>
            <input type="checkbox" checked={shown[k]} onChange={(e) => { const p = { ...shown, [k]: e.target.checked }; if (cur) patchComp(doc, cur.id, { parts: p }, 'Laagcompositie aanpassen'); else setParts(p); }} />
            {nl}
          </label>
        ))}
      </div>
      <div className="layer-buttons">
        <button className="icon-btn" disabled={!comps.length} title="Vorige compositie (Previous Layer Comp)" onClick={() => step(-1)}><Icon.chevronLeft /></button>
        <button className="icon-btn" disabled={!comps.length} title="Volgende compositie (Next Layer Comp)" onClick={() => step(1)}><Icon.chevronRight /></button>
        <button className="icon-btn" disabled={!cur} title="Bijwerken naar hoe het document nu is (Update Layer Comp)" onClick={() => cur && updateComp(doc, cur.id)}><Icon.refresh /></button>
        <button className="icon-btn" disabled={!comps.length} title="Composities als bestanden exporteren (Layer Comps to Files)" onClick={() => setUi({ dialog: 'exportMany', exportMany: 'comps' })}><Icon.exportFile /></button>
        <button className="icon-btn" title="Nieuwe compositie (New Layer Comp)" onClick={() => addComp(doc, parts)}><Icon.plus /></button>
        <button className="icon-btn" disabled={!cur} title="Compositie verwijderen (Delete Layer Comp)" onClick={() => cur && deleteComp(doc, cur.id)}><Icon.trash /></button>
      </div>
    </div>
  );
}
