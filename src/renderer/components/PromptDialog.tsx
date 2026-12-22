// Bewerken met een opdracht: je typt hoe de foto eruit moet zien, YeluStudio kiest de bewerkingen en voert ze uit.
import { warmMessages } from '../../core/promptLlm';
import { useEffect, useRef, useState } from 'react';
import { activeDoc, setUi } from '../app/store';
import { ensureModel } from '../app/ai';
import { makePlan, type Turn } from '../app/prompt';
import { runPlan, type StepResult } from '../app/promptRun';
import { Floating } from './SelectionDialogs';

interface Entry extends Turn { steps: StepResult[]; now: string | null; before: number; after: number; error?: string; undone?: boolean }

// blijft per document bewaard zolang het open is, zodat je later verder kan praten over dezelfde foto
const logs = new WeakMap<object, Entry[]>();
const IDEAS = ['iets warmer en meer contrast', 'schaduwen lichter en de lucht donkerder', 'filmisch met korrel en vignet', 'achtergrond wazig', 'zet de wagen op een aparte laag', 'zet recht en snijd bij naar 4:5'];

export function PromptDialog() {
  const d = activeDoc();
  const [text, setText] = useState('');
  const [, redraw] = useState(0);
  const [busy, setBusy] = useState<'think' | 'run' | null>(null);
  const [state, setState] = useState<'ready' | 'download' | 'none' | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = d ? (logs.get(d) ?? []) : [];
  useEffect(() => {
    window.yelu.llmState().then((s) => {
      setState(s);
      if (s === 'ready') void window.yelu.llmWarm(warmMessages());
    }, () => setState('none'));
    input.current?.focus();
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  });
  if (!d) return null;
  const close = () => {
    if (busy === 'think') void window.yelu.llmCancel();
    setUi({ dialog: null });
  };
  const show = (list: Entry[]) => {
    logs.set(d, list);
    redraw((n) => n + 1);
  };
  const go = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    const e: Entry = { text: t, plan: { stappen: [], opmerking: '' }, steps: [], now: null, before: d.history.index, after: d.history.index };
    const all = [...log, e];
    show(all);
    try {
      setBusy('think');
      const { plan } = await makePlan(d, t, log.filter((x) => !x.undone && !x.error).map(({ text, plan }) => ({ text, plan })));
      e.plan = plan;
      setBusy('run');
      const r = await runPlan(d, plan, (steps, now) => {
        e.steps = steps;
        e.now = now;
        show([...all]);
      });
      Object.assign(e, r, { now: null });
    } catch (err: any) {
      const m = String(err?.message ?? err);
      e.error = /geannuleerd/.test(m) ? 'Gestopt.' : `Dat lukte niet: ${m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`;
    }
    setBusy(null);
    show([...all]);
    setTimeout(() => input.current?.focus(), 0);
  };
  const last = log[log.length - 1];
  const undo = () => {
    d.jump(last.before);
    last.undone = true;
    show([...log]);
  };
  return (
    <Floating title="Bewerken met een opdracht" en="Edit with a Text Prompt" onClose={close}>
      <div className="form prompt-dialog">
        {log.length > 0 && (
          <div className="prompt-log" aria-live="polite">
            {log.map((e, i) => (
              <div key={i} className={`prompt-turn${e.undone ? ' undone' : ''}`}>
                <p className="prompt-ask">{e.text}</p>
                <ul>
                  {e.steps.map((s, k) => (
                    <li key={k} className={s.ok ? 'ok' : 'bad'}>
                      <span aria-hidden="true">{s.ok ? '✓' : '!'}</span>
                      <span>{s.text}{s.why && <small>{s.why}</small>}</span>
                    </li>
                  ))}
                  {e.now && <li className="now"><span aria-hidden="true">…</span><span>{e.now}</span></li>}
                </ul>
                {e === last && busy === 'think' && <p className="hint">De opdracht wordt gelezen…</p>}
                {!busy && !e.error && !e.steps.length && <p className="hint">Hier heb ik geen bewerking voor gevonden. Zeg bijvoorbeeld wat lichter, warmer of scherper moet, wat weg mag, of wat op een aparte laag moet.</p>}
                {e.plan.opmerking && <p className="hint">{e.plan.opmerking}</p>}
                {e.error && <p className="hint">{e.error}</p>}
                {e.undone && <p className="hint">Teruggedraaid.</p>}
              </div>
            ))}
            <div ref={end} />
          </div>
        )}
        <label title="Prompt">
          Hoe wil je de foto zien?
          <textarea
            ref={input}
            rows={3}
            value={text}
            maxLength={600}
            placeholder={log.length ? 'bv. nog iets lichter' : 'bv. warmer avondlicht, schaduwen lichter en de lantaarnpaal weg'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void go();
              }
              if (e.key !== 'Escape') e.stopPropagation();
            }}
          />
        </label>
        {!log.length && <div className="chips">{IDEAS.map((t) => <button type="button" key={t} onClick={() => { setText(t); input.current?.focus(); }}>{t}</button>)}</div>}
        {state === 'download' && (
          <p className="hint">Nu werken korte, eenvoudige opdrachten. Met het taalmodel begrijpt YeluStudio ook vrije zinnen. <button type="button" className="link" onClick={async () => { if (await ensureModel('taalmodel')) setState('ready'); }}>Taalmodel downloaden</button></p>
        )}
        {state === 'none' && !log.length && <p className="hint">Werkt met korte opdrachten, meerdere tegelijk mag. Alles komt op aparte lagen, dus je kan elke stap achteraf bijstellen.</p>}
        <footer>
          {last && !last.undone && !busy && last.after > last.before && (
            <button type="button" onClick={undo} disabled={d.history.index !== last.after} title={d.history.index !== last.after ? 'Je hebt daarna nog iets gewijzigd; gebruik Ctrl+Z of het geschiedenispaneel' : 'Alles van de laatste opdracht ongedaan maken (Revert)'}>Terugdraaien</button>
          )}
          <button className="primary" disabled={!text.trim() || !!busy} onClick={go}>{busy ? 'Bezig…' : 'Uitvoeren'}</button>
        </footer>
      </div>
    </Floating>
  );
}
