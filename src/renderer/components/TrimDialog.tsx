// Venster Randen wegknippen (Trim).
import { useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui } from '../app/store';
import { trimRect, type TrimMode, type TrimSides } from '../app/trim';
import { cropDocument } from '../doc/cropOps';
import { Floating } from './SelectionDialogs';

const MODES: { id: TrimMode; nl: string; en: string }[] = [
  { id: 'transparent', nl: 'Doorzichtige pixels', en: 'Transparent Pixels' },
  { id: 'topLeft', nl: 'De kleur linksboven', en: 'Top Left Pixel Color' },
  { id: 'bottomRight', nl: 'De kleur rechtsonder', en: 'Bottom Right Pixel Color' },
];
const SIDES: { id: keyof TrimSides; nl: string; en: string }[] = [
  { id: 'top', nl: 'Boven', en: 'Top' }, { id: 'bottom', nl: 'Onder', en: 'Bottom' }, { id: 'left', nl: 'Links', en: 'Left' }, { id: 'right', nl: 'Rechts', en: 'Right' },
];

export function TrimDialog() {
  const [mode, setMode] = useState<TrimMode>('transparent');
  const [sides, setSides] = useState<TrimSides>({ top: true, bottom: true, left: true, right: true });
  const d = activeDoc();
  const close = () => setUi({ dialog: null });
  if (!d) return null;
  const apply = async () => {
    close();
    await runTask('Randen wegknippen', async (pr, signal) => {
      const r = await trimRect(d, mode, sides, undefined, (f) => pr(f * 0.5), signal);
      if (!r) return toast('Er blijft niets over: het hele beeld is rand.', 'warning');
      const done = await cropDocument(d, { angle: 0, ...r }, 'Randen wegknippen', (f) => pr(0.5 + f * 0.5), signal, { keep: ui().cropKeep });
      toast(done ? `Weggeknipt tot ${r.w} × ${r.h} px.` : 'Er is geen rand om weg te knippen.');
    });
  };
  return (
    <Floating title="Randen wegknippen" en="Trim" onClose={close}>
      <div className="form">
        <h4 title="Based On">Weg mag</h4>
        {MODES.map((m) => (
          <label key={m.id} className="check" title={m.en}>
            <input type="radio" name="trim" checked={mode === m.id} onChange={() => setMode(m.id)} /> {m.nl}
          </label>
        ))}
        <h4 title="Trim Away">Aan deze kanten</h4>
        <div className="btn-row">
          {SIDES.map((s) => (
            <label key={s.id} className="check" title={s.en}>
              <input type="checkbox" checked={sides[s.id]} onChange={(e) => setSides({ ...sides, [s.id]: e.target.checked })} /> {s.nl}
            </label>
          ))}
        </div>
        <div className="btn-row end">
          <button onClick={close}>Annuleren</button>
          <button className="primary" disabled={!Object.values(sides).some(Boolean)} onClick={apply}>Wegknippen</button>
        </div>
      </div>
    </Floating>
  );
}
