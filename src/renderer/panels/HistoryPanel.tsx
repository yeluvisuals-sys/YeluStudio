// Geschiedenispaneel: elke stap aanklikbaar; latere stappen worden grijs tot je iets nieuws doet.
import { useEffect, useRef } from 'react';
import { useActiveDoc, useUi } from '../app/store';

export function HistoryPanel() {
  const doc = useActiveDoc();
  const budget = useUi((s) => s.prefs.historyMemoryMB);
  const listRef = useRef<HTMLDivElement>(null);
  const index = doc?.history.index ?? -1;
  useEffect(() => {
    listRef.current?.querySelector('.hist-row.current')?.scrollIntoView({ block: 'nearest' });
  }, [index, doc]);
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const h = doc.history;
  return (
    <div className="history-panel">
      <div className="hist-list" ref={listRef}>
        {h.entries.map((e, i) => (
          <button
            key={i + ':' + e.time}
            className={`hist-row ${i === h.index ? 'current' : ''} ${i > h.index ? 'future' : ''}`}
            onClick={() => doc.jump(i)}
            title={new Date(e.time).toLocaleTimeString('nl-BE')}
          >
            <span className="hist-n">{i + 1}</span>
            {e.label}
          </button>
        ))}
      </div>
      <div className="hist-foot" title="History memory limit (Preferences)">
        {h.entries.length} stappen · oude stappen gaan boven {budget >= 1024 ? `${(budget / 1024).toFixed(1)} GB` : `${budget} MB`} naar schijf, er gaat niets verloren
      </div>
    </div>
  );
}
