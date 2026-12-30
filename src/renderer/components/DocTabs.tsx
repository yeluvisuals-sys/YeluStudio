// Tabbladen van de open documenten en statusbalk onderaan.
import { inkName, MODE_NAMES } from '../app/inks';
import { useEffect, useState } from 'react';
import { useUi, setUi, useActiveDoc } from '../app/store';
import { closeDoc, spaceName } from '../app/actions';
import { Icon } from './icons';

export function DocTabs() {
  const docs = useUi((s) => s.docs);
  const activeId = useUi((s) => s.activeId);
  useUi((s) => s.rev);
  if (!docs.length) return null;
  return (
    <div className="doc-tabs" role="tablist">
      {docs.map((d) => (
        <div
          key={d.id}
          role="tab"
          aria-selected={d.id === activeId}
          className={`doc-tab ${d.id === activeId ? 'active' : ''}`}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              closeDoc(d.id);
            } else setUi({ activeId: d.id });
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setUi({ activeId: d.id, menu: { x: e.clientX, y: e.clientY, items: [{ id: 'file.close' }, { id: 'file.closeOthers' }, { id: 'file.closeAll' }, 'sep', { id: 'image.duplicate' }, { id: 'file.revert' }, { id: 'file.info' }] } });
          }}
          title={d.filePath ?? d.sourcePath ?? d.title}
        >
          <span className="doc-tab-name">
            {d.title}
            {d.dirty ? ' •' : ''}
          </span>
          <span className="doc-tab-info">{Math.round(d.view.zoom * 100)}%</span>
          <button
            className="doc-tab-close"
            title="Sluiten (Close)"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => closeDoc(d.id)}
          >
            <Icon.close size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

function fmtBytes(b: number) {
  if (b > 1024 ** 3) return (b / 1024 ** 3).toFixed(1) + ' GB';
  return Math.round(b / 1024 ** 2) + ' MB';
}

export function StatusBar() {
  const doc = useActiveDoc();
  const cursor = useUi((s) => s.cursorDoc);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 2000);
    return () => clearInterval(t);
  }, []);
  if (!doc) return <div className="statusbar">Klaar. Open een foto met Ctrl+O of sleep hem in het venster.</div>;
  const st = doc.state;
  const gpuBytes = doc.tiles.residentBytes(() => true);
  const saved = doc.lastAutosave ? Math.max(0, Math.round((Date.now() - doc.lastAutosave) / 1000)) : null;
  return (
    <div className="statusbar">
      <span title="Zoom">{(doc.view.zoom * 100).toFixed(doc.view.zoom < 0.1 ? 1 : 0)} %</span>
      {doc.view.rotation !== 0 && <span title="Weergaverotatie (View Rotation)">{Math.round((doc.view.rotation * 180) / Math.PI)}°</span>}
      <span title="Afmetingen (Dimensions)">
        {st.width} × {st.height} px ({((st.width * st.height) / 1e6).toFixed(1)} MP)
      </span>
      <span title="Werkruimte (Working Space)">{spaceName(st.space)}</span>
      {st.mode && st.mode !== 'rgb' && <span title="Kleurmodus: hoe je het document ziet en exporteert (Color Mode)">{MODE_NAMES[st.mode].nl}{st.mode === 'cmyk' ? `, ${inkName(st.inkProfile)}` : ''}</span>}
      <span title="Intern rekent YeluStudio met 16-bit kommagetallen (16-bit float)">16-bit float</span>
      <span title="Positie van de muis (Cursor Position)">{cursor ? `x ${Math.floor(cursor[0])}  y ${Math.floor(cursor[1])}` : 'x –  y –'}</span>
      <span title="Geheugen op de videokaart voor de beeldtegels (GPU Memory)">Videogeheugen {fmtBytes(gpuBytes)}</span>
      <span className="grow" />
      <span title="Automatisch opslaan voor herstel na een crash (Autosave)">{saved === null ? 'Nog niet automatisch bewaard' : `Automatisch bewaard ${saved < 5 ? 'zojuist' : `${saved} s geleden`}`}</span>
    </div>
  );
}
