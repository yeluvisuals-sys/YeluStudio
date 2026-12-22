// Actiespaneel: acties opnemen, afspelen en beheren. Een actie herhaalt bewerkingen op een andere
// foto, of op veel foto's tegelijk via Bestand > Automatisch > Batch.
import { useState } from 'react';
import { setUi, toast, useUi } from '../app/store';
import { playActionOnActive } from '../app/actions';
import { WHEN_NL, recordPause, saveActions, startRecording, stopRecording } from '../app/automation';
import type { ActionStep, StepWhen } from '../../shared/api';
import { Icon } from '../components/icons';

export function ActionsPanel() {
  const actions = useUi((s) => s.prefs.actions ?? []);
  const recording = useUi((s) => s.recording);
  const hasDoc = useUi((s) => !!s.activeId);
  const busy = useUi((s) => !!s.task);
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [naming, setNaming] = useState<string | null>(null);
  const [pausing, setPausing] = useState<string | null>(null);
  const selected = actions.find((a) => a.id === sel) ?? null;

  const start = (name: string) => {
    if (!hasDoc) return toast('Open eerst een foto om een actie op te nemen.', 'info');
    startRecording(name);
    setNaming(null);
  };
  const stop = async () => {
    const a = await stopRecording();
    if (a) {
      setSel(a.id);
      setOpen((o) => ({ ...o, [a.id]: true }));
      toast(`Actie "${a.name}" bewaard met ${a.steps.length} ${a.steps.length === 1 ? 'stap' : 'stappen'}.`);
    } else toast('Er is niets opgenomen: de actie is niet bewaard.', 'info');
  };
  const removeAction = (id: string) => saveActions(actions.filter((a) => a.id !== id));
  const removeStep = (id: string, i: number) => saveActions(actions.map((a) => (a.id === id ? { ...a, steps: a.steps.filter((_, k) => k !== i) } : a)));
  const setWhen = (id: string, i: number, when: StepWhen | '') =>
    saveActions(actions.map((a) => (a.id === id ? { ...a, steps: a.steps.map((s, k) => (k === i ? ({ ...s, when: when || undefined } as ActionStep) : s)) } : a)));
  const addPause = (msg: string) => {
    const m = msg.trim() || 'Zelf bijwerken';
    if (recording) recordPause(m);
    else if (selected) void saveActions(actions.map((a) => (a.id === selected.id ? { ...a, steps: [...a.steps, { type: 'pause', nl: `Pauze: ${m}`, message: m } as ActionStep] } : a)));
    setPausing(null);
  };
  const rename = (id: string, name: string) => {
    const n = name.trim();
    if (n) void saveActions(actions.map((a) => (a.id === id ? { ...a, name: n } : a)));
  };

  return (
    <div className="layers-panel actions-panel">
      {recording && (
        <div className="rec-banner" role="status">
          <span className="rec-dot" /> Opname "{recording.name}": {recording.steps} {recording.steps === 1 ? 'stap' : 'stappen'}
        </div>
      )}
      {naming !== null && (
        <form className="action-name-form" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) start(naming.trim()); }}>
          <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="Naam van de actie" aria-label="Naam van de actie"
            onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null); e.stopPropagation(); }} />
          <button type="submit" className="primary" disabled={!naming.trim()} title="Opname starten (Begin Recording)">Opnemen</button>
        </form>
      )}
      {pausing !== null && (
        <form className="action-name-form" onSubmit={(e) => { e.preventDefault(); addPause(pausing); }}>
          <input autoFocus value={pausing} onChange={(e) => setPausing(e.target.value)} placeholder="Wat moet je zelf doen?" aria-label="Tekst bij de pauze"
            onKeyDown={(e) => { if (e.key === 'Escape') setPausing(null); e.stopPropagation(); }} />
          <button type="submit" className="primary" title="Pauze invoegen (Insert Stop)">Invoegen</button>
        </form>
      )}
      <div className="layer-list">
        {actions.length === 0 && naming === null && (
          <div className="panel-empty">
            Nog geen acties. Klik op ● om op te nemen: alles wat je daarna doet (filters, aanpassingslagen, lens en perspectief, RAW-instellingen, spiegelen, …) wordt een stap.
          </div>
        )}
        {actions.map((a) => (
          <div key={a.id} className="action-item">
            <div className={`layer-row ${sel === a.id ? 'active' : ''}`} onClick={() => setSel(a.id)} onDoubleClick={() => hasDoc && !busy && void playActionOnActive(a.id)}>
              <button className="icon-btn twisty" onClick={(e) => { e.stopPropagation(); setOpen((o) => ({ ...o, [a.id]: !o[a.id] })); }} aria-label={open[a.id] ? 'Stappen verbergen' : 'Stappen tonen'}>
                {open[a.id] ? <Icon.chevronDown size={14} /> : <Icon.chevronRight size={14} />}
              </button>
              <span className="layer-name" title="Dubbelklik om af te spelen op de actieve foto">
                {a.name} <span className="dim">({a.steps.length})</span>
              </span>
            </div>
            {open[a.id] && (
              <ol className="action-steps">
                {a.steps.map((s, i) => (
                  <li key={i}>
                    <span>{s.nl}</span>
                    <select className="step-when" value={s.when ?? ''} title="Voorwaarde voor deze stap (Condition)" aria-label={`Voorwaarde voor stap ${i + 1}`} onChange={(e) => void setWhen(a.id, i, e.target.value as StepWhen | '')}>
                      <option value="">altijd</option>
                      {(Object.keys(WHEN_NL) as StepWhen[]).map((k) => (
                        <option key={k} value={k}>{WHEN_NL[k]}</option>
                      ))}
                    </select>
                    <button className="icon-btn" title="Stap verwijderen (Delete Step)" aria-label={`Stap ${i + 1} verwijderen`} onClick={() => void removeStep(a.id, i)}>
                      <Icon.close size={12} />
                    </button>
                  </li>
                ))}
                {sel === a.id && (
                  <li className="action-rename">
                    <input defaultValue={a.name} aria-label="Naam van de actie" title="Naam wijzigen (Rename)" onBlur={(e) => rename(a.id, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} />
                  </li>
                )}
              </ol>
            )}
          </div>
        ))}
      </div>
      <div className="layer-buttons">
        {recording ? (
          <button className="icon-btn rec-stop" title="Opname stoppen en bewaren (Stop Recording)" onClick={() => void stop()}><Icon.stop /></button>
        ) : (
          <button className="icon-btn rec-start" disabled={!hasDoc} title="Nieuwe actie opnemen (Record)" onClick={() => setNaming(naming === null ? `Actie ${actions.length + 1}` : null)}><Icon.record /></button>
        )}
        <button className="icon-btn" disabled={!recording && !selected} title="Pauze invoegen: bij afspelen doe je hier zelf iets, zoals penseelstreken (Insert Stop)" onClick={() => setPausing(pausing === null ? 'Zelf bijwerken met penseel of masker' : null)}><Icon.pause /></button>
        <button className="icon-btn" disabled={!selected || !hasDoc || !!recording || busy} title="Afspelen op de actieve foto (Play)" onClick={() => selected && void playActionOnActive(selected.id)}><Icon.play /></button>
        <button className="icon-btn" title="Batch: een actie en export op veel foto's tegelijk (Batch)" disabled={!!recording} onClick={() => setUi({ dialog: 'batch' })}><Icon.batch /></button>
        <button className="icon-btn" disabled={!selected || !!recording} title="Actie verwijderen (Delete Action)" onClick={() => { if (selected) { void removeAction(selected.id); setSel(null); } }}><Icon.trash /></button>
      </div>
    </div>
  );
}
