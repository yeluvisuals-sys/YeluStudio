// Gereedschapsbalk links: gereedschappen en voor-/achtergrondkleur.
import { useState, useEffect } from 'react';
import { useUi, setUi, useActiveDoc } from '../app/store';
import { orderedGroups, currentOf, chooseTool, type ToolGroup } from '../app/tools';
import { run } from '../app/actions';
import { Icon } from './icons';
import { ACTION_BY_ID } from '../../core/keymap';

export function tip(actionId: string, keymap: Record<string, string[]>): string {
  const a = ACTION_BY_ID[actionId];
  const k = keymap[actionId]?.[0];
  return a ? `${a.nl} (${a.en})${k ? ` — ${k}` : ''}` : actionId;
}

/** Hier begint een nieuwe soort gereedschap: een beetje witruimte in plaats van een lijn. */
const STARTS = ['eyedropper', 'pen', 'hand'];

function ToolButton({ group, keymap }: { group: ToolGroup; keymap: Record<string, string[]> }) {
  const tool = useUi((s) => s.tool);
  useUi((s) => s.toolInGroup);
  const [open, setOpen] = useState(false);
  const cur = currentOf(group);
  const active = group.tools.some((t) => t.id === tool);
  const I = Icon[cur.icon];
  const key = keymap[group.action]?.[0];
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  let timer = 0;
  return (
    <div className={`tool-group ${STARTS.includes(group.id) ? 'starts' : ''}`}>
      <button
        className={`tool-btn ${active ? 'active' : ''}`}
        title={`${cur.nl} (${cur.en})${key ? ` — ${key}` : ''}${group.tools.length > 1 ? '\nRechtsklik of lang indrukken voor meer' : ''}`}
        aria-pressed={active}
        onClick={() => chooseTool(cur.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (group.tools.length > 1) setOpen(true);
        }}
        onMouseDown={() => {
          if (group.tools.length > 1) timer = window.setTimeout(() => setOpen(true), 450);
        }}
        onMouseUp={() => clearTimeout(timer)}
        onMouseLeave={() => clearTimeout(timer)}
      >
        <I />
        {group.tools.length > 1 && <span className="tool-more" />}
      </button>
      {open && (
        <div className="tool-flyout" onMouseDown={(e) => e.stopPropagation()}>
          {group.tools.map((t) => {
            const TI = Icon[t.icon];
            return (
              <button
                key={t.id}
                className={t.id === tool ? 'active' : ''}
                title={t.en}
                onClick={() => {
                  chooseTool(t.id);
                  setOpen(false);
                }}
              >
                <TI size={18} />
                <span>{t.nl}</span>
                {key && <kbd>{key}</kbd>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const fg = useUi((s) => s.fg);
  const bg = useUi((s) => s.bg);
  const keymap = useUi((s) => s.keymap);
  const hidden = useUi((s) => s.hiddenTools);
  const order = useUi((s) => s.toolOrder);
  const tool = useUi((s) => s.tool);
  const groups = orderedGroups(order), off = groups.flatMap((g) => g.tools).filter((t) => hidden.includes(t.id));
  const shown = groups.map((g) => ({ ...g, tools: g.tools.filter((t) => !hidden.includes(t.id)) })).filter((g) => g.tools.length);
  const quick = !!useActiveDoc()?.state.quickMask;
  return (
    <div className="toolbar" role="toolbar" aria-label="Gereedschap">
      <div className="toolbar-tools">
        {shown.map((g) => (
          <ToolButton key={g.id} group={g} keymap={keymap} />
        ))}
        <button
          className={`tool-btn ${off.some((t) => t.id === tool) ? 'active' : ''}`} title="Meer gereedschappen en balk aanpassen (Edit Toolbar)" aria-label="Meer gereedschappen"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setUi({ menu: { x: r.right + 4, y: r.top, items: [...off.map((t) => ({ label: t.nl, en: t.en, check: t.id === tool, act: () => chooseTool(t.id) })), ...(off.length ? ['sep' as const] : []), { id: 'edit.toolbar' }] } });
          }}
        >
          ⋯
        </button>
      </div>
      <div className="toolbar-foot">
        <div className="color-well">
          <label className="well fg" style={{ background: fg }} title="Voorgrondkleur (Foreground Color) — klik om te kiezen">
            <input type="color" value={fg} onChange={(e) => setUi({ fg: e.target.value })} />
          </label>
          <label className="well bg" style={{ background: bg }} title="Achtergrondkleur (Background Color) — klik om te kiezen">
            <input type="color" value={bg} onChange={(e) => setUi({ bg: e.target.value })} />
          </label>
          <button className="mini-btn swap" title={tip('color.swap', keymap)} onClick={() => run('color.swap')}>
            <Icon.swap size={18} />
          </button>
          <button className="mini-btn reset" title={tip('color.reset', keymap)} onClick={() => run('color.reset')}>
            <span className="reset-icon" />
          </button>
        </div>
        <button className={`tool-btn quick-btn ${quick ? 'on' : ''}`} aria-pressed={quick} title={tip('select.quickMask', keymap)} onClick={() => run('select.quickMask')}>
          <Icon.quickMask />
        </button>
      </div>
    </div>
  );
}
