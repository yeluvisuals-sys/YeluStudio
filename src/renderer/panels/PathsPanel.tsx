// Padenpaneel: alle paden van het document, met een kleine tekening, hernoemen en de padbewerkingen.
import { useState } from 'react';
import { useActiveDoc } from '../app/store';
import { run } from '../app/actions';
import type { DocSession } from '../doc/session';
import { flatten, type VectorPath } from '../../core/path';
import { Icon } from '../components/icons';

function PathThumb({ doc, path }: { doc: DocSession; path: VectorPath }) {
  const { width: w, height: h } = doc.state;
  const s = 34 / Math.max(w, h);
  const d = path.subpaths
    .map((sp) => {
      const pts = flatten(sp, 2 / s);
      if (!pts.length) return '';
      return 'M' + pts.map((p) => `${(p[0] * s).toFixed(1)},${(p[1] * s).toFixed(1)}`).join('L') + (sp.closed ? 'Z' : '');
    })
    .join('');
  return (
    <span className="thumb path-thumb">
      <svg width={Math.max(1, w * s)} height={Math.max(1, h * s)} viewBox={`0 0 ${w * s} ${h * s}`}>
        <path d={d} fill="rgba(255,255,255,0.18)" stroke="currentColor" strokeWidth={1} fillRule="nonzero" />
      </svg>
    </span>
  );
}

function PathRow({ doc, path }: { doc: DocSession; path: VectorPath }) {
  const active = doc.state.activePathId === path.id;
  const [editing, setEditing] = useState(false);
  const rename = (name: string) => {
    setEditing(false);
    const n = name.trim();
    if (!n || n === path.name) return;
    doc.setPaths(doc.paths.map((p) => (p.id === path.id ? { ...p, name: n } : p)), doc.state.activePathId ?? null, 'Pad hernoemen');
  };
  return (
    <div
      className={`layer-row ${active ? 'active' : ''}`}
      onClick={() => doc.setUiState({ activePathId: active ? null : path.id })}
      title={active ? 'Klik om het pad te verbergen' : 'Klik om het pad te tonen en te bewerken'}
    >
      <PathThumb doc={doc} path={path} />
      {editing ? (
        <input
          className="layer-name-input"
          autoFocus
          defaultValue={path.name}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') rename((e.target as HTMLInputElement).value);
            else if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
      ) : (
        <span className="layer-name" onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }} title="Dubbelklik om de naam te wijzigen">
          {path.name}
        </span>
      )}
    </div>
  );
}

export function PathsPanel() {
  const doc = useActiveDoc();
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const paths = doc.paths;
  const has = !!doc.activePath;
  return (
    <div className="layers-panel paths-panel">
      <div className="layer-list">
        {paths.length ? (
          paths.map((p) => <PathRow key={p.id} doc={doc} path={p} />)
        ) : (
          <div className="panel-empty">Nog geen paden. Teken er een met de pen (P), of maak er een van een selectie.</div>
        )}
      </div>
      <div className="layer-buttons">
        <button className="icon-btn" disabled={!has} title="Pad vullen met voorgrondkleur (Fill Path)" onClick={() => run('path.fill')}><Icon.fillPath /></button>
        <button className="icon-btn" disabled={!has} title="Pad omlijnen met penseel (Stroke Path)" onClick={() => run('path.stroke')}><Icon.strokePath /></button>
        <button className="icon-btn" disabled={!has} title="Pad naar selectie (Load Path as Selection) — Ctrl+Enter" onClick={() => run('path.toSelection')}><Icon.pathToSel /></button>
        <button className="icon-btn" disabled={!doc.state.selection} title="Pad maken van selectie (Make Work Path)" onClick={() => run('path.fromSelection')}><Icon.selToPath /></button>
        <button className="icon-btn" title="Nieuw pad (New Path)" onClick={() => run('path.new')}><Icon.plus /></button>
        <button className="icon-btn" disabled={!has} title="Pad verwijderen (Delete Path)" onClick={() => run('path.delete')}><Icon.trash /></button>
      </div>
    </div>
  );
}
