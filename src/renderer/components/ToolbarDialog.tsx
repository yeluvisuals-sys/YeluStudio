// Gereedschapsbalk aanpassen: volgorde en wat er zichtbaar is.
import { useState } from 'react';
import { choose, setUi, useUi } from '../app/store';
import { CHOICES } from '../app/uiChoices';
import { orderedGroups } from '../app/tools';
import { Icon } from './icons';
import { Modal } from './Dialogs';

export function ToolbarDialog() {
  const hidden = useUi((s) => s.hiddenTools);
  const order = useUi((s) => s.toolOrder);
  const [drag, setDrag] = useState<string | null>(null);
  const groups = orderedGroups(order);
  const ids = groups.map((g) => g.id);
  const move = (id: string, to: number) => {
    const n = ids.filter((x) => x !== id);
    n.splice(Math.max(0, Math.min(n.length, to)), 0, id);
    choose({ toolOrder: n });
  };
  const toggle = (list: string[], on: boolean) => choose({ hiddenTools: on ? hidden.filter((x) => !list.includes(x)) : [...new Set([...hidden, ...list])] });
  return (
    <Modal title="Gereedschapsbalk aanpassen" en="Customize Toolbar" onClose={() => setUi({ dialog: null })}>
      <div className="form">
        <p className="hint">Sleep een groep of gebruik de pijltjes. Wat je uitzet, blijft bereikbaar met de knop ⋯ onderaan de balk en met zijn sneltoets.</p>
        <div className="toolbar-list">
          {groups.map((g, i) => (
            <div key={g.id} className={`toolbar-row${drag === g.id ? ' dragging' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', g.id); setDrag(g.id); }} onDragEnd={() => setDrag(null)}
              onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag !== g.id) move(drag, i); }}>
              <span className="toolbar-tools-row">
                {g.tools.map((t) => {
                  const I = Icon[t.icon], on = !hidden.includes(t.id);
                  return (
                    <label key={t.id} className={on ? '' : 'off'} title={t.en}>
                      <input type="checkbox" checked={on} onChange={(e) => toggle([t.id], e.target.checked)} /><I size={16} />{t.nl}
                    </label>
                  );
                })}
              </span>
              <span className="toolbar-move">
                <button type="button" className="flat" disabled={!i} aria-label={`${g.tools[0].nl} omhoog`} title="Omhoog" onClick={() => move(g.id, i - 1)}>▲</button>
                <button type="button" className="flat" disabled={i === groups.length - 1} aria-label={`${g.tools[0].nl} omlaag`} title="Omlaag" onClick={() => move(g.id, i + 1)}>▼</button>
              </span>
            </div>
          ))}
        </div>
        <footer>
          <button title="Restore Defaults" onClick={() => choose({ hiddenTools: CHOICES.hiddenTools, toolOrder: CHOICES.toolOrder })}>Terug naar standaard</button>
          <button className="primary" onClick={() => setUi({ dialog: null })}>Klaar</button>
        </footer>
      </div>
    </Modal>
  );
}
