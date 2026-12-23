// Knop vooraan de optiebalk: bewaarde instellingen van het gereedschap kiezen, bewaren en terugzetten.
import { useEffect, useRef, useState } from 'react';
import { runTask, useUi } from '../app/store';
import { applyToolPreset, deleteToolPreset, resetTool, saveToolPreset, toolKeys } from '../app/toolPresets';
import { TOOL_BY_ID } from '../app/tools';

export function ToolPresets() {
  const tool = useUi((s) => s.tool);
  const all = useUi((s) => s.toolPresets);
  const [open, setOpen] = useState<DOMRect | null>(null);
  const [every, setEvery] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(null), [tool]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
    addEventListener('pointerdown', down, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key, true); };
  }, [open]);
  const t = TOOL_BY_ID[tool];
  if (!t) return null;
  const list = every ? all : all.filter((p) => p.tool === tool);
  const can = toolKeys(tool).length > 0;
  const save = () => void runTask('Instellingen bewaren', async () => { await saveToolPreset(name, color); setName(''); }, false);
  return (
    <div ref={box} className="tool-presets">
      <button className={open ? 'active' : ''} aria-expanded={!!open} title="Bewaarde instellingen van dit gereedschap (Tool Presets)" onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect())}>★ ▾</button>
      {open && (
        <div className="opt-pop" style={{ left: open.left, top: open.bottom + 4 }} role="dialog" aria-label="Bewaarde instellingen">
          {list.map((p) => (
            <div key={p.id} className="preset-row">
              <button className="flat" onClick={() => { applyToolPreset(p); setOpen(null); }}>{p.name}{every && <small> · {TOOL_BY_ID[p.tool]?.nl}</small>}</button>
              <button className="flat" title="Verwijderen (Delete Tool Preset)" aria-label={`${p.name} verwijderen`} onClick={() => void runTask('Verwijderen', () => deleteToolPreset(p.id), false)}>✕</button>
            </div>
          ))}
          {!list.length && <p className="hint">Nog niets bewaard. Stel het gereedschap in zoals je het wilt en geef het hieronder een naam.</p>}
          <label className="adj-check" title="Alle gereedschappen tonen (Current Tool Only uit)"><input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} /> Van alle gereedschappen</label>
          {can && (
            <>
              <div className="preset-row">
                <input type="text" value={name} placeholder={t.nl} aria-label="Naam" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') save(); }} />
                <button className="primary" title="Huidige instellingen bewaren (New Tool Preset)" onClick={save}>Bewaren</button>
              </div>
              <label className="adj-check" title="Include Color"><input type="checkbox" checked={color} onChange={(e) => setColor(e.target.checked)} /> Voorgrondkleur mee bewaren</label>
            </>
          )}
          <div className="btn-row">
            {can && <button title="Reset Tool" onClick={() => { resetTool(tool); setOpen(null); }}>Beginwaarden</button>}
            <button title="Reset All Tools" onClick={() => { resetTool(null); setOpen(null); }}>Alle gereedschappen</button>
          </div>
        </div>
      )}
    </div>
  );
}
