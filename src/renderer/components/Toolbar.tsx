// Gereedschapsbalk links: gereedschappen en voor-/achtergrondkleur.
import { useUi, setUi, type ToolId } from '../app/store';
import { run } from '../app/actions';
import { Icon } from './icons';
import { ACTION_BY_ID } from '../../core/keymap';

const TOOLS: { id: ToolId; icon: keyof typeof Icon; action: string }[] = [
  { id: 'brush', icon: 'brush', action: 'tool.brush' },
  { id: 'eraser', icon: 'eraser', action: 'tool.eraser' },
  { id: 'eyedropper', icon: 'eyedropper', action: 'tool.eyedropper' },
  { id: 'hand', icon: 'hand', action: 'tool.hand' },
  { id: 'zoom', icon: 'zoom', action: 'tool.zoom' },
  { id: 'rotate', icon: 'rotate', action: 'tool.rotate' },
];

export function tip(actionId: string, keymap: Record<string, string[]>): string {
  const a = ACTION_BY_ID[actionId];
  const k = keymap[actionId]?.[0];
  return a ? `${a.nl} (${a.en})${k ? ` — ${k}` : ''}` : actionId;
}

export function Toolbar() {
  const tool = useUi((s) => s.tool);
  const fg = useUi((s) => s.fg);
  const bg = useUi((s) => s.bg);
  const keymap = useUi((s) => s.keymap);
  return (
    <div className="toolbar" role="toolbar" aria-label="Gereedschap">
      {TOOLS.map((t) => {
        const I = Icon[t.icon];
        return (
          <button key={t.id} className={`tool-btn ${tool === t.id ? 'active' : ''}`} title={tip(t.action, keymap)} aria-pressed={tool === t.id} onClick={() => setUi({ tool: t.id })}>
            <I />
          </button>
        );
      })}
      <div className="toolbar-sep" />
      <div className="swatches">
        <label className="swatch fg" style={{ background: fg }} title="Voorgrondkleur (Foreground Color) — klik om te kiezen">
          <input type="color" value={fg} onChange={(e) => setUi({ fg: e.target.value })} />
        </label>
        <label className="swatch bg" style={{ background: bg }} title="Achtergrondkleur (Background Color) — klik om te kiezen">
          <input type="color" value={bg} onChange={(e) => setUi({ bg: e.target.value })} />
        </label>
        <button className="mini-btn swap" title={tip('color.swap', keymap)} onClick={() => run('color.swap')}>
          <Icon.swap size={14} />
        </button>
        <button className="mini-btn reset" title={tip('color.reset', keymap)} onClick={() => run('color.reset')}>
          <span className="reset-icon" />
        </button>
      </div>
    </div>
  );
}
