// Kanalenpaneel: RGB, rood, groen en blauw bekijken; een kanaal als selectie laden (Ctrl-klik);
// selecties bewaren als alfakanaal.
import { useState } from 'react';
import { runTask, setUi, useActiveDoc, useUi } from '../app/store';
import { run } from '../app/actions';
import { channelToSelection, deleteChannel, loadChannel, renameChannel } from '../doc/channelOps';
import { Icon } from '../components/icons';

const COLOR = [
  { nl: 'RGB', en: 'RGB composite', key: 'Ctrl+2', sw: 'linear-gradient(90deg,#e33,#3c3,#36e)' },
  { nl: 'Rood', en: 'Red', key: 'Ctrl+3', sw: '#e33' },
  { nl: 'Groen', en: 'Green', key: 'Ctrl+4', sw: '#3c3' },
  { nl: 'Blauw', en: 'Blue', key: 'Ctrl+5', sw: '#36e' },
];

export function ChannelsPanel() {
  const doc = useActiveDoc();
  const view = useUi((s) => s.viewChannel);
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const alphas = doc.state.channels ?? [];
  const loadColor = (i: number) => runTask('Kanaal als selectie laden', (p, signal) => channelToSelection(doc, i, p, signal));
  return (
    <div className="layers-panel channels-panel">
      <div className="layer-list">
        {COLOR.map((c, i) => (
          <div
            key={c.nl}
            className={`layer-row ${view === i ? 'active' : ''}`}
            title={`${c.nl} (${c.en}) — ${c.key}. Ctrl-klik laadt dit kanaal als selectie.`}
            onClick={(e) => (e.ctrlKey || e.metaKey ? void loadColor(i) : setUi({ viewChannel: i }))}
          >
            <span className="chan-swatch" style={{ background: c.sw }} />
            <span className="name">{c.nl}</span>
            <span className="dim chan-key">{c.key}</span>
          </div>
        ))}
        {alphas.map((a) => (
          <div key={a.id} className={`layer-row ${picked === a.id ? 'active' : ''}`} title="Klik om te kiezen, dubbelklik om te hernoemen, Ctrl-klik laadt als selectie (Alpha Channel)" onClick={(e) => (e.ctrlKey || e.metaKey ? loadChannel(doc, a.id) : setPicked(a.id))} onDoubleClick={() => setEditing(a.id)}>
            <span className="chan-swatch" style={{ background: '#888' }} />
            {editing === a.id ? (
              <input
                autoFocus
                defaultValue={a.name}
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  setEditing(null);
                  const n = e.target.value.trim();
                  if (n && n !== a.name) renameChannel(doc, a.id, n);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
                  e.stopPropagation();
                }}
              />
            ) : (
              <span className="name">{a.name}</span>
            )}
          </div>
        ))}
      </div>
      <div className="layer-buttons">
        <button className="icon-btn" title="Kanaal als selectie laden (Load Channel as Selection)" onClick={() => (picked && alphas.some((a) => a.id === picked) ? loadChannel(doc, picked) : void loadColor(view))}>
          <Icon.pathToSel />
        </button>
        <button className="icon-btn" disabled={!doc.state.selection} title="Selectie bewaren als kanaal (Save Selection as Channel)" onClick={() => run('select.save')}>
          <Icon.plus />
        </button>
        <button className="icon-btn" disabled={!picked || !alphas.some((a) => a.id === picked)} title="Kanaal verwijderen (Delete Channel)" onClick={() => picked && (deleteChannel(doc, picked), setPicked(null))}>
          <Icon.trash />
        </button>
      </div>
    </div>
  );
}
